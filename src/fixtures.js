import * as THREE from 'three';

// Square spotlight fixtures on the ceiling (room 5555 right, over the diorama and the cube on
// its plinth): a dark metal can, `size` m square and `depth` deep, hanging from the ceiling, with
// a glowing square lens `trim` m in from its edges underneath. Only the look: the light itself is
// the square spot (squareSpot in main.js).
const FIXTURE = { size: 0.42, depth: 0.16, trim: 0.04, colour: 0xfff3e2, glow: 0.9 };

let housing = null;
let lens = null;

// One fixture in `root`, under the ceiling straight above `at` (world space), found by looking
// up from `at` through `root`'s meshes (leaving out `skip`), turned `yaw` (radians, about the
// vertical). Returns its lens (to glow), or null if there's no ceiling above.
export function addCeilingFixture(root, at, skip = [], yaw = 0) {
  const { size, depth, trim } = FIXTURE;
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((o) => o.isMesh && !skip.some((s) => s === o || o.parent === s) && meshes.push(o));
  const ray = new THREE.Raycaster(at, new THREE.Vector3(0, 1, 0));
  const hit = ray.intersectObjects(meshes, false)[0];
  if (!hit) return null;
  const top = hit.point.y;

  housing ??= new THREE.MeshStandardMaterial({ name: 'FixtureCan', color: 0x161616, metalness: 0.6, roughness: 0.45 });
  lens ??= new THREE.MeshBasicMaterial({ name: 'FixtureLens', color: new THREE.Color(FIXTURE.colour).multiplyScalar(FIXTURE.glow), toneMapped: false });

  const group = new THREE.Group();
  group.name = 'SquareSpotFixture';
  const can = new THREE.Mesh(new THREE.BoxGeometry(size, depth, size), housing);
  can.position.set(at.x, top - depth / 2, at.z);
  can.rotation.y = yaw;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(size - 2 * trim, size - 2 * trim).rotateX(Math.PI / 2), lens);
  glass.position.set(at.x, top - depth - 0.002, at.z);
  glass.rotation.y = yaw;
  group.add(can, glass);
  // In the world frame, beside the room (its root may be scaled or moved).
  group.applyMatrix4(root.matrixWorld.clone().invert());
  root.add(group);
  return glass;
}
