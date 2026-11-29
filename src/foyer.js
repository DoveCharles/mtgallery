import * as THREE from 'three';

// The cinema's foyer (room 5555 left): a grid of flush downlights in its ceiling, a dark trim
// ring round a glowing lens, each with a warm spot shining straight down.
const DOWNLIGHTS = {
  rows: 3, // along the room's longer side
  cols: 2,
  inset: 0.18, // of the ceiling's size, from each edge to the outer fixtures
  radius: 0.14, // the lens
  trim: 0.04, // the ring round it
  intensity: 22,
  angle: 0.75,
  penumbra: 0.55,
  decay: 1,
  color: 0xffe2c0,
};

export function addDownlights(root, name = 'Ceiling') {
  const ceiling = root.getObjectByName(name);
  if (!ceiling) return null;
  const box = new THREE.Box3().setFromObject(ceiling);
  const top = box.min.y - 0.005;
  const size = box.getSize(new THREE.Vector3());
  const long = size.x >= size.z ? 'x' : 'z';
  const short = long === 'x' ? 'z' : 'x';
  const { rows, cols, inset, radius, trim } = DOWNLIGHTS;
  const at = (axis, n, i) => box.min[axis] + size[axis] * (n === 1 ? 0.5 : inset + ((1 - 2 * inset) * i) / (n - 1));

  const group = new THREE.Group();
  group.name = 'Downlights';
  const ringGeometry = new THREE.RingGeometry(radius, radius + trim, 40).rotateX(Math.PI / 2);
  const lensGeometry = new THREE.CircleGeometry(radius, 40).rotateX(Math.PI / 2);
  const ringMaterial = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, metalness: 0.6, roughness: 0.4 });
  const lensMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(DOWNLIGHTS.color).multiplyScalar(3), toneMapped: false });
  const lights = [];
  const glows = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const p = new THREE.Vector3();
      p[long] = at(long, rows, r);
      p[short] = at(short, cols, c);
      p.y = top;
      const ring = new THREE.Mesh(ringGeometry, ringMaterial);
      const lens = new THREE.Mesh(lensGeometry, lensMaterial);
      ring.position.copy(p);
      lens.position.copy(p).y -= 0.002;
      const spot = new THREE.SpotLight(DOWNLIGHTS.color, DOWNLIGHTS.intensity, 0, DOWNLIGHTS.angle, DOWNLIGHTS.penumbra, DOWNLIGHTS.decay);
      spot.position.copy(p).y -= 0.01;
      spot.target.position.copy(p).y -= 5;
      spot.userData.intensity = spot.intensity;
      group.add(ring, lens, spot, spot.target);
      lights.push(spot);
      glows.push(lens);
    }
  // In the world frame, beside the room (its root may be scaled or moved).
  root.updateWorldMatrix(true, false);
  group.applyMatrix4(root.matrixWorld.clone().invert());
  root.add(group);
  return { lights, glows, meshes: glows };
}
