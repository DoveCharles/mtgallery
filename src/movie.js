import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { loadSentences } from './cards.js';
import { draw, panelPieces, loadTick, INTERVALS } from './screens.js';
import { applyShadeZones, setShadeZone } from './shade.js';

// The cinema (room 5555 left). Where the "CardMovie" screen was (it's hidden now) hang three
// screens like the lobby's (a copy of its "CardScreens" panels, scaled to the screen's width),
// and their text behaves like the lobby's for now: each panel works through its own shuffle
// of the sentences, a new one every INTERVALS seconds, with a tick (see screens.js). The
// "Curtains" in front of them (one side in the .blend, mirrored here to the other side) start
// shut, lit by a row of UPLIGHT lamps on the floor in front of them. Once you're TRIGGER of the
// way from the cinema's back wall to the screen the show starts by itself: the house lights
// (the uplights and the floor strips) dim over DIM_TIME, then the curtains part over
// OPEN_TIME, then the screens start. They only run while you're in the room. An invisible
// wall WALL_AT of the way down keeps you back from the screen.
// The cinema is dark (a shade zone, see shade.js, from its back wall to the screen): what
// lights it is the screens' glow, once the curtains part, the uplights, and a strip of light
// along the floor down each side, SIDE_INSET m in from the side walls.
//
// The screen end can be made wider (see widen()): the room's geometry is stretched sideways,
// not at all at the back wall and by the whole factor from the stage's front on (the stage,
// curtains and screens just get wider), in between in proportion, so the side walls flare
// out towards the screen. The back wall itself is narrowed too, to just past its doorways
// (BACK_PAST_DOORS), for more of a wedge. Everything else (the strips, the uplights, the curtains, the
// invisible wall, the shade zone) is measured off the stretched room, so it follows.

// How much wider the screen end is (1: as modelled). DEBUG: the 1 and 2 keys change it (see
// main.js), kept in localStorage under WIDEN_KEY until it's settled and written in here.
const WIDEN = 1;
const WIDEN_KEY = 'cinemaWiden';
export const WIDEN_RANGE = { min: 0.5, max: 3, step: 0.05 };
// How much taller the screen end is (1: as modelled), the same way: the room's height above
// its floor is stretched, not at all at the back wall and by the whole factor from the
// stage's front on, so the ceiling rises towards the screen. DEBUG: the 3 and 4 keys change
// it (see main.js), kept under HEIGHT_KEY like WIDEN.
const HEIGHT = 1;
// The entrance end's side walls are pulled in to this far (m) past the outer edge of the
// doorways on each side, so the room fans out from there to the screen (null: as modelled).
// Between the doorways nothing moves.
const BACK_PAST_DOORS = 1;
const HEIGHT_KEY = 'cinemaHeighten';
export const HEIGHT_RANGE = { min: 0.5, max: 3, step: 0.05 };
// Of the way from the cinema's back wall to the screen:
const TRIGGER = 0.25; // the show starts
const WALL_AT = 0.5; // the invisible wall
const DIM_TIME = 3; // s
const OPEN_TIME = 6; // s
const STRIP_DIM = 0.15; // of the floor strips' light left once the house lights are down (the uplights go right out)
const BACK_RAY = 3; // m out from the screen the search for the back wall starts (past the curtain rail)
// Closed, each curtain reaches this far past the middle of the screen (m), so the two overlap
// and no sliver shows between their folds. Open, they're as they are in the .blend.
const OVERLAP = 0.4;
const CANVAS_W = 1024;
const PANEL_FILL = 0.85; // the three screens together span this much of the old screen's width (clear of the open curtains)
const SIDE_SLACK = 0.5; // m the shade zone reaches past the side walls
const CEILING_SLACK = 1; // m the shade zone reaches above the ceiling (measured out from the screen; it rises a little to the wall)
const OFFSET = 0.01; // m the text floats off the screens
const GLOW = 3; // each screen's area light at full (it fades in with the curtains)
const GLOW_COLOR = 0xdfe8ff;
const TICK = { volume: 0.12, ref: 30 }; // the ticks, heard from the screens (m: they're far off)
// The screens' bloom (see bloom.js) comes off a copy of them in this colour, seen only by the
// bloom: they're so big and bright their bloom would fog the whole room.
const HALO = 0x5a6070;
const DARK = 0.01; // of the sky and bounce light that reaches into the cinema
const SIDE_INSET = 0.5; // m
const STRIP = { width: 0.06, height: 0.03, color: 0xffa24a }; // m; the glowing strip itself
const STRIP_LIGHT = { height: 0.25, intensity: 6, tilt: 0.35 }; // its area light (m tall, tilt of its face from straight down, in turns of 90°)
// The lamps on the floor shining up the closed curtains: `out` m in front of them, evenly
// spaced across the pair of them (half a gap in from each end), aimed `aim` of the way up.
// They graze the curtains: the closer in, the lower down the light starts.
const UPLIGHT = { count: 8, out: 0.12, below: 0.45, aim: 0.85, intensity: 20, decay: 1, angle: 0.4, penumbra: 0.6, color: 0xffc27a };
const LAMP = { radius: 0.07, height: 0.1 }; // m; the lamp itself, a can with a glowing lens on top
// The curtains are velvet: their colour from the .blend, a little deeper (BODY of it), with
// a sheen of it (lighter, see velvet()) that glows where the light grazes the pile, and a
// grain to the pile, a PILE px tile repeated PILE_REPEAT times across them (their UVs span
// the whole curtain).
const BODY = 0.75;
const SHEEN = { roughness: 0.5, lighten: 0.2, desaturate: 0.1 };
const PILE = 256;
const PILE_REPEAT = 10;
const PILE_DEPTH = 1.5; // the grain's normal map strength

