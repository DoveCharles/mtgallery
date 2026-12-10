import * as THREE from 'three';
import { wearNoise, wearTexture } from './wear.js';

// The cinema's floors (room 5555 left, the foyer's and the cinema's): metal, all one colour,
// laid in zigzag strips like the Red Room's floor, the strips told apart only by the grooves
// between them (a normal map). The floor's UVs are in Blender units (see the .blend), so the
// pattern is the same size everywhere.
//
// Each strip is WIDTH wide (across the zigzag), zigzagging PERIOD along the floor (Blender
// units, as the UVs). AMPLITUDE of PERIOD / 2 makes the zigs 45°.
const ZIGZAG = { width: 0.3, period: 0.6, amplitude: 0.3 };
const GROOVE = { width: 0.014, depth: 6 }; // half-width (Blender units) and how steep its sides look
const PIXELS = 512; // across one tile (WIDTH × PERIOD), along its longer side
const METAL = { color: 0x8c8f93, metalness: 0.85, roughness: 0.38, normal: 1 };
// Its wear: the roughness varies by up to ±amount of it, in soft smudges (`smudge` of it)
// and fine speckle, over a tile `tile` units square (big, so it doesn't look repeated).
const WEAR = { amount: 0.15, smudge: 0.75, tile: 3, pixels: 512, seed: 7 };

// With `worldUVs`, the floor's UVs are first set from its world position (for a room whose
// floor wasn't UV'd in Blender units). Only for a mesh that is all floor. With `reflect`, its
// reflections get that much of the sky, whatever shade zone it's in (see shade.js).
export function metalFloor(root, name = 'Floor', { worldUVs = false, reflect } = {}) {
  let material = null;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const list = [o.material].flat();
    const i = list.findIndex((m) => m?.name === name);
    if (i < 0) return;
    if (worldUVs && !Array.isArray(o.material)) setWorldUVs(o);
    material ??= new THREE.MeshStandardMaterial({
      name: 'MetalZigzag',
      color: METAL.color,
      metalness: METAL.metalness,
      roughness: 1, // (all in the map, see wearMap)
      roughnessMap: wearMap(),
      normalMap: zigzagNormals(),
      normalScale: new THREE.Vector2(METAL.normal, METAL.normal),
      side: list[i].side,
    });
    if (reflect !== undefined) material.userData.shadeReflect = reflect;
    if (Array.isArray(o.material)) o.material[i] = material;
    else o.material = material;
  });
  return material;
}

// UVs as the cinema's floors have them: world x and z, in metres. (A copy of the attribute:
// the room's other parts may share it.)
function setWorldUVs(mesh) {
  const pos = mesh.geometry.attributes.position;
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
  const v = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) {
    v.fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld);
    uv.setXY(k, v.x, v.z);
  }
  mesh.geometry.setAttribute('uv', uv);
}

// The floor's roughness (green, as three reads it): METAL.roughness, varied by WEAR.
function wearMap() {
  const { amount, tile, pixels } = WEAR;
  const texture = wearTexture(
    wearNoise(pixels, WEAR).map((v) => METAL.roughness * (1 + amount * v)),
    pixels,
  );
  texture.repeat.set(1 / tile, 1 / tile);
  return texture;
}

// One tile of the pattern: u across the strips (WIDTH), v along the zigzag (PERIOD). A point's
// strip coordinate is u plus the zigzag's offset at v; the grooves run where that's a whole
// number of strips.
function zigzagNormals() {
  const { width, period, amplitude } = ZIGZAG;
  const nu = Math.round((PIXELS * width) / Math.max(width, period));
  const nv = Math.round((PIXELS * period) / Math.max(width, period));
  const slope = amplitude / (period / 2); // d(offset)/dv along a zig
  const across = 1 / Math.sqrt(1 + slope * slope); // a strip's true width per unit of u
  const height = new Float32Array(nu * nv);
  for (let j = 0; j < nv; j++) {
    const v = (j / nv) * period;
    // A triangle wave: 0 at v = 0, `amplitude` at half a period.
    const tri = amplitude * (1 - Math.abs(1 - (2 * v) / period));
    for (let i = 0; i < nu; i++) {
      const t = ((i / nu) * width + tri) / width;
      const d = Math.abs(t - Math.round(t)) * width * across; // to the nearest groove
      const g = Math.max(0, 1 - d / GROOVE.width);
      height[j * nu + i] = -g * g;
    }
  }
  const data = new Uint8Array(nu * nv * 4);
  const du = width / nu;
  const dv = period / nv;
  const n = new THREE.Vector3();
  const at = (i, j) => height[((j + nv) % nv) * nu + ((i + nu) % nu)];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const sx = ((at(i + 1, j) - at(i - 1, j)) / (2 * du)) * GROOVE.width * 0.5 * GROOVE.depth;
      const sy = ((at(i, j + 1) - at(i, j - 1)) / (2 * dv)) * GROOVE.width * 0.5 * GROOVE.depth;
      n.set(-sx, -sy, 1).normalize();
      const k = (j * nu + i) * 4;
      data[k] = (n.x * 0.5 + 0.5) * 255;
      data[k + 1] = (n.y * 0.5 + 0.5) * 255;
      data[k + 2] = (n.z * 0.5 + 0.5) * 255;
      data[k + 3] = 255;
    }
  const texture = new THREE.DataTexture(data, nu, nv);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / width, 1 / period);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}
