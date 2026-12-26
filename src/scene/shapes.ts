import * as THREE from "three";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

/** Small building blocks for the 3D table. Nothing is downloaded: every shape and texture is computed here. */

const perlin = new ImprovedNoise();
/** Layered noise, roughly between -1 and 1. */
export function noise(x: number, y: number, z = 0, layers = 3): number {
  let sum = 0;
  for (let i = 0, size = 1; i < layers; i++, size *= 2) sum += perlin.noise(x * size + 7.3 * i, y * size + 3.1 * i, z * size) / size;
  return sum;
}

/** Random numbers that come out the same on every visit, so a dish always looks like itself. */
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const rgb = (hex: number) => new THREE.Color(hex);

/** Moves every point and optionally paints it. */
export function sculpt(geometry: THREE.BufferGeometry, move: (p: THREE.Vector3, uv: THREE.Vector2) => void, paint?: (p: THREE.Vector3, uv: THREE.Vector2) => THREE.Color): THREE.BufferGeometry {
  const at = geometry.getAttribute("position") as THREE.BufferAttribute;
  const uvs = geometry.getAttribute("uv") as THREE.BufferAttribute | undefined;
  const colors = paint ? new Float32Array(at.count * 3) : null;
  const p = new THREE.Vector3();
  const uv = new THREE.Vector2();
  for (let i = 0; i < at.count; i++) {
    p.fromBufferAttribute(at, i);
    if (uvs) uv.fromBufferAttribute(uvs, i);
    if (paint) paint(p, uv).toArray(colors!, i * 3);
    move(p, uv);
    at.setXYZ(i, p.x, p.y, p.z);
  }
  if (colors) geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A lumpy ball: chicken, dumplings, buns, vegetables. */
export function lump(size: [number, number, number], { rough = 0.12, detail = 9, seed = 0, scale = 1.6, from = 0xffffff, to = from }: { rough?: number; detail?: number; seed?: number; scale?: number; from?: number; to?: number } = {}) {
  let ball: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  ball.deleteAttribute("uv");
  ball.deleteAttribute("normal");
  ball = mergeVertices(ball);
  const [a, b, c] = [rgb(from), rgb(to), new THREE.Color()];
  return sculpt(
    ball,
    (p) => p.multiplyScalar(1 + rough * noise(p.x * scale + seed, p.y * scale, p.z * scale + seed)).multiply(new THREE.Vector3(...size)),
    (p) => c.lerpColors(a, b, clamp(0.5 + 0.9 * noise(p.x * 2.6 + seed, p.y * 2.6, p.z * 2.6))),
  );
}

/** A round surface made of rings, with a height and a colour at every point. */
export function disc(radius: number, height: (x: number, z: number, r: number) => number, color?: (x: number, z: number, r: number) => THREE.Color, rings = 22, sides = 72) {
  const points: number[] = [0, height(0, 0, 0), 0];
  const uv: number[] = [0.5, 0.5];
  const colors: number[] = color ? color(0, 0, 0).toArray() : [];
  const faces: number[] = [];
  for (let i = 1; i <= rings; i++) {
    for (let j = 0; j < sides; j++) {
      const [r, a] = [i / rings, (j / sides) * Math.PI * 2];
      const [x, z] = [Math.cos(a) * r * radius, Math.sin(a) * r * radius];
      points.push(x, height(x, z, r), z);
      uv.push(0.5 + x / radius / 2, 0.5 + z / radius / 2);
      if (color) colors.push(...color(x, z, r).toArray());
      const [here, next] = [1 + (i - 1) * sides + j, 1 + (i - 1) * sides + ((j + 1) % sides)];
      if (i === 1) faces.push(0, next, here);
      else faces.push(here - sides, next, here, here - sides, next - sides, next);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (color) g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}

/** A bent tube that can get thinner: prawns, cashews, fried onions, chillies. */
export function curl(radius: number, thickness: number, angle: number, thin: (t: number) => number, paint?: (t: number) => THREE.Color, sides = 10, steps = 30) {
  return sculpt(
    new THREE.TorusGeometry(radius, thickness, sides, steps, angle),
    (p, uv) => {
      const a = uv.x * angle;
      const k = thin(uv.x);
      const [cx, cy] = [Math.cos(a) * radius, Math.sin(a) * radius];
      p.set(cx + (p.x - cx) * k, cy + (p.y - cy) * k, p.z * k);
    },
    paint && ((_, uv) => paint(uv.x)),
  );
}

/** Many copies of one small shape in a single draw call. `put` returns false to skip a copy. */
export function many(shape: THREE.BufferGeometry, material: THREE.Material, count: number, put: (dummy: THREE.Object3D, i: number) => THREE.Color | null | void): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(shape, material, count);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    dummy.scale.setScalar(1);
    dummy.rotation.set(0, 0, 0);
    const color = put(dummy, i);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (color) mesh.setColorAt(i, color);
  }
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/* Textures */

function canvasTexture(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void, color: boolean): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

export function pixels(width: number, height: number, at: (u: number, v: number) => [number, number, number], color = true) {
  return canvasTexture(width, height, (c) => {
    const image = c.createImageData(width, height);
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 4) {
        const [r, g, b] = at(x / width, y / height);
        image.data[i] = r;
        image.data[i + 1] = g;
        image.data[i + 2] = b;
        image.data[i + 3] = 255;
      }
    }
    c.putImageData(image, 0, 0);
  }, color);
}

