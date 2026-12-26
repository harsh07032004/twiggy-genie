import * as THREE from "three";
import { hammered, sculpt, speckle } from "./shapes";

/** Everything made of metal: the plate, the bowls, the lid and the lamp. */

const V = (x: number, y: number) => new THREE.Vector2(x, y);
const spin = (points: [number, number][], sides = 96) => new THREE.LatheGeometry(new THREE.SplineCurve(points.map(([x, y]) => V(x, y))).getPoints(points.length * 9), sides);

export function brassKit() {
  const dents = hammered();
  const fine = speckle();
  fine.repeat.set(3, 3);
  const metal = (color: number, roughness: number, bumpScale: number, map = dents) =>
    new THREE.MeshPhysicalMaterial({ color, metalness: 1, roughness, bumpMap: map, bumpScale, roughnessMap: fine, side: THREE.DoubleSide, envMapIntensity: 1.15 });
  const plateMetal = metal(0xecb962, 0.36, 1.5);
  const bowlMetal = metal(0xecba66, 0.34, 1.6);
  const polished = metal(0xeab55c, 0.28, 0.3);

  const plateShape = spin([[0, 0.02], [0.6, 0.02], [1.2, 0.022], [1.46, 0.03], [1.56, 0.075], [1.63, 0.17], [1.69, 0.205], [1.725, 0.19], [1.7, 0.16], [1.64, 0.12], [1.56, 0.03], [1.4, 0], [0, 0]], 160);
  // Hammer marks are mapped from above, so they stay round all over the plate.
  const uv = plateShape.getAttribute("uv") as THREE.BufferAttribute;
  const at = plateShape.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, at.getX(i) * 0.5, at.getZ(i) * 0.5);

  const bowlShape = spin([[0, 0.02], [0.2, 0.02], [0.3, 0.05], [0.375, 0.14], [0.398, 0.245], [0.412, 0.262], [0.425, 0.25], [0.412, 0.14], [0.335, 0.03], [0.24, 0.0], [0, 0]], 72);
  const lidShape = spin([[0, 1.0], [0.12, 0.995], [0.6, 0.93], [1.1, 0.68], [1.42, 0.34], [1.55, 0.09], [1.6, 0.04], [1.66, 0.045], [1.67, 0.02], [1.6, 0.0], [1.52, 0.06], [1.38, 0.32], [1.06, 0.64], [0.58, 0.88], [0, 0.95]], 128);
  // Unrolled from the top like the skin of an orange, so the marks don't run together at the knob.
  const lidUv = lidShape.getAttribute("uv") as THREE.BufferAttribute;
  const lidAt = lidShape.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < lidUv.count; i++) {
    const [x, y, z] = [lidAt.getX(i), lidAt.getY(i), lidAt.getZ(i)];
    const across = Math.hypot(x, z) || 1;
    const down = Math.hypot(across, 1 - y) * 1.08;
    lidUv.setXY(i, (x / across) * down * 0.5, (z / across) * down * 0.5);
  }
  const knobShape = spin([[0, 0.3], [0.07, 0.29], [0.13, 0.22], [0.1, 0.13], [0.045, 0.07], [0.09, 0.02], [0.16, 0]], 40);

  const solid = (shape: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(shape, material);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };
  const scaled = (material: THREE.MeshPhysicalMaterial, u: number, v: number) => {
    const own = material.clone();
    own.bumpMap = dents.clone();
    own.bumpMap.repeat.set(u, v);
    return own;
  };
  const bowlDented = scaled(bowlMetal, 5, 1);
  const lidDented = scaled(plateMetal, 1, 1);

  return {
    plate: () => solid(plateShape, plateMetal),
    bowl: () => solid(bowlShape, bowlDented),
    lid: () => {
      const lid = new THREE.Group();
      const knob = solid(knobShape, polished);
      knob.position.y = 0.99;
      lid.add(solid(lidShape, lidDented), knob);
      return lid;
    },
    lamp: () => {
      const lamp = new THREE.Group();
      const body = solid(spin([[0, 0], [0.24, 0], [0.27, 0.03], [0.2, 0.06], [0.085, 0.12], [0.1, 0.17], [0.25, 0.23], [0.4, 0.33], [0.43, 0.42], [0.36, 0.5], [0.24, 0.545], [0.2, 0.56]], 72), polished);
      const lid = solid(spin([[0.215, 0.56], [0.21, 0.6], [0.15, 0.665], [0.06, 0.7], [0.035, 0.73], [0.065, 0.78], [0.045, 0.83], [0, 0.86]], 56), polished);
      const tube = (points: [number, number][], width: (t: number) => number, tall = 1) => {
        const path = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)));
        const steps = 60;
        const shape = new THREE.TubeGeometry(path, steps, 1, 20, false);
        const p0 = new THREE.Vector3();
        return solid(sculpt(shape, (p, at) => {
          path.getPointAt(Math.min(1, at.x), p0);
          p.sub(p0).multiplyScalar(width(at.x));
          p.z *= tall;
          p.add(p0);
        }), polished);
      };
      const spout = tube([[0.3, 0.36], [0.52, 0.36], [0.74, 0.43], [0.92, 0.56], [1.05, 0.63]], (t) => 0.135 * (1 - t) ** 1.2 + 0.055 + 0.03 * Math.max(0, t - 0.8) * 5, 1.15);
      const handle = tube([[-0.33, 0.47], [-0.52, 0.6], [-0.72, 0.58], [-0.78, 0.42], [-0.66, 0.29], [-0.5, 0.28], [-0.37, 0.33]], (t) => 0.034 + 0.012 * Math.cos(t * Math.PI * 2));
      lamp.add(body, lid, spout, handle);
      return lamp;
    },
  };
}
export type BrassKit = ReturnType<typeof brassKit>;