export async function addMovie(level, world, listener) {
  const { root } = level;
  const screen = root.getObjectByName('CardMovie');
  const curtain = root.getObjectByName('Curtains');
  const template = root.getObjectByName('CardScreens');
  if (!screen?.isMesh || !template?.isMesh) return null;
  root.updateMatrixWorld(true);
  screen.visible = false; // the three screens hang in its place
  // Before the shade zones, which patch it like the rest (and before it's mirrored, below).
  if (curtain?.isMesh) curtain.material = velvet(curtain.material);
  const sentences = await loadSentences();
  const tickBuffer = await loadTick();
  RectAreaLightUniformsLib.init();

  // Axes as in screens.js: `front` out of the screen (its thin horizontal axis, towards the
  // entrance), `right` as seen by someone facing it. Widening keeps them, and the screen's
  // middle, where they are.
  const box0 = new THREE.Box3().setFromObject(screen);
  const size0 = box0.getSize(new THREE.Vector3());
  const center = box0.getCenter(new THREE.Vector3());
  const front = size0.x < size0.z ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  const entranceMesh = level.portals.find((p) => p.id.endsWith('Entrance'))?.mesh;
  const entrance = entranceMesh ? new THREE.Box3().setFromObject(entranceMesh).getCenter(new THREE.Vector3()) : center.clone().add(front);
  if (entrance.clone().sub(center).dot(front) < 0) front.negate();
  const up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up, front);
  const screenDepth = size0.dot(front);
  // How far in you are: 0 at the cinema's back wall, 1 at the screen (along the floor).
  const inward = front.clone().negate();
  const solid = [];
  root.traverse((o) => o.isMesh && o !== screen && o !== curtain && o !== template && solid.push(o));
  // (The ray keeps the vectors it's made with: copies.)
  const ray = new THREE.Raycaster();
  const hitAll = (from, dir, far = Infinity) => {
    ray.set(from, dir);
    ray.far = far;
    return ray.intersectObjects(solid, false);
  };
  const hit = (from, dir) => hitAll(from, dir)[0]?.point;
  const down = new THREE.Vector3(0, -1, 0);
  // The back wall: walk out from the screen in STEPs, keeping HIGH of the way from the floor
  // to the ceiling (both slope with the rake; that high, above the doorways into the
  // cinema), until a wall (not the floor or ceiling) is in the way. `path` keeps the height
  // at each step, for midAt() below. Or else the level's entrance. (Down the middle, which
  // widening leaves as it is.)
  const STEP = 0.5;
  const HIGH = 0.85;
  const path = [];
  let back = null;
  const walker = center.clone().addScaledVector(front, BACK_RAY);
  const normal = new THREE.Vector3();
  for (let i = 0; i < 2000 && !back; i++) {
    const floorY = hit(walker, down)?.y;
    const ceilY = hit(walker, up)?.y;
    if (floorY === undefined || ceilY === undefined) break;
    walker.y = THREE.MathUtils.lerp(floorY, ceilY, HIGH);
    path.push([walker.dot(inward), THREE.MathUtils.lerp(floorY, ceilY, 0.5), floorY]);
    const wall = hitAll(walker, front, STEP).find((h) => Math.abs(normal.copy(h.face.normal).transformDirection(h.object.matrixWorld).y) < 0.5);
    if (wall) back = wall.point;
    else walker.addScaledVector(front, STEP);
  }
  back ??= entrance;
  const start = back.dot(inward);
  const depth = center.dot(inward) - start;
  // Halfway up the room, `along` (as a dot with `inward`) of the way in.
  const midAt = (along) => {
    if (!path.length) return center.y;
    // `path` runs from the screen outwards: `along` falling.
    const i = path.findIndex(([a]) => a <= along);
    if (i <= 0) return path[i === 0 ? 0 : path.length - 1][1];
    const [a0, y0] = path[i - 1];
    const [a1, y1] = path[i];
    return THREE.MathUtils.lerp(y0, y1, (a0 - along) / (a0 - a1));
  };
  // The floor down the middle, `along` of the way in, and its slope (along `inward`). Where it
  // steps (up onto the stage), the higher of the samples either side: a point on the stage
  // or its face is never above the floor, so heightening leaves the stage as it is.
  const floorAt = (along) => {
    if (!path.length) return [box0.min.y, 0];
    const i = path.findIndex(([a]) => a <= along);
    if (i < 0) return [path[path.length - 1][2], 0];
    if (i === 0) return [path[0][2], 0];
    const [a0, , y0] = path[i - 1];
    const [a1, , y1] = path[i];
    return [Math.max(y0, y1), THREE.MathUtils.clamp((y0 - y1) / (a0 - a1), -0.5, 0.5)];
  };
  // The doorways in the back wall, for BACK_PAST_DOORS: on each side (right, then left) how
  // far out the outermost one reaches and how far out the side wall is, there (1.5 m up,
  // looking for gaps a little in front of the wall).
  const narrow = [1, -1].map((sign) => {
    if (BACK_PAST_DOORS === null || !path.length) return null;
    const dir = right.clone().multiplyScalar(sign);
    const from = center.clone().addScaledVector(inward, start + 0.5 - center.dot(inward));
    from.y = floorAt(start + 0.5)[0] + 1.5;
    const seen = (h) => {
      for (let o = h.object; o; o = o.parent) if (!o.visible) return false;
      return true;
    };
    const wallHit = hitAll(from, dir).find(seen);
    if (!wallHit) return null;
    const wall = wallHit.distance;
    let doors = -1;
    for (let l = 0; l < wall; l += 0.05) {
      const probe = from.clone().addScaledVector(dir, l);
      if (!hitAll(probe, front, 1.5).some(seen)) doors = l;
    }
    const edge = doors + BACK_PAST_DOORS;
    if (doors < 0 || edge >= wall) return null;
    return { doors, k: BACK_PAST_DOORS / (wall - doors) };
  });
  // The floor runs up to the stage's front, if there is one, else the screen's wall.
  const stage = root.getObjectByName('Stage');
  const stageBox = stage && new THREE.Box3().setFromObject(stage);
  const floorEnd = stage ? Math.min(stageBox.min.dot(inward), stageBox.max.dot(inward)) : center.dot(inward) - screenDepth / 2;

  // The lobby's screens, the template for the cinema's (in world space; the lobby isn't widened).
  const templatePoints = [];
  const tpos = template.geometry.getAttribute('position');
  for (let i = 0; i < tpos.count; i++) templatePoints.push(new THREE.Vector3().fromBufferAttribute(tpos, i).applyMatrix4(template.matrixWorld));
  const templateBox = new THREE.Box3().setFromPoints(templatePoints);
  const templateSize = templateBox.getSize(new THREE.Vector3());
  const templateFront = templateSize.x < templateSize.z ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  if (entrance.clone().sub(templateBox.getCenter(new THREE.Vector3())).dot(templateFront) < 0) templateFront.negate();
  const templateRight = new THREE.Vector3().crossVectors(up, templateFront);
  const templatePieces = panelPieces(template, templatePoints, templateRight).slice(0, INTERVALS.length);
  const templateWidth = Math.abs(templateSize.dot(templateRight));

  // Widening: the room as modelled (geometry and collider), to stretch afresh each time.
  const originals = [];
  const seen = new Set();
  root.traverse((o) => {
    if (!o.isMesh || o === curtain) return;
    if (seen.has(o.geometry)) o.geometry = o.geometry.clone(); // each stretched in its own place
    seen.add(o.geometry);
    originals.push({ mesh: o, position: o.geometry.attributes.position.array.slice(), normal: o.geometry.attributes.normal?.array.slice() });
  });
  const collider = level.colliderGeometry.attributes.position;
  const colliderOriginal = collider.array.slice();
  const curtainBase = curtain && { position: curtain.position.clone(), quaternion: curtain.quaternion.clone(), scale: curtain.scale.clone() };
  let widen = Number(localStorage.getItem(WIDEN_KEY)) || WIDEN;
  let tall = Number(localStorage.getItem(HEIGHT_KEY)) || HEIGHT;

  // Stretches everything sideways about the middle of the screen by `f`, and upwards from the
  // floor by `v` (see the top).
  const stretch = (f, v) => {
    const span = floorEnd - start;
    const t = (d) => THREE.MathUtils.clamp((d - start) / span, 0, 1);
    const ramp = (d) => (d > start && d < floorEnd ? 1 / span : 0); // t's slope along `inward`
    const scaleAt = (d) => 1 + (f - 1) * t(d);
    const liftAt = (d) => 1 + (v - 1) * t(d);
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const offset = new THREE.Vector3();
    // Across, at the back wall (and on in, fading out towards the stage): squeezed in past
    // the doorways, see BACK_PAST_DOORS. [where to, its rate] for `l` out from the middle.
    const squeeze = (l) => {
      const n = narrow[l < 0 ? 1 : 0];
      const a = Math.abs(l);
      if (!n || a <= n.doors) return [l, 1];
      return [Math.sign(l) * (n.doors + (a - n.doors) * n.k), n.k];
    };
    // Moves `p` (world space). Returns, before: its distance in, the stretch across and the
    // slope of the shift across along `inward` (for the normals), the vertical stretch
    // there, and the slope of the lift along `inward` per unit up.
    const move = (p) => {
      const d = p.dot(inward);
      const l = offset.copy(p).sub(center).dot(right);
      // (Only from the back wall's inner face on: not the lobby beyond it.)
      const [bl, bs] = d >= start - 0.05 ? squeeze(l) : [l, 1];
      const td = t(d);
      p.addScaledVector(right, THREE.MathUtils.lerp(bl, f * l, td) - l);
      const s = THREE.MathUtils.lerp(bs, f, td);
      const q = (f * l - bl) * ramp(d);
      const [floor, rake] = floorAt(d);
      const h = Math.max(0, p.y - floor);
      const sv = h > 0 ? liftAt(d) : 1;
      p.y += h * (sv - 1);
      // d(lift)/d(inward) = rake·(1 - sv) + h·sv'
      const g = h > 0 ? rake * (1 - sv) + h * (v - 1) * ramp(d) : 0;
      return [d, s, q, sv, g];
    };
    const toLocal = new THREE.Matrix4();
    const normalToWorld = new THREE.Matrix3();
    const normalToLocal = new THREE.Matrix3();
    for (const { mesh, position, normal } of originals) {
      const g = mesh.geometry;
      const pa = g.attributes.position;
      const na = g.attributes.normal;
      toLocal.copy(mesh.matrixWorld).invert();
      normalToWorld.getNormalMatrix(mesh.matrixWorld);
      normalToLocal.setFromMatrix4(mesh.matrixWorld).transpose();
      for (let i = 0; i < pa.count; i++) {
        p.fromArray(position, i * 3).applyMatrix4(mesh.matrixWorld);
        const [, s, q, sv, g] = move(p);
        p.applyMatrix4(toLocal).toArray(pa.array, i * 3);
        if (!normal) continue;
        // Normals by the inverse transpose of the stretch: in (right, up, inward), across
        // shrinks by the scale, and the flare (the scale's slope) tips them in or out.
        n.fromArray(normal, i * 3).applyMatrix3(normalToWorld).normalize();
        const nr = n.dot(right);
        const nu = n.dot(up);
        const ni = n.dot(inward);
        n.set(0, 0, 0)
          .addScaledVector(right, nr / s)
          .addScaledVector(up, nu / sv)
          .addScaledVector(inward, ni - (q * nr) / s - (g * nu) / sv);
        n.applyMatrix3(normalToLocal).normalize().toArray(na.array, i * 3);
      }
      pa.needsUpdate = true;
      if (na) na.needsUpdate = true;
      g.computeBoundingBox();
      g.computeBoundingSphere();
    }
    for (let i = 0; i < collider.count; i++) {
      p.fromArray(colliderOriginal, i * 3);
      move(p);
      p.toArray(collider.array, i * 3);
    }
    collider.needsUpdate = true;
    // The curtains (beyond the stage's front, so stretched evenly): their outer edge (their
    // origin) moves out, and they're as much longer (along their local z, see below).
    if (curtain) {
      const parent = curtain.parent;
      const edge = parent.localToWorld(curtainBase.position.clone());
      const s = scaleAt(edge.dot(inward));
      const sv = liftAt(edge.dot(inward));
      // They hang above the stage (no lift below its floor): their origin rises with the
      // room, and they're as much taller, along whichever local axis is upright.
      move(edge);
      curtain.position.copy(parent.worldToLocal(edge));
      curtain.quaternion.copy(curtainBase.quaternion);
      curtain.scale.copy(curtainBase.scale).setZ(curtainBase.scale.z * s);
      const turn = parent.matrixWorld.clone().multiply(new THREE.Matrix4().makeRotationFromQuaternion(curtainBase.quaternion));
      const upright = ['x', 'y'].reduce((a, b, i) => (Math.abs(new THREE.Vector3().setFromMatrixColumn(turn, i).normalize().y) > Math.abs(new THREE.Vector3().setFromMatrixColumn(turn, a === 'x' ? 0 : 1).normalize().y) ? b : a), 'x');
      curtain.scale[upright] *= sv;
      curtain.matrixAutoUpdate = true;
      curtain.updateMatrix();
    }
    root.updateMatrixWorld(true);
  };

  // The show so far, kept through a rebuild.
  let state = 'waiting'; // then 'dimming', 'opening' and 'playing'
  let cue = 0; // s into 'dimming' or 'opening'
  let house = 1; // the house lights (1 up, 0 down)
  let opened = 0; // the curtains (0 shut, 1 open)
  let zone = null; // the shade zone's index
  let built = null;

  // Everything measured off the (stretched) room: the screens, strips, uplights, curtains
  // and invisible wall.
  const build = () => {
    const box = new THREE.Box3().setFromObject(screen);
    const width = Math.abs(box.getSize(new THREE.Vector3()).dot(right));
    // The cinema: back wall to screen, side wall to side wall (straight out from the middle of
    // the screen, at its foot), floor to ceiling.
    const foot = center.clone().setY(box.min.y + 0.5).addScaledVector(front, BACK_RAY);
    const sides = [right, right.clone().negate()].map((d) => hit(foot, d) ?? foot.clone().addScaledVector(d, width / 2));
    const ceiling = hit(foot, up)?.y ?? box.max.y;
    // The seats' side walls, halfway from the back wall to the screen (the room can be wider
    // around the stage): the floor strips run along these.
    const seats = center.clone().addScaledVector(inward, start + depth / 2 - center.dot(inward));
    seats.y = midAt(seats.dot(inward));
    const seatSides = [right, right.clone().negate()].map((d) => hit(seats, d) ?? sides[d === right ? 0 : 1]);
    // (On past the screen to the wall behind it, which shows now the screens don't cover it.)
    // And the side walls right at the screen wall, low and up by the ceiling (the corners
    // there flare out past where they're measured above), and the curtains (both sides).
    const corners = [];
    for (const y of [box.min.y + 0.5, ceiling - 1]) {
      const at = center.clone().setY(y).addScaledVector(front, 0.3);
      for (const d of [right, right.clone().negate()]) { const p = hit(at, d); if (p) corners.push(p); }
    }
    // (And the ceiling right there too: it rises to the screen wall, steeply when heightened.)
    const top = hit(center.clone().setY(box.min.y + 0.5).addScaledVector(front, 0.3), up);
    if (top) corners.push(top.setY(top.y + CEILING_SLACK));
    const room = new THREE.Box3()
      .setFromPoints([...sides, ...seatSides, ...corners, back, center.clone().addScaledVector(front, -1)])
      .expandByPoint(center.clone().setY(ceiling + CEILING_SLACK));
    if (curtain) {
      const cb = new THREE.Box3().setFromObject(curtain);
      const mid = center.dot(right);
      for (const c of [cb.min, cb.max]) room.expandByPoint(c.clone().addScaledVector(right, 2 * (mid - c.dot(right)))).expandByPoint(c);
    }
    // A little past the walls sideways too (and a wall's own thickness).
    room.expandByVector(new THREE.Vector3(Math.abs(right.x), 0, Math.abs(right.z)).multiplyScalar(SIDE_SLACK));
    room.min.y = Math.min(room.min.y, box.min.y - 1); // down to the stage, below the screen's foot
    if (zone === null) zone = applyShadeZones(root, [room], DARK);
    else setShadeZone(zone, room);

    const group = new THREE.Group();
    group.name = 'Movie';
    root.parent.add(group);
    const glows = [];
    const lights = [];

    // The three screens: the lobby's, turned to face the room, scaled to span PANEL_FILL of
    // the screen's width and centred on it.
    const k = (width * PANEL_FILL) / templateWidth;
    const place = new THREE.Matrix4()
      .makeTranslation(box.getCenter(new THREE.Vector3()))
      .multiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(templateFront, front)))
      .multiply(new THREE.Matrix4().makeScale(k, k, k))
      .multiply(new THREE.Matrix4().makeTranslation(templateBox.getCenter(new THREE.Vector3()).negate()));
    const screens = new THREE.Mesh(template.geometry, template.material);
    screens.name = 'MovieScreens';
    screens.matrix.multiplyMatrices(place, template.matrixWorld);
    screens.matrixAutoUpdate = false;
    screens.userData.shared = true; // its geometry and material are the lobby's
    const halo = new THREE.Mesh(template.geometry, new THREE.MeshBasicMaterial({ color: HALO, ...inFront(1) }));
    halo.matrix.copy(screens.matrix).premultiply(new THREE.Matrix4().makeTranslation(front.clone().multiplyScalar(OFFSET / 2)));
    halo.matrixAutoUpdate = false;
    halo.layers.set(1); // the bloom's only
    halo.userData.sharedGeometry = true;
    group.add(screens, halo);
    glows.push(halo);
    const panels = templatePieces.map((pts, i) => {
      const placed = pts.map((p) => p.clone().applyMatrix4(place));
      const r = placed.map((p) => p.dot(right));
      const u = placed.map((p) => p.dot(up));
      const f = placed.map((p) => p.dot(front));
      const w = Math.max(...r) - Math.min(...r);
      const h = Math.max(...u) - Math.min(...u);
      const mid = new THREE.Vector3()
        .addScaledVector(right, (Math.max(...r) + Math.min(...r)) / 2)
        .addScaledVector(up, (Math.max(...u) + Math.min(...u)) / 2)
        .addScaledVector(front, Math.max(...f));
      const canvas = document.createElement('canvas');
      canvas.width = CANVAS_W;
      canvas.height = Math.round((CANVAS_W * h) / w);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      const text = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: 0x000000, map: texture, transparent: true, depthWrite: false, ...inFront(2) }),
      );
      text.matrix.makeBasis(right, up, front).setPosition(mid.clone().addScaledVector(front, OFFSET));
      text.matrixAutoUpdate = false;
      text.renderOrder = 1;
      group.add(text);
      const light = new THREE.RectAreaLight(GLOW_COLOR, 0, w, h);
      light.position.copy(mid).addScaledVector(front, OFFSET * 2);
      light.lookAt(light.position.clone().add(front)); // shines along its -z: out of the screen
      light.userData.intensity = 0;
      group.add(light);
      lights.push(light);
      let sound = null;
      if (tickBuffer && listener) {
        sound = new THREE.PositionalAudio(listener);
        sound.setRefDistance(TICK.ref);
        sound.setVolume(TICK.volume);
        sound.position.copy(mid);
        group.add(sound);
      }
      return { interval: INTERVALS[i], timer: 0, order: [], canvas, texture, text, light, sound };
    });

    // The floor strips: down the rake, from the back wall to the stage (or screen's wall), each with an
    // area light along it shining down and in across the floor.
    const stripMaterial = new THREE.MeshBasicMaterial({ color: STRIP.color });
    const stripLights = [];
    for (const side of seatSides) {
      const across = side.clone().sub(center).projectOnVector(right);
      const out = across.clone().normalize(); // towards this side's wall
      // SIDE_INSET in from this side's wall `along` the way in (the walls needn't be square to
      // the screen: they can close in towards the back), on the floor.
      const floorAt = (along) => {
        const middle = center.clone().addScaledVector(inward, along - center.dot(inward)).setY(midAt(along));
        const wall = hit(middle, out) ?? side.clone().addScaledVector(inward, along - side.dot(inward)).setY(middle.y);
        const p = wall.addScaledVector(out, -SIDE_INSET);
        return hit(p, down) ?? p.setY(box.min.y);
      };
      const a = floorAt(start + SIDE_INSET);
      const b = floorAt(floorEnd - SIDE_INSET);
      const along = b.clone().sub(a);
      const length = along.length();
      along.normalize();
      // From here on `out` is square to the strip (so to the wall it runs beside), not to the
      // screen: the light is turned to face the same way all along the wall, or its edge cuts
      // a slanting line across the wall where the walls close in.
      const square = new THREE.Vector3(along.z, 0, -along.x).normalize();
      out.copy(square.dot(out) < 0 ? square.negate() : square);
      const normal = new THREE.Vector3().crossVectors(along, out).normalize();
      if (normal.y < 0) normal.negate();
      const strip = new THREE.Mesh(new THREE.BoxGeometry(length, STRIP.height, STRIP.width), stripMaterial);
      strip.name = 'FloorStrip';
      strip.matrix.makeBasis(along, normal, new THREE.Vector3().crossVectors(along, normal)).setPosition(a.clone().lerp(b, 0.5).addScaledVector(normal, STRIP.height / 2));
      strip.matrixAutoUpdate = false;
      group.add(strip);
      glows.push(strip);

      const stripLight = new THREE.RectAreaLight(STRIP.color, STRIP_LIGHT.intensity, STRIP_LIGHT.height, length);
      stripLight.position.copy(a.clone().lerp(b, 0.5)).addScaledVector(normal, STRIP.height + STRIP_LIGHT.height / 2);
      // Faces (its -z) down, turned in towards the middle of the room by `tilt`.
      const angle = (STRIP_LIGHT.tilt * Math.PI) / 2;
      const facing = normal.clone().multiplyScalar(-Math.cos(angle)).addScaledVector(out, -Math.sin(angle));
      stripLight.up.copy(along); // its height (local y) along the strip
      stripLight.lookAt(stripLight.position.clone().add(facing));
      stripLight.userData.intensity = STRIP_LIGHT.intensity;
      group.add(stripLight);
      lights.push(stripLight);
      stripLights.push(stripLight);
    }

    // The uplights: a row of lamps on the floor in front of the curtains, each aimed up at them.
    const uplights = [];
    const lensMaterial = new THREE.MeshBasicMaterial({ color: UPLIGHT.color });
    if (curtain) {
      const cb = new THREE.Box3().setFromObject(curtain);
      const face = Math.max(cb.min.dot(front), cb.max.dot(front)); // the curtains' front, along `front`
      // Both curtains together, closed: this one's far edge from the middle of the screen, either side.
      const span = 2 * Math.max(...[cb.min, cb.max].map((c) => Math.abs(c.dot(right) - center.dot(right))));
      const canGeometry = new THREE.CylinderGeometry(LAMP.radius, LAMP.radius * 1.15, LAMP.height, 20);
      const lensGeometry = new THREE.CircleGeometry(LAMP.radius * 0.8, 20).rotateX(-Math.PI / 2);
      const canMaterial = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6 });
      for (let i = 0; i < UPLIGHT.count; i++) {
        const across = ((i + 0.5) / UPLIGHT.count - 0.5) * span;
        const onFace = center.clone().addScaledVector(front, face - center.dot(front)).addScaledVector(right, across);
        const p = onFace.clone().addScaledVector(front, UPLIGHT.out).setY(center.y);
        const floor = hit(p, down) ?? p.setY(cb.min.y);
        const can = new THREE.Mesh(canGeometry, canMaterial);
        can.position.copy(floor).setY(floor.y + LAMP.height / 2);
        const lens = new THREE.Mesh(lensGeometry, lensMaterial);
        lens.position.copy(floor).setY(floor.y + LAMP.height + 0.002);
        group.add(can, lens);
        glows.push(lens);

        // The light itself shines from `below` m under the curtains' foot, wherever the lamp
        // stands (no shadows, so the stage doesn't get in the way): the light starts low on the
        // curtains however high the stage is.
        const source = Math.min(floor.y + LAMP.height + 0.01, cb.min.y - UPLIGHT.below);
        const spot = new THREE.SpotLight(UPLIGHT.color, UPLIGHT.intensity, cb.max.y - source, UPLIGHT.angle, UPLIGHT.penumbra, UPLIGHT.decay);
        spot.position.copy(floor).setY(source);
        spot.target.position.copy(onFace).setY(THREE.MathUtils.lerp(source, cb.max.y, UPLIGHT.aim));
        spot.userData.intensity = UPLIGHT.intensity;
        group.add(spot, spot.target);
        lights.push(spot);
        uplights.push(spot);
      }
    }
    // The house lights at `level` (1 up, 0 down).
    const setHouse = (level) => {
      for (const l of uplights) l.userData.intensity = l.intensity = UPLIGHT.intensity * level;
      lensMaterial.color.setHex(UPLIGHT.color).multiplyScalar(level);
      const strips = THREE.MathUtils.lerp(STRIP_DIM, 1, level);
      for (const l of stripLights) l.userData.intensity = l.intensity = STRIP_LIGHT.intensity * strips;
      stripMaterial.color.setHex(STRIP.color).multiplyScalar(strips);
    };

    // The invisible wall: across the room WALL_AT of the way down, solid from there to past the
    // screen (so it's always pushed back out the near side).
    const axis = Math.abs(inward.x) > 0.5 ? 'x' : 'z';
    const sign = Math.sign(inward[axis]);
    const wallAt = (start + WALL_AT * depth) * sign;
    const beyond = center[axis] + sign;
    const wall = room.clone();
    wall.min[axis] = Math.min(wallAt, beyond);
    wall.max[axis] = Math.max(wallAt, beyond);
    wall.min.y -= 10;
    wall.max.y += 1;
    group.updateMatrixWorld(true);

    // The curtains: the one in the level and its mirror image across the middle of the screen,
    // each sized by its own local matrix (from `base`, with the opening scale put in).
    const curtains = [];
    let sizeCurtains = () => {};
    let closedScale = 0;
    let openScale = 0; // the curtains' scale along their local z (y in the .blend)
    let twin = null;
    if (curtain) {
      const parent = curtain.parent;
      const base = { position: curtain.position.clone(), quaternion: curtain.quaternion.clone(), scale: curtain.scale.clone() };
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(right, center);
      const n = plane.normal;
      const reflect = new THREE.Matrix4()
        .set(1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, 0, -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z, 0, -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z, 0, 0, 0, 0, 1)
        .multiply(new THREE.Matrix4().makeTranslation(n.clone().multiplyScalar(plane.constant)))
        .premultiply(new THREE.Matrix4().makeTranslation(n.clone().multiplyScalar(-plane.constant)));
      // World mirror, in the parent's space.
      const mirror = parent.matrixWorld.clone().invert().multiply(reflect).multiply(parent.matrixWorld);
      twin = curtain.clone();
      twin.name = 'CurtainsMirror';
      parent.add(twin);
      for (const [mesh, side] of [[curtain, null], [twin, mirror]]) {
        mesh.matrixAutoUpdate = false;
        curtains.push({ mesh, side });
      }
      sizeCurtains = (s) => {
        for (const { mesh, side } of curtains) {
          mesh.matrix.compose(base.position, base.quaternion, new THREE.Vector3(base.scale.x, base.scale.y, s));
          if (side) mesh.matrix.premultiply(side);
          mesh.matrixWorldNeedsUpdate = true;
        }
      };
      // Each runs from its outer edge (its origin) along its local -z, its length in step with
      // its scale there: closed, from there to OVERLAP past the middle.
      curtain.geometry.computeBoundingBox();
      const local = new THREE.Vector3().setFromMatrixColumn(parent.matrixWorld.clone().multiply(new THREE.Matrix4().makeRotationFromQuaternion(base.quaternion)), 2);
      const perScale = local.length() * -curtain.geometry.boundingBox.min.z;
      const edge = new THREE.Vector3().setFromMatrixPosition(curtain.matrixWorld);
      openScale = base.scale.z;
      closedScale = (Math.abs(edge.dot(right) - center.dot(right)) + OVERLAP) / perScale;
    }

    return {
      group,
      twin,
      panels,
      lights,
      glows,
      wall,
      setHouse,
      // `open` 0 shut, 1 open: the curtains and the screens' glow.
      setOpen: (open) => {
        sizeCurtains(THREE.MathUtils.lerp(closedScale, openScale, open));
        for (const p of panels) p.light.userData.intensity = p.light.intensity = GLOW * open;
      },
    };
  };

  const dispose = (b) => {
    b.group.removeFromParent();
    b.group.traverse((o) => {
      if (o.isPositionalAudio) o.gain.disconnect();
      if (o.userData.shared) return;
      if (!o.userData.sharedGeometry) o.geometry?.dispose();
      for (const m of [o.material ?? []].flat()) {
        m.map?.dispose();
        m.dispose();
      }
    });
    b.twin?.removeFromParent();
  };

  const show = (panel) => {
    if (!panel.order.length) panel.order = shuffle([...sentences]);
    draw(panel.canvas, panel.order.pop());
    panel.texture.needsUpdate = true;
  };
  const tick = (panel) => {
    if (!panel.sound || listener.context.state !== 'running') return;
    const source = listener.context.createBufferSource();
    source.buffer = tickBuffer;
    source.connect(panel.sound.getOutput());
    source.start();
  };

  const rebuild = () => {
    if (built) dispose(built);
    stretch(widen, tall);
    built = build();
    built.setHouse(house);
    built.setOpen(opened);
    if (state === 'playing') for (const p of built.panels) show(p);
  };
  rebuild();

  return {
    // For main.js, which hands these on (and takes them back before a rebuild, see widen()).
    get meshes() {
      return built.panels.map((p) => p.text);
    },
    get lights() {
      return built.lights;
    },
    // For the bloom (see bloom.js): the screens' halo, the text over it (so it stays readable
    // through the glow), the floor strips and the uplights' lenses.
    get glows() {
      return [...built.glows, ...built.panels.map((p) => p.text)];
    },
    get blockers() {
      return [built.wall];
    },
    world,
    // How much wider the screen end is; widen(f) sets it (within WIDEN_RANGE) and rebuilds
    // the cinema round it. The level's collider geometry is stretched too: rebuild the BVH.
    get widening() {
      return widen;
    },
    widen(f) {
      widen = Math.round(THREE.MathUtils.clamp(f, WIDEN_RANGE.min, WIDEN_RANGE.max) * 100) / 100;
      localStorage.setItem(WIDEN_KEY, String(widen));
      rebuild();
      return widen;
    },
    // How much taller the screen end is; heighten(f) sets it (within HEIGHT_RANGE) and
    // rebuilds, as widen().
    get height() {
      return tall;
    },
    heighten(f) {
      tall = Math.round(THREE.MathUtils.clamp(f, HEIGHT_RANGE.min, HEIGHT_RANGE.max) * 100) / 100;
      localStorage.setItem(HEIGHT_KEY, String(tall));
      rebuild();
      return tall;
    },
    // `here`: the player is in this world; `player` for how far in they are.
    update(dt, here, player) {
      if (!here) return;
      if (state === 'waiting' && (player.position.dot(inward) - start) / depth >= TRIGGER) state = 'dimming';
      if (state === 'dimming') {
        cue = Math.min(cue + dt, DIM_TIME);
        built.setHouse((house = 1 - THREE.MathUtils.smoothstep(cue, 0, DIM_TIME)));
        if (cue === DIM_TIME) [state, cue] = ['opening', 0];
        return;
      }
      if (state === 'opening') {
        cue = Math.min(cue + dt, OPEN_TIME);
        built.setOpen((opened = THREE.MathUtils.smoothstep(cue, 0, OPEN_TIME)));
        if (cue === OPEN_TIME) {
          state = 'playing';
          for (const p of built.panels) show(p);
        }
        return;
      }
      if (state !== 'playing') return;
      for (const p of built.panels) {
        p.timer += dt;
        if (p.timer < p.interval) continue;
        p.timer %= p.interval;
        show(p);
        tick(p);
      }
    },
  };
}

