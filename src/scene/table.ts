import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { type BrassKit, brassKit } from "./brass";
import { type Kitchen, kitchen } from "./food";
import { clamp, contact, jaali, mix, plank, seeded } from "./shapes";

/**
 * THE TABLE: a brass plate in the sunlight of a carved stone window.
 *
 * It only draws a frame when something moves, so a page that is just being read costs no battery.
 */
export type Place = { id: string; dish: string; x: number; z: number; scale: number; turn?: number };
export type View = { /** How far the plate sits from the middle of the canvas, as a share of its size. */ shiftX: number; shiftY: number; distance: number; tilt: number };

type Tween = { from: number; length: number; step: (t: number) => void; end?: () => void };
type Served = { place: Place; food: THREE.Object3D };

/** The mouth of the lamp, measured on the lamp itself. */
const SPOUT = new THREE.Vector3(1.06, 0.64, 0);
const EASE_OUT = (t: number) => 1 - (1 - t) ** 3;
const EASE_IN = (t: number) => t ** 2.2;
/** Falls, touches down, and settles with one small bounce. */
const LAND = (t: number) => (t < 0.62 ? 1 - (t / 0.62) ** 2.2 : 0.055 * Math.sin(((t - 0.62) / 0.38) * Math.PI));
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Table {
  kitchen!: Kitchen;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(27, 1, 0.5, 40);
  private plate = new THREE.Group();
  private lid!: THREE.Object3D;
  private steam: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] = [];
  private smoke!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private served = new Map<string, Served>();
  private tweens = new Set<Tween>();
  private look = { x: 0, y: 0, toX: 0, toY: 0 };
  private spin = { angle: 0, speed: 0, held: false };
  private frame = 0;
  private last = 0;
  private slow = 0;
  private pixelRatio = Math.min(window.devicePixelRatio, 1.75);
  private watch?: ResizeObserver;
  private lidDown = false;
  private gone = false;

  private constructor(private canvas: HTMLCanvasElement, private view: View) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.02;
    this.scene.background = new THREE.Color(0x0640b8);
    this.scene.fog = new THREE.Fog(0x0640b8, 12, 24);
  }

  /**
   * Builds everything in small steps, so the page never freezes, and has the graphics card prepare
   * the first dishes in the background, so they don't stutter when they land.
   */
  static async open(canvas: HTMLCanvasElement, view: View, firstDishes: readonly string[]): Promise<Table> {
    const table = new Table(canvas, view);
    const breath = () => new Promise((resolve) => setTimeout(resolve));
    const { scene } = table;
    table.light();
    await breath();
    for (const seed of [2, 9]) {
      table.wood(seed);
      await breath();
    }
    const brass = brassKit();
    table.furnish(brass);
    await breath();
    table.kitchen = kitchen(brass);
    const sample = new THREE.Group();
    for (const dish of firstDishes) {
      await breath();
      sample.add(table.kitchen.make(dish));
    }
    scene.add(sample);
    await table.renderer.compileAsync(scene, table.camera).catch(() => {});
    scene.remove(sample);
    if (!table.gone) table.start();
    return table;
  }

  private furnish(brass: BrassKit) {
    this.plate.add(this.dark(1.84, 0.004), brass.plate());
    this.scene.add(this.plate);
    this.lid = brass.lid();
    this.lid.position.y = 6;
    this.scene.add(this.lid);

    const lamp = brass.lamp();
    lamp.position.set(-1.5, 0, -1.78);
    lamp.rotation.y = -0.5;
    lamp.scale.setScalar(1.05);
    const under = this.dark(0.42, 0.003);
    under.position.set(-1.5, 0.003, -1.78);
    this.scene.add(under, lamp);
    this.smoke = this.vapour(1.5, 2.3, 0.6);
    this.scene.updateMatrixWorld();
    this.smoke.userData.from = lamp.localToWorld(SPOUT.clone());
    for (const [x, z] of [[0, -0.1], [0.75, -0.6], [-0.7, 0.2]] as const) {
      const cloud = this.vapour(1.1, 1.7, 0.3);
      cloud.position.set(x, 0.95, z);
      this.steam.push(cloud);
    }
  }

  private start() {
    this.lid.visible = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.watch = new ResizeObserver(() => this.resize());
    this.watch.observe(this.canvas);
    this.resize();
    window.addEventListener("pointermove", this.onPointer, { passive: true });
    this.canvas.addEventListener("pointerdown", this.onGrab);
    window.addEventListener("pointerup", this.onRelease);
    window.addEventListener("pointercancel", this.onRelease);
    document.addEventListener("visibilitychange", this.wake);
  }

  /* What the app asks for */

  setView(view: Partial<View>) {
    const from = { ...this.view };
    const to = { ...this.view, ...view };
    this.tween(calm() ? 0 : 0.9, (t) => {
      const k = EASE_OUT(t);
      this.view = { shiftX: mix(from.shiftX, to.shiftX, k), shiftY: mix(from.shiftY, to.shiftY, k), distance: mix(from.distance, to.distance, k), tilt: mix(from.tilt, to.tilt, k) };
      this.resize();
    });
  }

  /** Puts these dishes on the plate. Whatever is no longer wanted is picked up first. */
  serve(places: readonly Place[], gap = 0.09) {
    const wanted = new Map(places.map((p) => [p.id, p]));
    let leaving = 0;
    for (const [id, s] of this.served) {
      const next = wanted.get(id);
      if (next?.dish === s.place.dish) {
        this.move(s, next);
        wanted.delete(id);
      } else {
        this.served.delete(id);
        this.pickUp(s.food, leaving++ * 0.06);
      }
    }
    let i = 0;
    for (const place of wanted.values()) this.setDown(place, (leaving ? 0.32 : 0) + i++ * gap);
  }

  /** The lid comes down over the food: an order is being made, or an attack is refused. */
  cover(on: boolean, fast = false) {
    if (on === this.lidDown) return;
    this.lidDown = on;
    this.lid.visible = true;
    const from = this.lid.position.y;
    this.tween(calm() ? 0 : fast ? 0.34 : 0.8, (t) => {
      this.lid.position.y = on ? 0.045 + LAND(t) * Math.max(0.6, from - 0.045) : mix(from, 6, EASE_IN(t));
      this.lid.rotation.z = on ? 0.05 * LAND(t) : 0.12 * t;
      this.dirty();
    }, () => {
      this.lid.visible = on;
      this.dirty();
    });
  }

  /** A dish that isn't allowed flies in, hits the lid and bounces off the table. */
  bounce(dish: string) {
    const food = this.kitchen.make(dish);
    food.scale.setScalar(1.5);
    this.scene.add(food);
    this.tween(calm() ? 0 : 1.3, (t) => {
      const hit = 0.42;
      if (t < hit) {
        const k = EASE_IN(t / hit);
        food.position.set(mix(0.4, 0.06, k), mix(5, 1.32, k), mix(-0.5, 0, k));
        food.rotation.set(0, k, 0.1);
      } else {
        const k = (t - hit) / (1 - hit);
        food.position.set(0.06 + 5.2 * k, 1.32 + 2.6 * k - 5.4 * k * k, 1.6 * k);
        food.rotation.set(2.2 * k, 1 + 2 * k, -4.6 * k);
      }
      if (t > hit - 0.06 && t < hit + 0.2) this.lid.rotation.x = 0.05 * Math.sin((t - hit) * 40) * (1 - (t - hit) / 0.2);
      this.dirty();
    }, () => {
      this.scene.remove(food);
      this.lid.rotation.x = 0;
      this.dirty();
    });
    this.cover(true, true);
  }

  /** Smoke from the lamp while Genie is thinking. */
  think(on: boolean) {
    this.fade(this.smoke, on ? 0.85 : 0);
  }
  /** Steam over hot food. */
  hot(on: boolean) {
    for (const s of this.steam) this.fade(s, on ? 0.3 : 0);
  }

  dispose() {
    this.gone = true;
    cancelAnimationFrame(this.frame);
    this.watch?.disconnect();
    window.removeEventListener("pointermove", this.onPointer);
    window.removeEventListener("pointerup", this.onRelease);
    window.removeEventListener("pointercancel", this.onRelease);
    this.canvas.removeEventListener("pointerdown", this.onGrab);
    document.removeEventListener("visibilitychange", this.wake);
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) {
        m.map?.dispose();
        m.bumpMap?.dispose();
        m.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /* Building the room */

  private light() {
    // What the brass reflects: a warm room with one tall bright window and a blue wall.
    const room = new THREE.Scene();
    const wall = (color: number, power: number, w: number, h: number, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    room.background = new THREE.Color(0x1a120b);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) wall(0xffe2b4, 13, 1.35, 1.35, -7, 2.2 + j * 1.6, -5.2 + i * 1.6);
    wall(0xa97b48, 0.62, 13, 13, 0, 9, -1);
    wall(0xffe3b4, 3.4, 5.5, 0.9, 1.5, 7.5, -3.6);
    wall(0xffe3b4, 2.6, 1.1, 5, 4.6, 7, 1.5);
    wall(0x5a3a20, 0.8, 14, 5, 0, 3, -9);
    wall(0x24458f, 0.9, 12, 5, 9, 2.4, 0);
    wall(0xffc98a, 1.6, 4, 1.2, 4, 5.5, 7);
    wall(0x7a5a34, 0.8, 20, 20, 0, -3, 0);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(room, 0.035).texture;
    this.scene.environmentIntensity = 0.7;
    pmrem.dispose();

    const sun = new THREE.SpotLight(0xffecd0, 1450, 0, 0.262, 0.5, 2);
    sun.position.set(-6.4, 9.4, -5.2);
    sun.target.position.set(0.75, 0, 0.1);
    sun.map = jaali();
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 20;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 4;
    this.scene.add(sun, sun.target);
    // Light bounced off the ceiling, so the shadows keep their colour.
    this.scene.add(new THREE.HemisphereLight(0xeaf4ff, 0x3a4f8c, 1.3));
  }

  /** Every other plank, so two calls with different seeds make the table. */
  private wood(seed: number) {
    const random = seeded(12 + seed);
    const look = plank(seed);
    for (let i = seed % 2 ? -13 : -12; i <= 5; i += 2) {
      const [map, bumpMap] = [look.map.clone(), look.bump.clone()];
      map.offset.x = bumpMap.offset.x = random() * 2;
      map.repeat.x = bumpMap.repeat.x = 3;
      const board = new THREE.Mesh(new RoundedBoxGeometry(22, 0.2, 1.13, 3, 0.022), new THREE.MeshStandardMaterial({ map, bumpMap, bumpScale: 3, roughness: 0.62, color: new THREE.Color().setScalar(0.86 + random() * 0.14) }));
      board.position.set(random() - 0.5, -0.1 - random() * 0.012, i * 1.15);
      board.receiveShadow = true;
      this.scene.add(board);
    }
  }

  private dark(radius: number, y: number) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2.5, radius * 2.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: contact(), transparent: true, depthWrite: false, opacity: 0.75 }));
    m.position.y = y;
    m.renderOrder = 1;
    return m;
  }

  private vapour(width: number, height: number, seed: number) {
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { time: { value: 0 }, amount: { value: 0 }, seed: { value: seed * 40 } },
      vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `
        varying vec2 at; uniform float time, amount, seed;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        float layers(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 11.0; a *= 0.5; } return s; }
        void main() {
          vec2 p = at; p.x += (layers(vec2(p.y * 2.4 - time * 0.28, seed)) - 0.47) * 0.9 * smoothstep(0.0, 0.7, p.y);
          float wisp = layers(vec2(p.x * 6.0 + seed, p.y * 2.6 - time * 0.5) + layers(p * 3.0 - vec2(0.0, time * 0.3)));
          float column = exp(-pow((p.x - 0.5) / (0.022 + 0.13 * p.y), 2.0));
          float a = smoothstep(0.25, 0.75, wisp) * column * smoothstep(0.0, 0.05, p.y) * smoothstep(0.98, 0.3, p.y) * smoothstep(0.0, 0.1, at.x) * smoothstep(1.0, 0.9, at.x);
          gl_FragColor = vec4(1.0, 0.95, 0.86, a * amount);
        }`,
    });
    const cloud = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    cloud.visible = false;
    cloud.renderOrder = 5;
    this.scene.add(cloud);
    return cloud;
  }

  /* Moving things */

  private setDown(place: Place, wait: number) {
    const food = this.kitchen.make(place.dish);
    const served: Served = { place, food };
    this.served.set(place.id, served);
    food.position.set(place.x, 7, place.z);
    food.rotation.y = place.turn ?? 0;
    food.scale.setScalar(place.scale);
    food.visible = false;
    this.plate.add(food);
    const down = () => {
      food.position.y = 0.022;
      food.rotation.z = 0;
    };
    if (calm()) {
      food.visible = true;
      down();
      return this.dirty();
    }
    this.tween(0.62, (t) => {
      food.visible = t > 0;
      food.position.y = 0.022 + LAND(t) * 4;
      food.rotation.z = 0.12 * LAND(t);
      this.dirty();
    }, down, wait);
  }

  private pickUp(food: THREE.Object3D, wait: number) {
    const { x, y, z } = food.position;
    this.tween(calm() ? 0 : 0.5, (t) => {
      const k = EASE_IN(t);
      food.position.set(x + k * 1.4, y + k * 5, z - k * 0.6);
      food.rotation.z = -0.5 * k;
      this.dirty();
    }, () => {
      this.plate.remove(food);
      this.dirty();
    }, calm() ? 0 : wait);
  }

  private move(s: Served, to: Place) {
    const from = { x: s.food.position.x, z: s.food.position.z, scale: s.food.scale.x };
    s.place = to;
    if (from.x === to.x && from.z === to.z && from.scale === to.scale) return;
    this.tween(calm() ? 0 : 0.45, (t) => {
      const k = EASE_OUT(t);
      s.food.position.x = mix(from.x, to.x, k);
      s.food.position.z = mix(from.z, to.z, k);
      s.food.scale.setScalar(mix(from.scale, to.scale, k));
      this.dirty();
    });
  }

  private fade(cloud: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>, to: number) {
    const amount = cloud.material.uniforms.amount!;
    const from = amount.value as number;
    if (from === to || calm()) return;
    cloud.visible = true;
    this.tween(0.8, (t) => (amount.value = mix(from, to, t)), () => (cloud.visible = to > 0));
  }

  private tween(length: number, step: Tween["step"], end?: () => void, wait = 0) {
    if (length === 0) {
      step(1);
      end?.();
      return this.wake();
    }
    this.tweens.add({ from: performance.now() + wait * 1000, length: length * 1000, step, end });
    this.wake();
  }

  /** Shadows are only drawn again when something that casts one has moved. */
  private dirty() {
    this.renderer.shadowMap.needsUpdate = true;
    this.wake();
  }

  private onPointer = (e: PointerEvent) => {
    if (this.spin.held) {
      this.spin.speed = e.movementX * 0.0052;
      this.spin.angle += this.spin.speed;
      this.dirty();
    }
    if (e.pointerType !== "mouse" || calm()) return;
    this.look.toX = (e.clientX / window.innerWidth - 0.5) * 2;
    this.look.toY = (e.clientY / window.innerHeight - 0.5) * 2;
    this.wake();
  };
  private onGrab = () => {
    this.spin.held = true;
    this.canvas.style.cursor = "grabbing";
  };
  private onRelease = () => {
    this.spin.held = false;
    this.canvas.style.cursor = "";
    this.wake();
  };

  private resize() {
    const [w, h] = [this.canvas.clientWidth, this.canvas.clientHeight];
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, -this.view.shiftX * w, -this.view.shiftY * h, w, h);
    this.wake();
  }

  wake = () => {
    if (this.frame || this.gone || document.hidden) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.draw);
  };

  private draw = (now: number) => {
    this.frame = 0;
    const passed = Math.min(100, now - this.last);
    this.last = now;
    for (const t of [...this.tweens]) {
      const k = (now - t.from) / t.length;
      if (k < 0) continue;
      t.step(clamp(k));
      if (k >= 1) {
        this.tweens.delete(t);
        t.end?.();
      }
    }
    if (!this.spin.held && Math.abs(this.spin.speed) > 0.0002) {
      this.spin.angle += this.spin.speed;
      this.spin.speed *= 0.94;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.plate.rotation.y = this.spin.angle;
    const { look } = this;
    look.x += (look.toX - look.x) * 0.07;
    look.y += (look.toY - look.y) * 0.07;

    const turn = look.x * 0.13;
    const tilt = this.view.tilt + look.y * 0.045;
    // Step back far enough for the whole plate to fit, whatever the shape of the canvas.
    const room = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect * (1 - 2 * Math.abs(this.view.shiftX));
    const d = Math.max(this.view.distance, 1.86 / room);
    this.camera.position.set(Math.sin(turn) * Math.cos(tilt) * d, Math.sin(tilt) * d, Math.cos(turn) * Math.cos(tilt) * d);
    this.camera.lookAt(0, 0.12, 0);
    this.camera.updateProjectionMatrix();
    let vapour = false;
    for (const cloud of [this.smoke, ...this.steam]) {
      if (!cloud.visible) continue;
      vapour = true;
      cloud.material.uniforms.time!.value = now / 1000;
      cloud.quaternion.copy(this.camera.quaternion);
      // Smoke starts at the mouth of the lamp, wherever the camera is.
      if (cloud.userData.from) cloud.position.copy(cloud.userData.from).add(new THREE.Vector3(0, cloud.geometry.parameters.height / 2, 0).applyQuaternion(cloud.quaternion));
    }
    this.renderer.render(this.scene, this.camera);

    // On a slow computer, draw fewer pixels.
    this.slow = passed > 34 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow > 14 && this.pixelRatio > 0.8) {
      this.pixelRatio = Math.max(0.8, this.pixelRatio * 0.75);
      this.slow = 0;
      this.resize();
    }
    const moving = this.tweens.size > 0 || vapour || this.spin.held || Math.abs(this.spin.speed) > 0.0002 || Math.abs(look.toX - look.x) + Math.abs(look.toY - look.y) > 0.002;
    if (moving && !document.hidden) this.frame ||= requestAnimationFrame(this.draw);
  };
}
