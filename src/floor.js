import * as THREE from 'three';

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

export function metalFloor(root, name = 'Floor') {
  let material = null;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const list = [o.material].flat();
    const i = list.findIndex((m) => m?.name === name);
    if (i < 0) return;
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
    if (Array.isArray(o.material)) o.material[i] = material;
    else o.material = material;
  });
  return material;
}

// The floor's roughness (green, as three reads it): METAL.roughness, varied by WEAR. Tiling
// value noise: a few octaves of soft smudges, then a finer grain.
function wearMap() {
  const { amount, smudge, tile, pixels: n, seed } = WEAR;
  let a = seed;
  const random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Value noise with `cells` cells across the tile, wrapping, in [-1, 1].
  const octave = (cells) => {
    const grid = Float32Array.from({ length: cells * cells }, () => random() * 2 - 1);
    const at = (i, j) => grid[(j % cells) * cells + (i % cells)];
    const out = new Float32Array(n * n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const u = (x / n) * cells;
        const v = (y / n) * cells;
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const [fu, fv] = [u - i, v - j].map((f) => f * f * (3 - 2 * f));
        const top = THREE.MathUtils.lerp(at(i, j), at(i + 1, j), fu);
        const bottom = THREE.MathUtils.lerp(at(i, j + 1), at(i + 1, j + 1), fu);
        out[y * n + x] = THREE.MathUtils.lerp(top, bottom, fv);
      }
    return out;
  };
  const smudges = [
    [octave(4), 0.5],
    [octave(9), 0.3],
    [octave(20), 0.2],
  ];
  const grain = octave(160);
  const data = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    const soft = smudges.reduce((sum, [o, w]) => sum + o[k] * w, 0);
    const wear = soft * smudge + grain[k] * (1 - smudge);
    const g = THREE.MathUtils.clamp(METAL.roughness * (1 + amount * wear), 0, 1) * 255;
    data.set([g, g, g, 255], k * 4);
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / tile, 1 / tile);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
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
