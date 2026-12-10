import * as THREE from 'three';

// Surface wear: soft smudges and a fine grain in a surface's roughness (the cinema's floor, see
// floor.js, and room 5555's walls).

// Tiling value noise, `n` px square, in about [-1, 1]: a few octaves of soft smudges, `smudge`
// of it, then a finer grain.
export function wearNoise(n, { smudge = 0.75, seed = 7 } = {}) {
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
  const grain = octave(Math.round(n / 3.2));
  return Float32Array.from({ length: n * n }, (_, k) => smudges.reduce((sum, [o, w]) => sum + o[k] * w, 0) * smudge + grain[k] * (1 - smudge));
}

// A tiling greyscale texture of `values` (0 to 1), `n` px square.
export function wearTexture(values, n) {
  const data = new Uint8Array(n * n * 4);
  values.forEach((v, k) => {
    const g = THREE.MathUtils.clamp(v, 0, 1) * 255;
    data.set([g, g, g, 255], k * 4);
  });
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

// The walls': their roughness varied by up to ±amount of it, the noise laid on in the world
// (projected along whichever axis the surface faces most, so it needs no UVs), a tile `tile` m
// square. On a pale surface the roughness hardly shows (its diffuse light swamps its
// reflections), so `materials` gives each one a `tint` too: its colour varied by up to ±tint
// of it, with the same noise.
const WALL = { amount: 0.15, smudge: 0.75, tile: 3, pixels: 512, seed: 11 };
let wallNoise = null;

export function wallWear(root, materials) {
  wallNoise ??= wearTexture(
    wearNoise(WALL.pixels, WALL).map((v) => 0.5 + v / 2),
    WALL.pixels,
  );
  const done = new Set();
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [o.material].flat()) {
      if (!m?.isMeshStandardMaterial || !(m.name in materials) || done.has(m)) continue;
      done.add(m);
      const tint = materials[m.name]?.tint ?? 0;
      const amount = materials[m.name]?.amount ?? WALL.amount;
      const before = m.onBeforeCompile.bind(m);
      const key = m.customProgramCacheKey.bind(m)();
      m.onBeforeCompile = (shader, renderer) => {
        before(shader, renderer);
        shader.uniforms.wearMap = { value: wallNoise };
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vWearPos;\nvarying vec3 vWearNormal;')
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nvWearPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWearNormal = normalize(mat3(modelMatrix) * objectNormal);',
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vWearPos;
            varying vec3 vWearNormal;
            uniform sampler2D wearMap;
            float surfaceWear() {
              vec3 a = abs(vWearNormal);
              vec2 p = a.x > a.y && a.x > a.z ? vWearPos.zy : a.y > a.z ? vWearPos.xz : vWearPos.xy;
              return texture2D(wearMap, p / ${WALL.tile.toFixed(3)}).g * 2.0 - 1.0;
            }`,
          )
          .replace('#include <map_fragment>', `#include <map_fragment>\nfloat wear = surfaceWear();\ndiffuseColor.rgb *= 1.0 + ${tint.toFixed(3)} * wear;`)
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * (1.0 + ${amount.toFixed(3)} * wear), 0.0, 1.0);`,
          );
      };
      m.customProgramCacheKey = () => `${key}+wear${tint}/${amount}`;
      m.needsUpdate = true;
    }
  });
}
