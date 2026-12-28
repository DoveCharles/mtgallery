import * as THREE from 'three';
import { DROP, adapterGeometry, stemGeometry } from './track.js';

// Square spotlight fixtures on the ceiling (room 5555 right, over the cube on its plinth; the
// ones in the diorama's room hang off its track, see track.js): a dark metal can, `size` m square and `depth` deep, hanging from the ceiling, with
// a glowing square lens `trim` m in from its edges underneath. Only the look: the light itself is
// the square spot (squareSpot in main.js). The lens's glow is its own soft halo, not the bloom:
// the bloom's haze over the whole frame came and went as the lens did, lightening the room.
const HALO = { size: 2.2, strength: 0.35 };
export const FIXTURE = { size: 0.42, depth: 0.16, trim: 0.04, colour: 0xfff3e2, glow: 0.9 };

let housing = null;
let lens = null;
let halo = null;

function haloMaterial() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 8; i++) r.addColorStop(i / 8, `rgba(255,255,255,${Math.pow(1 - i / 8, 3)})`);
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    name: 'FixtureHalo', map, color: new THREE.Color(FIXTURE.colour).multiplyScalar(HALO.strength),
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
}

// The fixtures' materials, shared: the can, its lens and its halo.
export function fixtureMaterials() {
  housing ??= new THREE.MeshStandardMaterial({ name: 'FixtureCan', color: 0x161616, metalness: 0.6, roughness: 0.45 });
  lens ??= new THREE.MeshBasicMaterial({ name: 'FixtureLens', color: new THREE.Color(FIXTURE.colour).multiplyScalar(FIXTURE.glow), toneMapped: false });
  halo ??= haloMaterial();
  return { can: housing, lens, halo, haloSize: HALO.size };
}

// One fixture in `root`, under the ceiling straight above `at` (world space), found by looking
// up from `at` through `root`'s meshes (leaving out `skip`), turned `yaw` (radians, about the
// vertical). Returns its lens and halo, or null if there's no ceiling above.
export function addCeilingFixture(root, at, skip = [], yaw = 0) {
  const { size, depth, trim } = FIXTURE;
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((o) => o.isMesh && !skip.some((s) => s === o || o.parent === s) && meshes.push(o));
  const ray = new THREE.Raycaster(at, new THREE.Vector3(0, 1, 0));
  const hit = ray.intersectObjects(meshes, false)[0];
  if (!hit) return null;
  const top = hit.point.y;

  fixtureMaterials();
  const group = new THREE.Group();
  group.name = 'SquareSpotFixture';
  const can = new THREE.Mesh(new THREE.BoxGeometry(size, depth, size), housing);
  can.position.set(at.x, top - depth / 2, at.z);
  can.rotation.y = yaw;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(size - 2 * trim, size - 2 * trim).rotateX(Math.PI / 2), lens);
  glass.position.set(at.x, top - depth - 0.002, at.z);
  glass.rotation.y = yaw;
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(HALO.size, HALO.size).rotateX(Math.PI / 2), halo);
  glow.position.set(at.x, top - depth - 0.004, at.z);
  glow.renderOrder = 1;
  group.add(can, glass, glow);
  // In the world frame, beside the room (its root may be scaled or moved).
  group.applyMatrix4(root.matrixWorld.clone().invert());
  root.add(group);
  return [glass, glow];
}

// One tilting square head per card. All placements are in the card row's frame,
// with +Z towards the room, hanging off the track's rail at `rail` (world y). Only the lenses are
// excluded from ambient occlusion.
export function addCardFixtures(group, targets, out, rail) {
  const { size, depth, trim } = FIXTURE;
  const metal = new THREE.MeshStandardMaterial({ color: 0x222224, metalness: 0.55, roughness: 0.42 });
  const warm = new THREE.MeshBasicMaterial({
    color: new THREE.Color(FIXTURE.colour).multiplyScalar(FIXTURE.glow), toneMapped: false,
  });
  function batch(name, geometry, material = metal) {
    const mesh = new THREE.InstancedMesh(geometry, material, targets.length);
    mesh.name = name;
    group.add(mesh);
    return mesh;
  }
  const adapters = batch('CardSpotAdapters', adapterGeometry());
  const stems = batch('CardSpotStems', stemGeometry());
  const heads = batch('CardSpotHeads', new THREE.BoxGeometry(size, depth, size));
  const aperture = size - 2 * trim;
  const lenses = batch('CardSpotLenses', new THREE.PlaneGeometry(aperture, aperture).rotateX(Math.PI / 2), warm);
  const y = group.worldToLocal(new THREE.Vector3(0, rail, 0)).y;
  targets.forEach((target, i) => {
    adapters.setMatrixAt(i, new THREE.Matrix4().makeTranslation(target.x, y - 0.025, out));
    stems.setMatrixAt(i, new THREE.Matrix4().makeTranslation(target.x, y - DROP / 2, out));
    const pivot = new THREE.Vector3(target.x, y - DROP, out);
    const tilt = Math.atan2(pivot.z - target.z, pivot.y - target.y);
    const head = new THREE.Matrix4().makeRotationX(tilt).setPosition(pivot);
    heads.setMatrixAt(i, head);
    lenses.setMatrixAt(i, head.multiply(new THREE.Matrix4().makeTranslation(0, -depth / 2 - 0.001, 0)));
  });
  group.updateMatrixWorld(true);
  return lenses;
}
