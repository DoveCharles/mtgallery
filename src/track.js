import * as THREE from 'three';
import { FIXTURE, fixtureMaterials } from './fixtures.js';

// Track lighting (room 5555 right, the diorama's room; see TRACK in main.js): a square rail hung
// from the ceiling on thin rods, all the way round the room, its lengths crossing near the corners,
// with square spot heads (as the glass cards', see fixtures.js) hanging off it. The heads are only
// the look. The diorama's and the cards' light is their square spots (squareSpot in main.js); the
// wall washers' is drawn by the walls' own material (washWalls), as some thirty more real lights
// would be far too many for every surface to be lit by.
const RAIL = { width: 0.045, height: 0.05, rod: 0.006, rodEvery: 4 };
export const DROP = 0.26; // m from the rail's middle down to a head's pivot

// Adds the rail and its heads to `root`, the room. All in room-local metres: `rail` its height,
// `ceiling` what it hangs from, `lines` its lengths ([x0, z0, x1, z1]), `heads` [{ x, z, aim }],
// each `aim`ed at a point, or straight down (turned `yaw`) if it has none. Returns the lenses
// and halos, to leave out of the ambient occlusion.
export function addTrack(root, { rail, ceiling, lines, heads }) {
  const { size, depth, trim } = FIXTURE;
  const { can, lens, halo, haloSize } = fixtureMaterials();
  const group = new THREE.Group();
  group.name = 'Track';
  const batch = (name, geometry, material, matrices) => {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    mesh.name = name;
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    group.add(mesh);
    return mesh;
  };
  const place = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);

  const bars = [];
  const rods = [];
  for (const [x0, z0, x1, z1] of lines) {
    const length = Math.hypot(x1 - x0, z1 - z0);
    const turn = new THREE.Matrix4().makeRotationY(-Math.atan2(z1 - z0, x1 - x0));
    bars.push(place((x0 + x1) / 2, rail, (z0 + z1) / 2).multiply(turn).scale(new THREE.Vector3(length, 1, 1)));
    const spans = Math.round(length / RAIL.rodEvery);
    const inset = 0.4 / length; // the end rods, in from the rail's ends
    for (let i = 0; i <= spans; i++) {
      const t = inset + (1 - 2 * inset) * (i / spans);
      rods.push(place(x0 + (x1 - x0) * t, (rail + ceiling) / 2, z0 + (z1 - z0) * t));
    }
  }
  batch('TrackRail', new THREE.BoxGeometry(1, RAIL.height, RAIL.width), can, bars);
  batch('TrackRods', new THREE.CylinderGeometry(RAIL.rod, RAIL.rod, ceiling - rail, 8), can, rods);

  const pivots = heads.map(({ x, z, aim, yaw = 0 }) => {
    const m = new THREE.Matrix4();
    if (aim) {
      const [dx, dz] = [aim.x - x, aim.z - z];
      m.makeRotationY(Math.atan2(dx, dz));
      m.multiply(new THREE.Matrix4().makeRotationX(-Math.atan2(Math.hypot(dx, dz), rail - DROP - aim.y)));
    } else m.makeRotationY(yaw);
    return m.setPosition(x, rail - DROP, z);
  });
  batch('TrackAdapters', adapterGeometry(), can, heads.map(({ x, z }) => place(x, rail - RAIL.height / 2, z)));
  batch('TrackStems', stemGeometry(), can, heads.map(({ x, z }) => place(x, rail - DROP / 2, z)));
  batch('TrackHeads', new THREE.BoxGeometry(size, depth, size), can, pivots);
  const under = (d) => pivots.map((m) => m.clone().multiply(place(0, -depth / 2 - d, 0)));
  const flat = (s) => new THREE.PlaneGeometry(s, s).rotateX(Math.PI / 2);
  const glows = [batch('TrackLenses', flat(size - 2 * trim), lens, under(0.002))];
  // Only the heads pointing straight down have a halo (a tilted one's would cut the ceiling).
  const down = under(0.004).filter((_, i) => !heads[i].aim);
  if (down.length) {
    const glow = batch('TrackHalos', flat(haloSize), halo, down);
    glow.renderOrder = 1;
    glows.push(glow);
  }
  root.add(group);
  return glows;
}

// What joins a head to the rail: the adapter round its underside, and the stem down to the pivot.
export const adapterGeometry = () => new THREE.BoxGeometry(0.11, 0.05, 0.075);
export const stemGeometry = () => new THREE.CylinderGeometry(0.018, 0.018, DROP, 12);

// The washers' light on the walls: patches the walls' `material` (already patched by shade.js,
// whose vShadePos it reads). `room` is the room's inside (a world box); `lamps` are the washers
// [{ x, z, wall }] in world space, `wall` the way they face (0 +x, 1 -x, 2 +z, 3 -z). Each lights a
// stretch of its wall `spread` m to either side (soft enough to run into the next), only up to
// `top` (world y), over `soft` m: its barn doors keep the rest of the wall dark. Brightest at
// `middle`, easing off to `low` of that at the floor.
export function washWalls(material, room, lamps, { top, soft, middle, low, spread, intensity, colour }) {
  const uniforms = {
    washMin: { value: room.min.clone() },
    washMax: { value: room.max.clone() },
    washLamps: { value: lamps.map((l) => new THREE.Vector2(l.wall < 2 ? l.z : l.x, l.wall)) },
    washColour: { value: new THREE.Color(colour).multiplyScalar(intensity) },
    washShape: { value: new THREE.Vector4(top, soft, middle, low) },
    washSpread: { value: spread },
  };
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material)();
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 washMin;
uniform vec3 washMax;
uniform vec2 washLamps[${lamps.length}];
uniform vec3 washColour;
uniform vec4 washShape;
uniform float washSpread;
vec3 wallWash(vec3 p, vec3 n) {
  const float NEAR = 0.05; // m off the wall's plane, at most
  if (any(lessThan(p, washMin - NEAR)) || any(greaterThan(p, washMax + NEAR)) || p.y > washShape.x + washShape.y) return vec3(0.0);
  float wall = -1.0;
  if (n.x < -0.7 && p.x > washMax.x - NEAR) wall = 0.0;
  else if (n.x > 0.7 && p.x < washMin.x + NEAR) wall = 1.0;
  else if (n.z < -0.7 && p.z > washMax.z - NEAR) wall = 2.0;
  else if (n.z > 0.7 && p.z < washMin.z + NEAR) wall = 3.0;
  if (wall < 0.0) return vec3(0.0);
  float along = wall < 1.5 ? p.z : p.x;
  float sum = 0.0;
  for (int i = 0; i < ${lamps.length}; i++) {
    if (abs(washLamps[i].y - wall) > 0.5) continue;
    float d = (washLamps[i].x - along) / washSpread;
    sum += exp(-d * d);
  }
  float cut = 1.0 - smoothstep(washShape.x - washShape.y, washShape.x + washShape.y, p.y);
  float fall = mix(washShape.w, 1.0, smoothstep(washMin.y, washShape.z, p.y));
  return washColour * sum * cut * fall;
}`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `reflectedLight.directDiffuse += wallWash(vShadePos, inverseTransformDirection(normal, viewMatrix)) * BRDF_Lambert(material.diffuseColor);
#include <lights_fragment_maps>`,
      );
  };
  material.customProgramCacheKey = () => `${key}+wash${lamps.length}`;
  material.needsUpdate = true;
  material.userData.wash = uniforms;
}