const grey = (v: number): [number, number, number] => [v, v, v];
const channels = (hex: number): [number, number, number] => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const blend = (a: number, b: number, t: number): [number, number, number] => {
  const [x, y] = [channels(a), channels(b)];
  return [mix(x[0], y[0], t), mix(x[1], y[1], t), mix(x[2], y[2], t)];
};

/** Fine unevenness for food, wood and metal. */
export const speckle = () => pixels(256, 256, (u, v) => grey(128 + 110 * noise(u * 18, v * 18, 1, 4)), false);

/** Bread, dosa and anything fried: pale dough with toasted patches. */
export const toasted = (dough: number, brown: number, dark: number, patches = 7, seed = 0) =>
  pixels(320, 320, (u, v) => {
    const n = noise(u * patches + seed, v * patches, seed, 4);
    const spots = clamp((n - 0.12) * 3.2);
    const [r, g, b] = blend(dough, brown, clamp(0.35 + n * 1.1));
    const [r2, g2, b2] = channels(dark);
    return [mix(r, r2, spots), mix(g, g2, spots), mix(b, b2, spots)];
  });

/** One plank with cobalt paint, worn through to the wood at the edges. */
export function plank(seed: number) {
  const [width, height] = [640, 200];
  const grain = new Float32Array(width * height);
  const at = (u: number, v: number) => Math.round(v * height) * width + Math.round(u * width);
  const bump = pixels(width, height, (u, v) => {
    const g = (grain[at(u, v)] = noise(u * 5 + seed, v * 34 + noise(u * 3 + seed, v * 3) * 3, seed, 4));
    return grey(128 + 120 * g);
  }, false);
  const map = pixels(width, height, (u, v) => {
    const g = grain[at(u, v)]!;
    const edge = Math.min(v, 1 - v);
    const worn = clamp((noise(u * 7 + seed * 3, v * 5, seed, 3) + g * 0.4 - 0.78 + clamp(0.035 - edge) * 9) * 3.2);
    const paint = blend(0x0062ff, 0x0048d2, clamp(0.4 + g * 1.1));
    const wood = blend(0xb99a74, 0x6b5238, clamp(0.5 + g * 1.4));
    return [mix(paint[0], wood[0], worn), mix(paint[1], wood[1], worn), mix(paint[2], wood[2], worn)];
  });
  return { map, bump };
}

/** Hand-beaten brass: every point is as deep as it is close to the nearest hammer blow. Repeats without a seam. */
export function hammered() {
  const cells = 20;
  const random = seeded(4);
  const blows = Array.from({ length: cells * cells }, () => [random(), random()] as const);
  return pixels(512, 512, (u, v) => {
    const [cx, cy] = [Math.floor(u * cells), Math.floor(v * cells)];
    let near = 9;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const [x, y] = [cx + i, cy + j];
        const blow = blows[((y + cells) % cells) * cells + ((x + cells) % cells)]!;
        near = Math.min(near, (x + blow[0] - u * cells) ** 2 + (y + blow[1] - v * cells) ** 2);
      }
    }
    return grey(40 + 200 * Math.min(1, near));
  }, false);
}

/** Sunlight through a carved stone window (jaali). The lamp projects this like a slide. */
export const jaali = () =>
  canvasTexture(1024, 1024, (c) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, 1024, 1024);
    if ("filter" in c) c.filter = "blur(2.2px)";
    c.fillStyle = "#fff";
    const cell = 85.33;
    const star = (x: number, y: number, outer: number, inner: number, points: number, turn = 0) => {
      c.beginPath();
      for (let i = 0; i < points * 2; i++) {
        const a = turn + (i * Math.PI) / points;
        const r = i % 2 ? inner : outer;
        c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      c.fill();
    };
    for (let x = 1.5; x < 11; x++) {
      for (let y = 0.5; y < 12; y++) {
        star(x * cell, y * cell, 41, 27, 8, Math.PI / 8);
        star((x + 0.5) * cell, (y + 0.5) * cell, 21, 9, 4, 0);
      }
    }
  }, true);

/** A soft dark patch where something stands on the table. */
export const contact = () =>
  canvasTexture(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 20, 64, 64, 64);
    g.addColorStop(0, "rgba(0,0,0,.85)");
    g.addColorStop(0.62, "rgba(0,0,0,.6)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.clearRect(0, 0, 128, 128);
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  }, false);