// The text and the halo lie a hair in front of the screen, but from the seats (40–90 m off)
// the depth buffer can't tell a centimetre apart, so they flickered in and out as you moved:
// pulled towards the camera in the depth test instead, `step` notches each.
function inFront(step) {
  return { polygonOffset: true, polygonOffsetFactor: -step, polygonOffsetUnits: -4 * step };
}

function velvet(from) {
  const color = from.color.clone();
  return new THREE.MeshPhysicalMaterial({
    name: 'Velvet',
    color: color.clone().multiplyScalar(BODY),
    roughness: 1,
    metalness: 0,
    sheen: 1,
    sheenColor: color.clone().offsetHSL(0, -SHEEN.desaturate, SHEEN.lighten),
    sheenRoughness: SHEEN.roughness,
    normalMap: pileNormals(),
    normalScale: new THREE.Vector2(PILE_DEPTH, PILE_DEPTH),
    side: from.side,
  });
}

// A tiling normal map of velvet's pile: per-fibre grain, softened a little, over a gentle
// mottling where the pile lies one way or another.
function pileNormals() {
  const n = PILE;
  const wrap = (i) => (i + n) % n;
  const h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = Math.random();
  // Soften the grain (a 3×3 box blur, wrapped so it still tiles).
  const soft = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += h[wrap(y + dy) * n + wrap(x + dx)];
      soft[y * n + x] = sum / 9;
    }
  // The mottling: smooth value noise over a CELLS × CELLS lattice, which tiles with the grain.
  const CELLS = 4;
  const lattice = Array.from({ length: CELLS * CELLS }, Math.random);
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const gx = (x / n) * CELLS;
      const gy = (y / n) * CELLS;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const at = (i, j) => lattice[((y0 + j) % CELLS) * CELLS + ((x0 + i) % CELLS)];
      const tx = smooth(gx - x0);
      const ty = smooth(gy - y0);
      const v = THREE.MathUtils.lerp(THREE.MathUtils.lerp(at(0, 0), at(1, 0), tx), THREE.MathUtils.lerp(at(0, 1), at(1, 1), tx), ty);
      soft[y * n + x] += v * 4; // gentle: spread over many pixels, so its slopes stay small
    }
  const data = new Uint8Array(n * n * 4);
  const v = new THREE.Vector3();
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = soft[y * n + wrap(x + 1)] - soft[y * n + wrap(x - 1)];
      const dy = soft[wrap(y + 1) * n + x] - soft[wrap(y - 1) * n + x];
      v.set(-dx, -dy, 1).normalize();
      const i = (y * n + x) * 4;
      data[i] = (v.x * 0.5 + 0.5) * 255;
      data[i + 1] = (v.y * 0.5 + 0.5) * 255;
      data[i + 2] = (v.z * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(PILE_REPEAT, PILE_REPEAT);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
