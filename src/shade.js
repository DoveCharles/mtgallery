import * as THREE from 'three';

// Shade zones: the sky and bounce light (the environment map and hemisphere light) reach
// every surface equally, roofed or not, so an indoor space looks as bright as outdoors.
// A shade zone is everything underneath an object (a ceiling), within its footprint: there
// surfaces get only `light` of that light (and that tinted `tint`), fading back to full over
// FEATHER outside it, except for surfaces out there that face away from it: a box ending at a
// wall's inner face would otherwise shade the far side of the wall too (e.g. a corridor open to
// the sky). (Not a fade inside the edge instead: that lit the room's own walls up.)
// Direct light (the sun, which the ceiling already shadows, and area lights) is untouched.
// The zones are shared by every patched material (the worlds are far apart, and some
// materials are shared between them).
// A void (see addVoid) is a wall that shows no light at all: inside its box, surfaces
// facing out of the wall are pure black.
// A light box (see setLightBox) keeps the point lights inside it (the lightbulb's) off every
// surface outside it: they cast no shadows, so they'd light the rooms through the walls.

const FEATHER = 0.25; // m
const MAX_ZONES = 4;
const MAX_VOIDS = 2;

const uniforms = {
  shadeMin: { value: Array.from({ length: MAX_ZONES }, () => new THREE.Vector3(1e9, 1e9, 1e9)) },
  shadeMax: { value: Array.from({ length: MAX_ZONES }, () => new THREE.Vector3(-1e9, -1e9, -1e9)) },
  shadeK: { value: Array(MAX_ZONES).fill(1) },
  shadeTint: { value: Array.from({ length: MAX_ZONES }, () => new THREE.Color(1, 1, 1)) },
  shadeOverride: { value: Array(MAX_ZONES).fill(0) },
  voidMin: { value: Array.from({ length: MAX_VOIDS }, () => new THREE.Vector3(1e9, 1e9, 1e9)) },
  voidMax: { value: Array.from({ length: MAX_VOIDS }, () => new THREE.Vector3(-1e9, -1e9, -1e9)) },
  voidFacing: { value: Array.from({ length: MAX_VOIDS }, () => new THREE.Vector3()) },
  // Everywhere, until it's set: no light is cut off.
  lightBoxMin: { value: new THREE.Vector3(-1e9, -1e9, -1e9) },
  lightBoxMax: { value: new THREE.Vector3(1e9, 1e9, 1e9) },
};

// The point and area lights' loops, with each light cut off outside the box if it's inside it
// (an area light has no shadow, so the diorama's spill would light room 5555 right's mirror
// cube through the video wall). The light's position is in view space: back to world space
// (the view matrix is a rotation and a translation).
const BOXED = { pointLight: 'getPointLightInfo( pointLight, geometryPosition, directLight );', rectAreaLight: 'rectAreaLight = rectAreaLights[ i ];' };
const boxed = (light, colour) =>
  `\n\t\t${colour} *= lightBoxed( transpose( mat3( viewMatrix ) ) * ( ${light}.position - viewMatrix[ 3 ].xyz ), vShadePos );`;
const lightsBegin = Object.values(BOXED).every((line) => THREE.ShaderChunk.lights_fragment_begin.includes(line))
  ? THREE.ShaderChunk.lights_fragment_begin
      .replace(BOXED.pointLight, BOXED.pointLight + boxed('pointLight', 'directLight.color'))
      .replace(BOXED.rectAreaLight, BOXED.rectAreaLight + boxed('rectAreaLight', 'rectAreaLight.color'))
  : null;
if (!lightsBegin) console.warn('shade: three.js light loops changed; light box off');
let zoneCount = 0;
let voidCount = 0;
const patched = new WeakSet();

// Adds the zones under `objects` (or world boxes; `light` of the light reaches them) and
// patches every standard material under `root`. Zones overlapping take the darkest, unless
// one is an `override`: inside that, its light is the light, whatever zone it's also in.
// Returns the index of the first zone it adds, for setShadeZone.
export function applyShadeZones(root, objects, light, tint = 0xffffff, { override = false } = {}) {
  const first = zoneCount;
  for (const o of objects) {
    if (zoneCount === MAX_ZONES) break;
    const b = o.isBox3 ? o : new THREE.Box3().setFromObject(o);
    uniforms.shadeMin.value[zoneCount].copy(b.min).setY(-1e4);
    uniforms.shadeMax.value[zoneCount].copy(b.max);
    uniforms.shadeK.value[zoneCount] = light;
    uniforms.shadeTint.value[zoneCount].set(tint);
    uniforms.shadeOverride.value[zoneCount] = override ? 1 : 0;
    zoneCount++;
  }

  patchMaterials(root);
  return first;
}

// Moves zone `i` (from applyShadeZones) to `box`, keeping its light.
export function setShadeZone(i, box) {
  uniforms.shadeMin.value[i].copy(box.min).setY(-1e4);
  uniforms.shadeMax.value[i].copy(box.max);
}

