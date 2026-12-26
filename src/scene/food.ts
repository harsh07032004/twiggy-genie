import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { BrassKit } from "./brass";
import { clamp, curl, disc, lump, many, noise, sculpt, seeded, speckle, toasted } from "./shapes";

/**
 * THE KITCHEN: a 3D model for every dish on the menu, built from a few ingredients.
 * Dishes with sauce come in a brass bowl, the others lie flat. All fit in a circle of radius 0.42.
 */
type Item = THREE.Object3D;
type Heap = { n: number; size: [number, number, number]; colors: number[]; radius?: number; height?: number; seed?: number; lie?: number };
const FILL = 0.19;

export function kitchen(brass: BrassKit) {
  const grainy = speckle();
  const matte = (color = 0xffffff, roughness = 0.75, bump = 0.6) => new THREE.MeshStandardMaterial({ color, roughness, bumpMap: grainy, bumpScale: bump, vertexColors: false });
  const painted = (roughness = 0.6, bump = 0.8) => new THREE.MeshStandardMaterial({ roughness, bumpMap: grainy, bumpScale: bump, vertexColors: true });
  const wet = (roughness = 0.34) => new THREE.MeshPhysicalMaterial({ roughness, vertexColors: true, clearcoat: 0.65, clearcoatRoughness: 0.2 });
  const glossy = (color: number, roughness = 0.35) => new THREE.MeshPhysicalMaterial({ color, roughness, clearcoat: 0.8, clearcoatRoughness: 0.2 });
  /** Rice, idli and paneer let some light through; a little of their own colour stands in for that. */
  const soft = (color = 0xffffff, glow = 0.05) => new THREE.MeshStandardMaterial({ color, roughness: 0.58, emissive: 0xfff0d8, emissiveIntensity: glow });
  const M = { wet: wet(), painted: painted(), soft: soft(), leaf: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, side: THREE.DoubleSide }), crumb: matte(0xffffff, 0.85) };
  const mesh = (shape: THREE.BufferGeometry, material: THREE.Material) => {
    const m = new THREE.Mesh(shape, material);
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  const group = (...items: (Item | Item[])[]) => new THREE.Group().add(...items.flat());
  const at = <T extends Item>(item: T, x: number, y: number, z: number, turn = 0, tip = 0, scale = 1): T => {
    item.position.set(x, y, z);
    item.rotation.set(tip, turn, 0);
    item.scale.multiplyScalar(scale);
    return item;
  };
  const C = (hex: number) => new THREE.Color(hex);
  const pick = (colors: number[], r: number) => C(colors[Math.floor(r * colors.length)]!);
  const inBowl = (...items: (Item | Item[])[]) => {
    const food = group(...items);
    food.position.y = FILL;
    return group(brass.bowl(), food);
  };

  /* Ingredients */

  const sauce = (color: number, oil: number, { bumpy = 0.012, seed = 1, swirl = 0, radius = 0.392 }: { bumpy?: number; seed?: number; swirl?: number; radius?: number } = {}) => {
    const [a, b, dark, cream] = [C(color), C(oil), C(color).multiplyScalar(0.62), C(0xf6e6cc)];
    return mesh(
      disc(
        radius,
        (x, z, r) => bumpy * 1.7 * noise(x * 9 + seed, z * 9, seed, 3) + (r > 0.9 ? (r - 0.9) * 0.12 : 0),
        (x, z, r) => {
          const c = a.clone().lerp(dark, clamp(0.4 + noise(x * 13 + seed, z * 13, 2) * 0.9));
          c.lerp(b, clamp((noise(x * 7, z * 7 + seed, 4) + r * 0.75 - 0.62) * 3));
          if (swirl) {
            const angle = Math.atan2(z, x) + r * 9;
            const line = Math.abs(((angle / (Math.PI * 2)) % 1 + 1) % 1 - 0.5) * 2;
            if (r < 0.72) c.lerp(cream, clamp((line - 0.8 + noise(x * 12, z * 12, 9) * 0.06) * 9) * swirl);
          }
          return c;
        },
        42, 96,
      ),
      M.wet,
    );
  };
  const spots = (n: number, radius: number, seed: number, put: (x: number, z: number, random: () => number, i: number) => Item): Item[] => {
    const random = seeded(seed);
    return Array.from({ length: n }, (_, i) => {
      const a = i * 2.39996 + random() * 0.7;
      const r = radius * Math.sqrt((i + 0.45) / n);
      return put(Math.cos(a) * r, Math.sin(a) * r, random, i);
    });
  };
  const mound = (height: number) => (r: number) => height * Math.max(0, 1 - r * r) ** 0.75;
  const heap = ({ n, size, colors, radius = 0.38, height = 0.15, seed = 1, lie = 0.5 }: Heap, shape: THREE.BufferGeometry = bead, material: THREE.Material = M.soft) => {
    const random = seeded(seed);
    const top = mound(height);
    return many(shape, material, n, (d) => {
      const r = Math.sqrt(random());
      const a = random() * Math.PI * 2;
      const [x, z] = [Math.cos(a) * r * radius, Math.sin(a) * r * radius];
      d.position.set(x, top(r) + 0.02 * noise(x * 14, z * 14, seed) + random() * Math.min(0.012, size[1] * 1.2), z);
      d.rotation.set((random() - 0.5) * lie * 2, random() * Math.PI * 2, (random() - 0.5) * lie * 2);
      const k = 0.82 + random() * 0.36;
      d.scale.set(size[0] * k, size[1] * k, size[2] * k);
      return pick(colors, random());
    });
  };
  const under = (radius: number, height: number, color: number) => {
    const top = mound(height);
    const c = C(color);
    return mesh(disc(radius, (x, z, r) => top(r) - 0.012 + 0.012 * noise(x * 11, z * 11, 3), () => c), M.painted);
  };
  const bead = new THREE.SphereGeometry(1, 8, 6);
  const grain = new THREE.SphereGeometry(1, 7, 6);
  const rice = (colors: number[], { radius = 0.4, height = 0.21, seed = 1, n = 2600, base = 0xd8c49a }: { radius?: number; height?: number; seed?: number; n?: number; base?: number } = {}) => [
    under(radius * 0.98, height, base),
    heap({ n, size: [0.0085, 0.0085, 0.03], colors, radius, height, seed, lie: 0.55 }, grain),
  ];

  const leafShape = (() => {
    const s = new THREE.Shape();
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const r = 0.42 + 0.5 * Math.abs(Math.cos(a * 1.5)) ** 0.8 + 0.09 * Math.cos(a * 11);
      s[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r);
    }
    return sculpt(new THREE.ShapeGeometry(s), (p) => p.set(p.x, 0.22 * p.x * p.x - 0.12 * p.y, p.y));
  })();
  const slimLeaf = (() => {
    const s = new THREE.Shape();
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      s[i ? "lineTo" : "moveTo"](Math.cos(a), Math.sin(a) * 0.36 * (1 - 0.35 * Math.cos(a)));
    }
    return sculpt(new THREE.ShapeGeometry(s, 1), (p) => p.set(p.x, 0.18 * p.x * p.x + 0.9 * Math.abs(p.y), p.y));
  })();
  const herbs = (n: number, height: number, seed = 3, size = 0.042, shape = leafShape, colors = [0x3f7d23, 0x54962c, 0x2f6419], radius = 0.25) => {
    const random = seeded(seed);
    return many(shape, M.leaf, n, (d) => {
      const [a, r] = [random() * Math.PI * 2, Math.sqrt(random())];
      d.position.set(Math.cos(a) * r * radius, height * (1 - r * r * 0.75) + 0.012 + random() * 0.012, Math.sin(a) * r * radius);
      d.rotation.set((random() - 0.5) * 0.9, random() * 6.3, (random() - 0.5) * 0.9);
      d.scale.setScalar(size * (0.7 + random() * 0.6));
      return pick(colors, random());
    });
  };
  const mint = (height: number, n = 3) => herbs(n, height, 8, 0.075, slimLeaf, [0x2f7a2b, 0x3f8f35], 0.1);
  const paneer = (n: number, y: number, radius: number, seed: number, tint = 0xf6e2bd, char = 0xe9b873, size = 0.12) =>
    spots(n, radius, seed, (x, z, random, i) => {
      const shape = sculpt(new RoundedBoxGeometry(size, size * 0.62, size * 1.05, 5, 0.016), (p) => p.addScalar(0.003 * noise(p.x * 30 + i, p.y * 30, p.z * 30)), (p) => C(tint).lerp(C(char), clamp(0.35 + noise(p.x * 16 + i, p.y * 20, p.z * 16) * 1.3)));
      return at(mesh(shape, M.painted), x, y + random() * 0.02, z, random() * 3, (random() - 0.5) * 0.5);
    });
  const lumps = (n: number, y: number, radius: number, seed: number, size: number, from: number, to: number, material: THREE.Material = M.wet, rough = 0.2) =>
    spots(n, radius, seed, (x, z, random, i) => at(mesh(lump([size * (0.9 + random() * 0.4), size * 0.78, size * (0.8 + random() * 0.3)], { rough, seed: seed + i * 3, from, to }), material), x, y + random() * 0.015, z, random() * 6));
  const cashew = curl(0.03, 0.013, 3.6, (t) => 0.55 + 0.55 * Math.sin(t * Math.PI), undefined, 8, 16);
  const cashews = (n: number, y: number, radius: number, seed = 5) => spots(n, radius, seed, (x, z, random) => at(mesh(cashew, soft(0xf0d6a4, 0.03)), x, y * (1 - (x * x + z * z) * 3) + 0.014, z, random() * 6, -1.3 + random() * 0.4, 1.15));
  const onions = (n: number, height: number, radius = 0.3, seed = 6) => {
    const random = seeded(seed);
    const top = mound(height);
    return many(curl(0.03, 0.0052, 4, (t) => 1 - 0.35 * t, undefined, 5, 14), matte(0xffffff, 0.5), n, (d) => {
      const [a, r] = [random() * 6.3, Math.sqrt(random())];
      d.position.set(Math.cos(a) * r * radius, top(r) + 0.012, Math.sin(a) * r * radius);
      d.rotation.set(-1.5 + random() * 0.9, random() * 0.6, random() * 6.3);
      d.scale.setScalar(0.7 + random() * 0.7);
      return pick([0x7a3a14, 0x9a5220, 0x5e2a0e], random());
    });
  };
  const chilli = (x: number, y: number, z: number, turn: number, color = 0xa3170c) => at(mesh(curl(0.13, 0.021, 1.5, (t) => 1.05 - 0.85 * t ** 1.6), glossy(color, 0.3)), x, y, z, turn, -1.45);
  const halfEgg = (x: number, y: number, z: number, turn = 0, tip = 0.25, scale = 1) => {
    const white = mesh(new THREE.SphereGeometry(0.095, 32, 20, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1, 0.85, 1.28), soft(0xfffaf0, 0.06));
    const cut = mesh(new THREE.CircleGeometry(0.095, 40).rotateX(-Math.PI / 2).scale(1, 1, 1.28), soft(0xfffaf0, 0.06));
    const yolk = mesh(lump([0.052, 0.02, 0.055], { rough: 0.05, from: 0xf4a51c, to: 0xe98a0c }), M.painted);
    return at(group(white, cut, yolk), x, y, z, turn, tip, scale);
  };
  const lemon = (x: number, y: number, z: number, turn = 0) => {
    const wedge = mesh(new THREE.SphereGeometry(0.09, 24, 16, 0, Math.PI * 0.62), new THREE.MeshPhysicalMaterial({ color: 0xf2cf2b, roughness: 0.42, clearcoat: 0.5, side: THREE.DoubleSide }));
    const flesh = (a: number) => mesh(new THREE.CircleGeometry(0.086, 28, Math.PI / 2, Math.PI).rotateY(a), new THREE.MeshPhysicalMaterial({ color: 0xf6e78a, roughness: 0.25, clearcoat: 1, side: THREE.DoubleSide }));
    return at(group(wedge, flesh(0), flesh(-Math.PI * 0.62)), x, y, z, turn, 0.4);
  };
  const prawn = (() => {
    const body = curl(0.085, 0.05, 4.1, (t) => (1.08 - 0.72 * t) * (1 + 0.06 * Math.sin(t * 50)), (t) => C(0xf3a274).lerp(C(0xd9541e), clamp(0.5 + 0.6 * Math.sin(t * 50))), 14, 60);
    const tail = lump([0.045, 0.012, 0.024], { rough: 0.1, from: 0xd9481a, to: 0xc23310 });
    return (x: number, y: number, z: number, turn: number, tip = -1.25, scale = 1) => {
      const end = [Math.cos(4.1) * 0.085, Math.sin(4.1) * 0.085] as const;
      return at(group(mesh(body, M.wet), at(mesh(tail, M.wet), end[0] + 0.02, end[1] - 0.012, 0.012, 0.5), at(mesh(tail, M.wet), end[0] + 0.02, end[1] - 0.012, -0.012, -0.5)), x, y, z, turn, tip, scale);
    };
  })();
  const dice = (n: number, colors: number[], height: number, radius = 0.32, seed = 11, size = 0.018) => heap({ n, size: [size, size, size], colors, height, radius, seed, lie: 2 }, new RoundedBoxGeometry(1.6, 1.3, 1.6, 2, 0.25), new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 0.6 }));
  const sev = (n: number, height: number, radius = 0.34) => heap({ n, size: [1, 1, 1], colors: [0xe9b02c, 0xf2c04a, 0xd99a1c], height: height + 0.012, radius, seed: 13, lie: 1.2 }, curl(0.036, 0.0042, 2.4, () => 1, undefined, 5, 10), matte(0xffffff, 0.6));
  const peanut = lump([0.024, 0.017, 0.017], { rough: 0.06, detail: 5, from: 0xd9a066, to: 0xb8733a });
  const peanuts = (n: number, height: number, radius = 0.3, seed = 17) => heap({ n, size: [1, 1, 1], colors: [0xffffff, 0xf3dcc0], height: height + 0.012, radius, seed, lie: 1 }, peanut, M.painted);

  const bread = { dosa: toasted(0xe9bd6c, 0xc97f2c, 0x8c4313, 5, 2), roti: toasted(0xe6c48c, 0xc88f49, 0x6b3412, 9, 6), fried: toasted(0xd89a45, 0xb56a20, 0x74380f, 8, 4) };
  const crust = (map: THREE.Texture, roughness = 0.62) => new THREE.MeshStandardMaterial({ map, roughness, bumpMap: grainy, bumpScale: 1.4, side: THREE.DoubleSide });
  const flat = (radius: number, map: THREE.Texture, seed: number, thick = 0.026) => {
    const shape = new THREE.SphereGeometry(1, 80, 30);
    const uv = shape.getAttribute("uv") as THREE.BufferAttribute;
    const p = shape.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) * 0.5 + 0.5, p.getZ(i) * 0.5 + 0.5);
    return mesh(sculpt(shape, (v) => {
      const edge = 1 + 0.035 * noise(Math.atan2(v.z, v.x) * 1.3 + seed, seed, 2);
      v.set(v.x * radius * edge, Math.sign(v.y) * thick * Math.abs(v.y) ** 0.45 + 0.02 * noise(v.x * 2.4 + seed, v.z * 2.4, 3), v.z * radius * edge);
    }), crust(map));
  };
  const butter = (x: number, y: number, z: number) => at(mesh(new RoundedBoxGeometry(0.09, 0.035, 0.075, 4, 0.013), glossy(0xf8dc7a, 0.3)), x, y, z, 0.5);
  const vada = (scale = 1) => mesh(sculpt(new THREE.TorusGeometry(0.115 * scale, 0.068 * scale, 26, 64), (p) => p.multiplyScalar(1 + 0.07 * noise(p.x * 13, p.y * 13, p.z * 13)), (p) => C(0xc97a2a).lerp(C(0x86430f), clamp(0.45 + noise(p.x * 15, p.y * 15, p.z * 15) * 1.2))).rotateX(Math.PI / 2), M.painted);
  const idli = () => mesh(sculpt(new THREE.SphereGeometry(1, 56, 34), (p) => p.set(p.x * 0.17, Math.sign(p.y) * 0.062 * Math.abs(p.y) ** 0.8 * (1 + 0.06 * noise(p.x * 12, p.z * 12, 1)), p.z * 0.17)), new THREE.MeshStandardMaterial({ color: 0xf5eee0, roughness: 0.8, bumpMap: grainy, bumpScale: 2.2, emissive: 0xfff0d8, emissiveIntensity: 0.06 }));
  const bun = (seed: number, scale = 1) => {
    const top = C(0xb8641f);
    const side = C(0xf0d2a0);
    return mesh(sculpt(new THREE.SphereGeometry(1, 48, 32), (p) => p.set(0.19 * scale * Math.sign(p.x) * Math.abs(p.x) ** 0.8, 0.105 * scale * Math.sign(p.y) * Math.abs(p.y) ** 0.8 + 0.004 * noise(p.x * 5 + seed, p.z * 5), 0.17 * scale * Math.sign(p.z) * Math.abs(p.z) ** 0.8), (p) => side.clone().lerp(top, clamp(p.y * 2.2 + 0.25 + 0.4 * noise(p.x * 3, p.z * 3, seed)))), new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4 }));
  };
  const roll = (length: number, radius: number, map: THREE.Texture, turns = 1.9, seed = 1) => {
    const shape = new THREE.PlaneGeometry(1, 1, 130, 60);
    return mesh(sculpt(shape, (p, uv) => {
      const a = uv.x * turns * Math.PI * 2;
      const r = radius * (0.62 + 0.38 * uv.x) * (1 + 0.1 * (uv.y - 0.5)) + 0.006 * noise(uv.x * 9 + seed, uv.y * 9, seed);
      const ragged = 0.018 * noise(uv.x * 14 + seed, uv.y > 0.5 ? 9 : 2, seed);
      p.set((uv.y - 0.5) * length + (uv.y > 0.92 || uv.y < 0.08 ? ragged : 0), Math.sin(a) * r + radius, Math.cos(a) * r);
    }), crust(map, 0.5));
  };
  const noodles = (n: number, colors: number[]) => {
    const random = seeded(21);
    return Array.from({ length: n }, () => {
      const points = Array.from({ length: 8 }, () => {
        const [a, r] = [random() * 6.3, Math.sqrt(random()) * 0.375];
        return new THREE.Vector3(Math.cos(a) * r, 0.02 + 0.14 * (1 - (r / 0.42) ** 2) + random() * 0.025, Math.sin(a) * r);
      });
      return mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 60, 0.0085, 6), glossy(pick(colors, random()).getHex(), 0.4));
    });
  };
  const strips = (n: number, colors: number[], height: number, seed = 23) => heap({ n, size: [0.055, 0.007, 0.01], colors, height: height + 0.02, radius: 0.3, seed, lie: 0.9 }, new RoundedBoxGeometry(1, 1, 1, 2, 0.2), new THREE.MeshPhysicalMaterial({ roughness: 0.32, clearcoat: 0.7 }));
  const lettuce = (n: number, seed: number) => spots(n, 0.24, seed, (x, z, random, i) => at(mesh(disc(0.21, (px, pz, r) => 0.05 * r * r + 0.05 * r * noise(px * 22 + i, pz * 22, i), (px, pz, r) => C(0x9cc04a).lerp(C(0x3f7a24), clamp(r * 1.1 + noise(px * 15, pz * 15, i) * 0.5)), 16, 60), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide })), x, 0.03 + random() * 0.03, z, random() * 6, (random() - 0.5) * 0.7));

  /* Dishes */

  /** How high a heap of rice is. Toppings sit on it. */
  const TOP = 0.21;
  const biryani = (extra: Item[], seed: number) => group(rice([0xfff6e2, 0xfff6e2, 0xf8e5bb, 0xf0a92e, 0xe07b16, 0xf6c55a], { seed, base: 0xd9a955 }), onions(46, TOP), mint(TOP, 4), herbs(7, TOP, seed), extra);
  const friedRice = (extra: Item[], seed: number, tint = [0xf3dcae, 0xe9c98f, 0xdcae6a]) => group(rice(tint, { seed, base: 0xc79a58 }), dice(60, [0xe5701c, 0x5a9a2f, 0xf0e3bd, 0x4d8a28], TOP, 0.34, seed), extra);
  const curry = (color: number, oil: number, extra: (Item | Item[])[], options: Parameters<typeof sauce>[2] = {}) => inBowl(sauce(color, oil, options), ...extra);
  const chicken = (n: number, seed: number, from: number, to: number) => lumps(n, 0.012, 0.23, seed, 0.088, from, to);
  const legs = (seed: number, from = 0x9a4a18, to = 0x6a2a0c) =>
    [0, 1].map((i) => at(group(mesh(lump([0.1, 0.075, 0.075], { seed: seed + i, from, to, rough: 0.16 }), M.wet), at(mesh(new THREE.CapsuleGeometry(0.016, 0.1, 6, 12).rotateZ(Math.PI / 2), soft(0xf3e6cd)), 0.13, 0, 0)), i ? 0.12 : -0.12, 0.215, i ? -0.03 : 0.09, i * 2.4 + 0.5));
  const kidneys = (n: number, colors: number[], size = 0.021, seed = 31) => {
    const random = seeded(seed);
    return many(bead, new THREE.MeshPhysicalMaterial({ roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15 }), n, (d) => {
      const [a, r] = [random() * 6.3, Math.sqrt(random()) * 0.35];
      d.position.set(Math.cos(a) * r, 0.002 + random() * 0.006, Math.sin(a) * r);
      d.rotation.y = random() * 6.3;
      d.scale.set(size * 1.35, size * 0.8, size * 0.9);
      return pick(colors, random());
    });
  };

  const DISHES: Record<string, () => Item> = {
    "Veg Dum Biryani": () => biryani([...cashews(8, TOP, 0.26), dice(26, [0xe5701c, 0x5a9a2f], TOP, 0.32, 4)], 1),
    "Paneer Biryani": () => biryani([...paneer(6, 0.17, 0.24, 2), ...cashews(4, TOP, 0.2)], 2),
    "Egg Biryani": () => biryani([halfEgg(-0.12, 0.225, 0.06, 0.4), halfEgg(0.13, 0.215, -0.02, 2), halfEgg(0.02, 0.18, 0.22, 1.2, 0.45)], 3),
    "Hyderabadi Chicken Biryani": () => biryani([...legs(4), lemon(0.22, 0.16, 0.17, 1)], 4),
    "Mutton Biryani": () => biryani([...lumps(6, 0.185, 0.25, 41, 0.078, 0x7a3a18, 0x4c1f0b)], 5),
    "Jeera Rice": () => group(rice([0xfffaf0, 0xfffaf0, 0xf6ecd8], { seed: 6, base: 0xe6dcc2 }), heap({ n: 70, size: [0.0042, 0.0042, 0.014], colors: [0x5a3a1c, 0x3f2712], height: TOP + 0.004, radius: 0.36, seed: 7 }), herbs(8, TOP, 9)),
    "Lemon Rice": () => group(rice([0xf8d23a, 0xf2c21e, 0xfbe07a], { seed: 8, base: 0xd9ae2a }), peanuts(24, TOP), herbs(7, TOP, 4, 0.07, slimLeaf, [0x2f5f1c, 0x3b7424], 0.28), heap({ n: 60, size: [0.0055, 0.0055, 0.0055], colors: [0x1d140e], height: TOP + 0.004, radius: 0.35, seed: 5 }), chilli(-0.02, 0.225, 0.08, 0.6)),
    "Egg Fried Rice": () => friedRice(lumps(9, 0.17, 0.26, 51, 0.045, 0xf8d568, 0xf2b93a, M.painted, 0.4), 9),
    "Schezwan Fried Rice": () => friedRice([chilli(0.06, 0.225, 0.05, 1.2), strips(18, [0xc22a12, 0x4d8a28], TOP)], 10, [0xe8904a, 0xd96a2a, 0xf0a868]),
    "Millet Khichdi": () => inBowl(under(0.385, 0.05, 0xd9a83a), heap({ n: 1500, size: [0.0105, 0.009, 0.0105], colors: [0xf0c65a, 0xe2ae3a, 0xf6da8a, 0xc98f2a], radius: 0.385, height: 0.05, seed: 12 }), dice(24, [0xe5701c, 0x5a9a2f], 0.05, 0.32), herbs(7, 0.05, 3), butter(0.02, 0.065, 0.02)),
    "Rava Upma": () => inBowl(under(0.385, 0.1, 0xe6d3a4), heap({ n: 1900, size: [0.0085, 0.0075, 0.0085], colors: [0xf3e6c4, 0xeedcae, 0xfaf0d8], radius: 0.385, height: 0.1, seed: 14 }), ...cashews(6, 0.1, 0.22), herbs(6, 0.1, 5, 0.07, slimLeaf, [0x2f5f1c, 0x3b7424]), dice(24, [0xe5701c, 0x5a9a2f, 0xc22a12], 0.1)),
    "Quinoa Salad": () => inBowl(under(0.385, 0.1, 0xd9bd84), heap({ n: 1700, size: [0.0095, 0.0085, 0.0095], colors: [0xf0dfb4, 0xe3c98c, 0xa8542c], radius: 0.385, height: 0.1, seed: 15 }), dice(70, [0x6fae3a, 0xd23a1c, 0x8bc34a], 0.1), ...cashews(5, 0.1, 0.22), herbs(14, 0.1, 6)),

    "Dal Makhani": () => curry(0x5a1f0c, 0x9a3f14, [kidneys(110, [0x35110a, 0x4c1a0e, 0x260b06]), herbs(6, 0.012, 2)], { swirl: 0.95, seed: 3 }),
    "Paneer Butter Masala": () => curry(0xd9581a, 0xf0861e, [...paneer(6, 0.02, 0.24, 7), herbs(7, 0.03, 4)], { swirl: 0.55, seed: 5 }),
    "Kadai Paneer": () => curry(0xa83a10, 0xd96a1c, [...paneer(6, 0.02, 0.24, 9), dice(26, [0x4d8a28, 0xc22a12, 0xe9d2c0], 0.02, 0.34, 9, 0.03), herbs(6, 0.03, 7)], { seed: 7, bumpy: 0.02 }),
    "Chilli Paneer": () => curry(0x6a1c08, 0xa8380f, [...paneer(7, 0.03, 0.25, 11, 0xd98a3a, 0x8a3a10), dice(30, [0x4d8a28, 0xc22a12, 0xf0dcd0], 0.03, 0.34, 12, 0.03)], { seed: 9 }),
    "Butter Chicken": () => curry(0xe0601c, 0xf39a2e, [...chicken(5, 13, 0xe07a30, 0xb84a14), herbs(6, 0.03, 5)], { swirl: 0.75, seed: 11 }),
    "Chettinad Chicken": () => curry(0x6a2a0e, 0x9a4a14, [...chicken(6, 14, 0x8a4418, 0x5a240c), herbs(6, 0.03, 6, 0.07, slimLeaf, [0x2f5f1c, 0x3b7424]), chilli(0.05, 0.05, 0.1, 0.4)], { seed: 13, bumpy: 0.02 }),
    "Rogan Josh": () => curry(0x8a1c0a, 0xc2380f, [...lumps(6, 0.015, 0.23, 15, 0.085, 0x6e2a14, 0x451509), herbs(5, 0.03, 8)], { seed: 15 }),
    "Kung Pao Chicken": () => curry(0x5e1e08, 0x9a3f12, [...lumps(9, 0.03, 0.27, 16, 0.058, 0xb8642a, 0x7a3410), peanuts(18, 0.03), chilli(-0.08, 0.06, 0.06, 1.8), dice(16, [0x4d8a28, 0xc22a12], 0.03, 0.33, 13, 0.026)], { seed: 17 }),
    "Prawn Curry": () => curry(0xd8761e, 0xf09a28, [prawn(-0.14, 0.055, 0.05, 0.3), prawn(0.13, 0.055, 0.12, 2.2), prawn(0.04, 0.055, -0.15, 4.1), prawn(0.02, 0.09, 0.03, 5.2, -1.1), herbs(5, 0.03, 12, 0.07, slimLeaf, [0x2f5f1c, 0x3b7424])], { seed: 19 }),
    "Crab Masala": () => {
      const claw = (x: number, z: number, turn: number) => at(group(mesh(lump([0.11, 0.055, 0.07], { rough: 0.08, from: 0xe0531c, to: 0xb8300e }), M.wet), at(mesh(curl(0.075, 0.03, 1.7, (t) => 1.1 - 0.85 * t), glossy(0xd8421a)), 0.075, 0.0, -0.035, 0, -1.57), at(mesh(curl(0.06, 0.022, 1.5, (t) => 1.1 - 0.85 * t), glossy(0xe0602a)), 0.09, 0, 0.055, 0, 1.57)), x, 0.055, z, turn);
      return curry(0x9a3a0e, 0xd06a1c, [claw(-0.1, 0.09, 0.5), claw(0.1, -0.06, 3.4), herbs(6, 0.03, 13)], { seed: 21, bumpy: 0.02 });
    },
    "Veg Manchurian": () => curry(0x4c1606, 0x8a3210, [...lumps(8, 0.03, 0.25, 18, 0.075, 0x8a3a14, 0x4c1a08), dice(26, [0x6fae3a, 0x4d8a28, 0xdcebc0], 0.06, 0.3, 14, 0.012)], { seed: 23 }),
    "Grilled Chicken Bowl": () => inBowl(rice([0xfffaf0, 0xf6ecd8], { radius: 0.38, height: 0.06, n: 1300, seed: 16 }), [0, 1, 2, 3].map((i) => at(mesh(sculpt(new RoundedBoxGeometry(0.26, 0.05, 0.085, 6, 0.022), (p) => p.addScalar(0.004 * noise(p.x * 18 + i, p.y * 18, p.z * 18)), (p) => C(0xd08a4a).lerp(C(0x3a1808), clamp((Math.sin(p.x * 70) - 0.55) * 4) * (p.y > 0 ? 1 : 0.2)).lerp(C(0xa85a22), clamp(0.3 + noise(p.x * 14 + i, p.z * 14)))), M.painted), -0.06, 0.1 + i * 0.012, -0.13 + i * 0.088, 0.15, 0.25)), dice(30, [0xd23a1c, 0xe8452a], 0.06, 0.12, 15, 0.024).translateX(0.24), herbs(18, 0.08, 9, 0.05)),

    "Sprouts Chaat": () => inBowl(under(0.385, 0.09, 0x8a7a3a), heap({ n: 420, size: [0.022, 0.016, 0.018], colors: [0x8a9a3a, 0xa8b04a, 0x6f7f2a, 0x9a7a3a], radius: 0.37, height: 0.09, seed: 18, lie: 2 }, bead, new THREE.MeshPhysicalMaterial({ roughness: 0.42, clearcoat: 0.5 })), heap({ n: 170, size: [0.9, 0.9, 0.9], colors: [0xf8f2e2], radius: 0.36, height: 0.105, seed: 19, lie: 2 }, curl(0.02, 0.0036, 2.2, (t) => 1 - 0.5 * t, undefined, 5, 8)), dice(60, [0xd23a1c, 0xf0dcea, 0xe8c4d8], 0.09), herbs(12, 0.1, 10), lemon(0.17, 0.1, 0.12, 0.8)),
    "Bhel Puri": () => inBowl(under(0.385, 0.13, 0xd9b26a), heap({ n: 620, size: [0.017, 0.014, 0.03], colors: [0xfdf3dc, 0xf6e4bf, 0xf3d79c], radius: 0.38, height: 0.13, seed: 20, lie: 2 }), sev(190, 0.13), peanuts(16, 0.14), dice(64, [0xd23a1c, 0xeedbe6, 0x8a1f4a], 0.14), herbs(14, 0.14, 11)),
    "Pani Puri": () => group(spots(6, 0.27, 22, (x, z, random) => at(group(mesh(sculpt(new THREE.SphereGeometry(0.125, 44, 32, 0, Math.PI * 2, 0.62, Math.PI - 0.62), (p) => p.multiplyScalar(1 + 0.05 * noise(p.x * 14, p.y * 14, p.z * 14))), crust(bread.fried, 0.45)), at(mesh(new THREE.CircleGeometry(0.095, 30).rotateX(-Math.PI / 2), glossy(0x4a6a1c, 0.15)), 0, 0.045, 0), at(heap({ n: 26, size: [0.012, 0.012, 0.012], colors: [0xe9b02c, 0xd99a1c, 0x5a9a2f], radius: 0.06, height: 0.02 }), 0, 0.05, 0)), x, 0.112, z, random() * 6, (random() - 0.5) * 0.3))),

    "Idli Sambar": () => inBowl(sauce(0xc2611a, 0xe08a2a, { seed: 25, bumpy: 0.016 }), at(idli(), -0.12, 0.055, 0.02, 0, 0.12), at(idli(), 0.13, 0.075, 0.03, 1, -0.2), dice(14, [0xe5701c, 0x5a9a2f, 0xd23a1c], 0.01, 0.36, 24, 0.02), herbs(6, 0.02, 14, 0.065, slimLeaf, [0x2f5f1c, 0x3b7424], 0.33)),
    "Medu Vada": () => group(at(vada(), -0.16, 0.07, 0.08), at(vada(), 0.17, 0.07, 0.06, 1), at(vada(), 0.0, 0.15, -0.06, 2, 0.5)),
    "Masala Dosa": () => group(at(roll(1.25, 0.12, bread.dosa), 0, 0.01, 0)),
    "Mysore Masala Dosa": () => group(at(roll(1.2, 0.125, bread.dosa, 1.9, 5), 0, 0.01, 0), at(mesh(lump([0.05, 0.03, 0.05], { from: 0xb8300e, to: 0x8a1c08 }), M.wet), 0.02, 0.26, 0)),
    "Aloo Paratha": () => group(at(flat(0.42, bread.roti, 1), 0.02, 0.035, 0), at(flat(0.41, bread.roti, 5), -0.03, 0.088, -0.02, 1.2), butter(0.02, 0.135, 0.02)),
    "Chole Bhature": () => group(at(inBowl(sauce(0x6a2a0c, 0xa8501a, { seed: 27 }), lumps(20, 0.01, 0.33, 25, 0.036, 0xd99a4a, 0xa8642a, M.wet, 0.08), herbs(5, 0.02, 15)), -0.14, 0, -0.08, 0, 0, 0.74), at(mesh(sculpt(new THREE.SphereGeometry(1, 60, 40), (p) => p.set(p.x * 0.27, p.y * 0.14 * (1 + 0.12 * noise(p.x * 3, p.z * 3)), p.z * 0.25)), crust(bread.fried, 0.5)), 0.2, 0.13, 0.16, 0.4)),
    "Pav Bhaji": () => group(at(curry(0xb83a10, 0xe0701c, [butter(0, 0.03, 0), herbs(7, 0.02, 16), dice(22, [0xeedbe6, 0xd98ab8], 0.01, 0.3)], { seed: 29, bumpy: 0.03 }), -0.13, 0, -0.06, 0, 0, 0.76), at(bun(1), 0.21, 0.1, 0.13, 0.4, 0, 0.95), at(bun(2), 0.25, 0.1, -0.2, 0.2, 0, 0.88)),
    "Vada Pav": () => group([[-0.17, 0.05, 0.4], [0.18, 0.02, 1.0]].map(([x, z, turn], i) => at(group(at(bun(3 + i), 0, 0.07, 0), at(mesh(lump([0.155, 0.075, 0.15], { seed: i, from: 0xd99a2a, to: 0xa8601a, rough: 0.14 }), M.painted), 0, 0.16, 0), at(mesh(lump([0.17, 0.018, 0.16], { from: 0x4a7a1c, to: 0x2f5a14 }), M.wet), 0, 0.12, 0), at(bun(7 + i), 0, 0.26, 0)), x!, 0.02, z!, turn!, 0, 0.95)), chilli(0.0, 0.05, 0.3, 0.2, 0x3f7a1c)),
    "Dabeli": () => group([[-0.17, 0.02, 0.2], [0.18, 0.05, 0.9]].map(([x, z, turn], i) => at(group(at(bun(5 + i), 0, 0.07, 0), at(mesh(lump([0.17, 0.05, 0.16], { seed: i + 4, from: 0xa8441a, to: 0x7a2a0e }), M.wet), 0, 0.15, 0), at(bun(9 + i), 0, 0.23, 0), at(peanuts(9, 0.02, 0.1, 30 + i), 0, 0.32, 0), at(heap({ n: 40, size: [0.012, 0.012, 0.012], colors: [0xc2182a, 0xe04a5a], radius: 0.11, height: 0.02, seed: i }, bead, glossy(0xffffff)), 0, 0.325, 0)), x!, 0.02, z!, turn!, 0, 0.95))),
    "Chicken Kathi Roll": () => group([-0.13, 0.14].map((z, i) => at(group(at(roll(0.72, 0.095, bread.roti, 1.8, 3 + i), 0, 0, 0), at(mesh(new THREE.CylinderGeometry(0.118, 0.112, 0.36, 40, 1, true).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xece2cb, roughness: 0.9, side: THREE.DoubleSide })), -0.2, 0.1, 0), at(group(lumps(5, 0, 0.06, 60 + i, 0.034, 0xb85a22, 0x7a3410)), 0.35, 0.1, 0, 0, 0, 1)), 0, 0.01, z, 0.16 + i * 0.1))),
    "Veg Hakka Noodles": () => inBowl(under(0.385, 0.1, 0x9a6428), noodles(74, [0xe2b050, 0xd89a3a, 0xc98428]), strips(46, [0xe5701c, 0x5a9a2f, 0xd8ecc0, 0xc22a12], 0.12)),
    "Paneer Tikka Salad": () => inBowl(lettuce(9, 33), ...paneer(6, 0.1, 0.24, 26, 0xe8873a, 0xa8380f, 0.11), dice(14, [0xd23a1c], 0.1, 0.32, 27, 0.032), [0, 1, 2].map((i) => at(mesh(new THREE.TorusGeometry(0.06, 0.008, 10, 40), glossy(0xc88ab0)), -0.1 + i * 0.1, 0.13, 0.1 - i * 0.08, i, 1.2))),
    "Fish Fry": () => group([0, 1].map((i) => at(mesh(lump([0.3, 0.05, 0.13], { seed: 40 + i, rough: 0.1, from: 0xc2561a, to: 0x7a2a0a, scale: 2.4 }), M.painted), 0.0, 0.06 + i * 0.03, -0.1 + i * 0.2, 0.25 + i * 0.15)), lemon(0.28, 0.05, 0.02, 2.4), [0, 1, 2].map((i) => at(mesh(new THREE.TorusGeometry(0.07, 0.009, 10, 40), glossy(0xd8a8c4)), -0.24 + i * 0.05, 0.03 + i * 0.01, 0.24 - i * 0.03, 0, 1.5))),

    "Gulab Jamun": () => inBowl(sauce(0x8a4210, 0xb8641c, { bumpy: 0.002, seed: 31 }), [[-0.13, 0.07, 0.4], [0.13, 0.08, 1.4], [0.01, -0.13, 2.2]].map(([x, z, s]) => at(mesh(lump([0.128, 0.122, 0.128], { rough: 0.025, detail: 14, seed: s, from: 0x7a3210, to: 0x4a1806 }), M.wet), x!, 0.05, z!))),
    "Rasmalai": () => inBowl(sauce(0xf3dfae, 0xf8ebc8, { bumpy: 0.003, seed: 33 }), [[-0.13, 0.08], [0.13, 0.07], [0, -0.13]].map(([x, z], i) => at(mesh(lump([0.13, 0.055, 0.13], { rough: 0.05, seed: i, from: 0xfaeec4, to: 0xf3dc9a }), M.painted), x!, 0.03, z!)), heap({ n: 34, size: [0.018, 0.004, 0.006], colors: [0x7a9a3a, 0x9ab84a], radius: 0.26, height: 0.08, seed: 28 }), heap({ n: 26, size: [0.022, 0.0022, 0.0022], colors: [0xc2380f], radius: 0.28, height: 0.082, seed: 29 })),
    "Fruit Custard": () => inBowl(sauce(0xf3cf6a, 0xf8dc8a, { bumpy: 0.004, seed: 35 }), dice(34, [0xf8f0cf, 0xc2182a, 0x8ab83a, 0xf0a02a], 0.02, 0.32, 30, 0.03), heap({ n: 60, size: [0.016, 0.016, 0.016], colors: [0xa80f24, 0xc92a3a], radius: 0.3, height: 0.03, seed: 31 }, bead, glossy(0xffffff, 0.2)), mint(0.03, 2)),
    "Chocolate Brownie": () => group([[-0.12, 0.075, 0.03, 0.3], [0.14, 0.075, 0.06, -0.25], [0.02, 0.215, 0.02, 0.75]].map(([x, y, z, turn], i) => at(mesh(sculpt(new RoundedBoxGeometry(0.27, 0.13, 0.25, 9, 0.022), (p) => {
      const n = noise(p.x * 22 + i * 4, p.y * 22, p.z * 22 + i, 4);
      p.multiplyScalar(1 + 0.045 * n);
      if (p.y > 0.05) p.y -= 0.02 * Math.max(0, 0.12 - Math.abs(noise(p.x * 11 + i * 5, p.z * 11, 2))) * 8;
    }, (p) => C(0x2c150b).lerp(C(p.y > 0.055 ? 0x5a3018 : 0x180a05), clamp(0.4 + noise(p.x * 18 + i, p.y * 18, p.z * 18)))), M.painted), x!, y!, z!, turn!)), heap({ n: 60, size: [0.011, 0.009, 0.01], colors: [0x2c150b, 0x3f2010], radius: 0.4, height: 0, seed: 32 }, bead, M.crumb)),
    "Peanut Chikki": () => group([[-0.1, 0.03, 0.08, 0.35], [0.13, 0.03, -0.02, 0.05], [0.0, 0.085, 0.05, 0.9]].map(([x, y, z, turn], i) => at(group(mesh(sculpt(new RoundedBoxGeometry(0.33, 0.046, 0.22, 6, 0.012), (p) => p.addScalar(0.004 * noise(p.x * 20 + i, p.y * 20, p.z * 20)), (p) => C(0xb8661a).lerp(C(0x7a3a0c), clamp(0.5 + noise(p.x * 20, p.z * 20, i)))), M.wet), many(peanut, M.painted, 54, (d, k) => {
      const random = seeded(k * 7 + i);
      d.position.set((random() - 0.5) * 0.29, 0.024, (random() - 0.5) * 0.18);
      d.rotation.set(random(), random() * 6, 0);
      return null;
    })), x!, y!, z!, turn!))),
  };
  const mini = (name: string, x: number, z: number, scale = 0.5) => at(DISHES[name]!(), x, 0.01, z, 0, 0, scale);
  DISHES["Veg Thali"] = () => group(mini("Jeera Rice", 0, 0.02, 0.48), mini("Dal Makhani", -0.24, -0.2, 0.42), mini("Paneer Butter Masala", 0.24, -0.2, 0.42), mini("Aloo Paratha", 0.0, 0.32, 0.4), mini("Fruit Custard", 0, -0.36, 0.36));

  const made = new Map<string, THREE.Object3D>();
  return {
    /** "Masala Dosa (Large)" and "Masala Dosa" look the same. Something new on the menu gets a plain curry. */
    make(name: string): THREE.Object3D {
      const base = name.replace(/ \([^)]*\)$/, "");
      if (!made.has(base)) made.set(base, (DISHES[base] ?? DISHES["Rogan Josh"]!)());
      return made.get(base)!.clone(true);
    },
    names: Object.keys(DISHES),
  };
}
export type Kitchen = ReturnType<typeof kitchen>;
/** Long breads get the front of the plate; rice gets the middle. */
export const isLong = (name: string) => /dosa|kathi roll/i.test(name);
export const isBread = (name: string) => /dosa|paratha|kathi roll/i.test(name);
export const isRice = (name: string) => /rice|biryani/i.test(name);