// Makes the surfaces in `box` (world space) that face `facing` (a world direction) pure black,
// in the materials applyShadeZones patches.
export function addVoid(box, facing) {
  if (voidCount === MAX_VOIDS) return;
  uniforms.voidMin.value[voidCount].copy(box.min);
  uniforms.voidMax.value[voidCount].copy(box.max);
  uniforms.voidFacing.value[voidCount].copy(facing).normalize();
  voidCount++;
}

// Point lights inside `box` (world space) reach only the surfaces inside it.
export function setLightBox(box) {
  uniforms.lightBoxMin.value.copy(box.min);
  uniforms.lightBoxMax.value.copy(box.max);
}

function patchMaterials(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [o.material].flat()) {
      if (!m.isMeshStandardMaterial || patched.has(m)) continue;
      patched.add(m);
      // On top of any patch the material has already (the procedural wood's, say).
      const before = m.onBeforeCompile.bind(m);
      const key = m.customProgramCacheKey.bind(m)();
      // A material's userData.shadeReflect, if set, is the light its reflections get in place
      // of the zones' (so a metal floor mirrors the sky alike in every room).
      const reflect = m.userData.shadeReflect;
      m.onBeforeCompile = (shader, renderer) => {
        before(shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vShadePos;')
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nvShadePos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
varying vec3 vShadePos;
uniform vec3 shadeMin[${MAX_ZONES}];
uniform vec3 shadeMax[${MAX_ZONES}];
uniform float shadeK[${MAX_ZONES}];
uniform vec3 shadeTint[${MAX_ZONES}];
uniform float shadeOverride[${MAX_ZONES}];
uniform vec3 voidMin[${MAX_VOIDS}];
uniform vec3 voidMax[${MAX_VOIDS}];
uniform vec3 voidFacing[${MAX_VOIDS}];
uniform vec3 lightBoxMin;
uniform vec3 lightBoxMax;
bool inLightBox(vec3 p) {
  return all(greaterThanEqual(p, lightBoxMin)) && all(lessThanEqual(p, lightBoxMax));
}
float lightBoxed(vec3 light, vec3 p) {
  return inLightBox(light) && !inLightBox(p) ? 0.0 : 1.0;
}
bool inVoid(vec3 p, vec3 n) {
  for (int i = 0; i < ${MAX_VOIDS}; i++) {
    if (all(greaterThanEqual(p, voidMin[i])) && all(lessThanEqual(p, voidMax[i])) && dot(n, voidFacing[i]) > 0.5) return true;
  }
  return false;
}
// How far out of zone i p is (0 inside, 1 from FEATHER out, and 1 for a surface just outside
// that faces away from it, n being its world normal).
float shadeOut(int i, vec3 p, vec3 n) {
  vec3 lo = shadeMin[i] - p, hi = p - shadeMax[i];
  vec3 q = max(lo, hi);
  float d = max(max(q.x, q.y), q.z); // distance outside the zone (<= 0 inside)
  vec3 away = step(0.0, q) * sign(hi - lo); // the sides it's out of
  return d > 0.0 && any(greaterThan(n * away, vec3(0.5))) ? 1.0 : smoothstep(0.0, ${FEATHER.toFixed(2)}, d);
}
vec3 shadeAt(vec3 p, vec3 n) {
  vec3 shade = vec3(1.0);
  for (int i = 0; i < ${MAX_ZONES}; i++) {
    if (shadeOverride[i] < 0.5) shade = min(shade, mix(shadeK[i] * shadeTint[i], vec3(1.0), shadeOut(i, p, n)));
  }
  for (int i = 0; i < ${MAX_ZONES}; i++) {
    if (shadeOverride[i] < 0.5) continue;
    shade = mix(shadeK[i] * shadeTint[i], shade, shadeOut(i, p, n));
  }
  return shade;
}`,
          )
          .replace('#include <lights_fragment_begin>', lightsBegin ?? '#include <lights_fragment_begin>')
          .replace(
            '#include <lights_fragment_maps>',
            `#include <lights_fragment_maps>
{
  vec3 shade = shadeAt(vShadePos, inverseTransformDirection(normal, viewMatrix));
  irradiance *= shade;
  iblIrradiance *= shade;
  #if defined( RE_IndirectSpecular )
    radiance *= ${reflect === undefined ? 'shade' : `vec3(${reflect.toFixed(4)})`};
  #endif
}`,
          )
          .replace(
            '#include <dithering_fragment>',
            `if (inVoid(vShadePos, inverseTransformDirection(normal, viewMatrix))) gl_FragColor.rgb = vec3(0.0);
#include <dithering_fragment>`,
          );
      };
      m.customProgramCacheKey = () => `${key}+shade${reflect ?? ''}`;
      m.needsUpdate = true;
    }
  });
}
