import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { loadSentences } from './cards.js';
import { draw, panelPieces, loadTick, INTERVALS } from './screens.js';
import { applyShadeZones, setShadeZone } from './shade.js';

// The cinema (room 5555 left). Where the "CardMovie" screen was (it's hidden now) hang three
// screens like the lobby's (a copy of its "CardScreens" panels, scaled to the screen's width),
// and their text behaves like the lobby's for now: each panel works through its own shuffle
// of the sentences, a new one every INTERVALS seconds, with a tick (see screens.js). The
// "Curtains" in front of them (made here as two pleated drapes down to the floor, see pleats(); the .blend's one side only
// says where they hang) start
// shut, lit from the front by a CURTAIN_LIGHT. As you cross the
// cinema threshold, you're walked to a seat
// SEAT_AT of the way down the middle, turning to face the screen, while the house lights
// (the curtain lights and the floor strips) dim over DIM_TIME. Seated, the view is held on the
// screen, and SETTLE s later the curtains part over OPEN_TIME, then the screens start. Try
// to move (WASD or the joystick) and it all runs backwards: the curtains close and the lights
// come up as you're walked back out the way you came (your footsteps, kept in a TRAIL since
// you came through the entrance), through the doorway into the foyer (the lightbulb's room),
// where you're let go, RELEASE_PAST m behind the back wall. The
// show only runs while you're in the room. An invisible wall WALL_AT of the way down keeps
// you back from the screen.
// The cinema is dark (a shade zone, see shade.js, from its back wall to the screen): what
// lights it is the screens' glow, once the curtains part, the curtain lights, and a strip of light
// along the floor down each side, SIDE_INSET m in from the side walls.


// Of the way from the cinema's back wall to the screen:
const TRIGGER = 0; // just as you cross the inner face of the doorway
const WALL_AT = 0.5; // the invisible wall
const SEAT_AT = 0.42; // where you're walked to (down the middle)
const SETTLE = 2; // s seated before the curtains part
const CARDS_AFTER = 1; // s the curtains stay open on the blank screens before the text starts
const TURN = 2.5; // how quickly the view swings round as you're walked (1/s)
const TRAIL = 0.5; // m between the footsteps kept for the walk out; within LOOP m of an earlier one, the loop since is cut
const LOOP = 1;
const RELEASE_PAST = 8.5; // m: through the back wall's doorways (it's 7 m thick) and 1.5 m into the foyer
const STALL = 2; // s without getting closer before a walk gives up on where it's heading
const DIM_TIME = 3; // s
const OPEN_TIME = 6; // s
const STRIP_DIM = 0.15; // of the floor strips' light left once the house lights are down (the curtain lights go right out)
const BACK_RAY = 3; // m out from the screen the search for the back wall starts (past the curtain rail)
// Closed, each curtain reaches this far past the middle of the screen (m), so the two overlap
// and no sliver shows between their folds. Open, they're as they are in the .blend.
const OVERLAP = 0.4;
const CANVAS_W = 1024;
const PANEL_FILL = 1; // the three screens together span this much of the old screen's width
const MIN_GAP = 0.3; // m between the screens (and from them to the open curtains) at the least
// m the shade zone reaches back past the back wall's inner face: through the doorways in it
// (the wall's that thick), to the foyer's own zone, so the doorways aren't lit by the sky.
const BACK_SLACK = 7;
const SIDE_SLACK = 0.5; // m the shade zone reaches past the side walls
const CEILING_SLACK = 1; // m the shade zone reaches above the ceiling (measured out from the screen; it rises a little to the wall)
const OFFSET = 0.01; // m the text floats off the screens
const GLOW = 3; // each screen's area light at full (it fades in with the curtains)
const GLOW_COLOR = 0xdfe8ff;
// The screens glowing through the shut curtains as they come up: a soft card of light on the
// cloth in front of each (up to `max` screens), `strength` of their glow, its edges `soft` m
// wide, fading over `depth` m out from the screen.
const THROUGH = { max: 4, strength: 0.6, soft: 0.35, depth: 0.8, idle: 0.35 }; // idle: of GLOW, while they're shut
const TICK = { volume: 0.12, ref: 30 }; // the ticks, heard from the screens (m: they're far off)
// The curtains' sounds as they part, both cut to OPEN_TIME (from the user's recordings): the
// motor (its start and wind-down, the clicks cut, crossfaded in the middle), heard from the
// middle of the rail, and the cloth drawing (slowed, so lower), heard from each curtain's
// leading edge as it moves, the right one `offset` s further into the clip so the pair
// don't comb. Both also feed the reverb (see reverb.js). The motor is well under the cloth.
// Full `volume` within `ref` m, falling off beyond.
const CURTAIN_SOUND = {
  motor: { file: 'curtain-motor.m4a', volume: 0.03, ref: 5 },
  draw: { file: 'curtain-draw.m4a', volume: 0.15, ref: 5, offset: 0.15 },
};
// The screens' bloom (see bloom.js) comes off a copy of them in this colour, seen only by the
// bloom: they're so big and bright their bloom would fog the whole room.
const HALO = 0x5a6070; // (just over the bloom's threshold: any dimmer and it doesn't bloom at all)
export const BLOOM = 0.12; // the bloom's strength in here (see bloom.js), softer than elsewhere
const DARK = 0.01; // of the sky and bounce light that reaches into the cinema
const SIDE_INSET = 0.5; // m
const STRIP = { width: 0.06, height: 0.03, color: 0xffa24a }; // m; the glowing strip itself
const STRIP_LIGHT = { height: 0.25, intensity: 6, tilt: 0.35 }; // its area light (m tall, tilt of its face from straight down, in turns of 90°)
// The light on the closed curtains, from the front like the Red Room's: one area light (a
// single light, where a row of spots cost every pixel a dozen), as wide as the pair of them,
// `tall` m, hidden up by the ceiling (`below` m under it), `out` m in front of them, facing
// `aim` of the way up what shows of them (above any stage). Only the top of them takes direct
// light: it fades out over `soft` of their height round `cut` of the way up, leaving the bottom
// dark.
const CURTAIN_LIGHT = { fill: 0.3, out: 2.5, below: 0.05, tall: 0.4, aim: 0.6, cut: 1 / 3, soft: 0.12, intensity: 8, color: 0xffd8b0 };
// The curtains are velvet: their colour from the .blend, a little deeper (BODY of it), with
// a sheen of it (lighter, see velvet()) that glows where the light grazes the pile, and a
// grain to the pile, a PILE px tile repeated PILE_REPEAT times up them (their UVs span
// the curtain's height, and as much across per metre, see pleats()).
const BODY = 0.75;
const SHEEN = { roughness: 0.5, lighten: 0.2, desaturate: 0.1 };
const PILE = 256;
const PILE_REPEAT = 32; // per curtain height: a tile about 17 cm
const PILE_DEPTH = 1.5; // the grain's normal map strength

// `reverb`: the Reverb (reverb.js) the curtains' sounds feed.
export async function addMovie(level, world, listener, reverb) {
  const { root } = level;
  const screen = root.getObjectByName('CardMovie');
  const curtain = root.getObjectByName('Curtains');
  const template = root.getObjectByName('CardScreens');
  if (!screen?.isMesh || !template?.isMesh) return null;
  root.updateMatrixWorld(true);
  screen.visible = false; // the three screens hang in its place
  // Before the shade zones, which patch it like the rest (and before the drapes share it, below).
  if (curtain?.isMesh) curtain.material = velvet(curtain.material, THREE.DoubleSide);
  const sentences = await loadSentences();
  const tickBuffer = await loadTick();
  const loader = new THREE.AudioLoader();
  const [motorBuffer, drawBuffer] = listener
    ? await Promise.all([CURTAIN_SOUND.motor, CURTAIN_SOUND.draw].map((c) => loader.loadAsync(`/audio/${c.file}`).catch(() => null)))
    : [];
  RectAreaLightUniformsLib.init();

  // Axes as in screens.js: `front` out of the screen (its thin horizontal axis, towards the
  // entrance), `right` as seen by someone facing it.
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
  // The floor straight under the curtains (they hang right down to it).
  const floorUnder = (cb) => hit(cb.getCenter(new THREE.Vector3()), down)?.y ?? cb.min.y;
  // The back wall: walk out from the screen in STEPs, keeping HIGH of the way from the floor
  // to the ceiling (both slope with the rake; that high, above the doorways into the
  // cinema), until a wall (not the floor or ceiling) is in the way. `path` keeps the height
  // at each step, for midAt() below. Or else the level's entrance. (Down the middle.)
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
  // The floor runs up to the stage's front, if there is one, else the screen's wall.
  const stage = root.getObjectByName('Stage');
  const stageBox = stage && new THREE.Box3().setFromObject(stage);
  const floorEnd = stage ? Math.min(stageBox.min.dot(inward), stageBox.max.dot(inward)) : center.dot(inward) - screenDepth / 2;

  // The lobby's screens, the template for the cinema's (in world space).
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

  // Where you're walked: the seat.
  const seat = center.clone().addScaledVector(inward, start + SEAT_AT * depth - center.dot(inward));
  // Your footsteps since you came in (see TRAIL), and the ones left to retrace on the walk out.
  const trail = [];
  let route = [];

  // The show so far.
  let walk = 'free'; // then 'in', 'seated', 'out' (retracing your steps), and 'free' again
  let lastAlong = -Infinity; // how far in you were last frame (to catch crossing TRIGGER)
  let armed = false; // movement let go of since you were taken in hand (so pressing again means leave)
  let seatedFor = 0;
  let best = Infinity; // the closest a walk has come to where it's heading
  let stalled = 0;
  let dimDir = 0; // the house lights going down (1), up (-1)
  let openDir = 0; // the curtains opening (1), closing (-1)
  let dimCue = 0; // s down (0 to DIM_TIME)
  let openCue = 0; // s open (0 to OPEN_TIME)
  let playing = false; // the screens' text running (CARDS_AFTER s after the curtains are all the way open)
  let openFor = 0; // s the curtains have been all the way open
  let house = 1; // the house lights (1 up, 0 down)
  let opened = 0; // the curtains (0 shut, 1 open)
  let zone = null; // the shade zone's index
  let built = null;

  // Everything measured off the room: the screens, strips, curtain lights, curtains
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
      .setFromPoints([...sides, ...seatSides, ...corners, back.clone().addScaledVector(front, BACK_SLACK), center.clone().addScaledVector(front, -1)])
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
    // Then spaced evenly: the same gap between them as from the outer ones to the open
    // curtains, which open as far as the .blend's curtain (so the gap is what's left over).
    // Each screen slides sideways by shifts[i].
    const mid = box.getCenter(new THREE.Vector3()).dot(right);
    const spans = templatePieces.map((pts) => {
      const r = pts.map((p) => p.clone().applyMatrix4(place).dot(right));
      return [Math.min(...r), Math.max(...r)];
    });
    const cards = spans.reduce((sum, [a, b]) => sum + b - a, 0);
    let gap = (spans.at(-1)[1] - spans[0][0] - cards) / Math.max(1, spans.length - 1); // as the lobby's
    if (curtain) {
      const cb = new THREE.Box3().setFromObject(curtain);
      const ends = [cb.min.dot(right), cb.max.dot(right)];
      const outer = Math.max(...ends.map((e) => Math.abs(e - mid)));
      const clear = 2 * (outer - Math.abs(ends[1] - ends[0])); // between the open curtains
      gap = Math.max(MIN_GAP, (clear - cards) / (spans.length + 1));
    }
    const ordered = spans.map((s, i) => i).sort((a, b) => spans[a][0] - spans[b][0]);
    const shifts = [];
    let at = mid - (cards + gap * (spans.length - 1)) / 2;
    for (const i of ordered) {
      shifts[i] = at - spans[i][0];
      at += spans[i][1] - spans[i][0] + gap;
    }
    const screensWidth = cards + gap * (spans.length + 1); // with a gap each side, to the curtains
    // The lobby's geometry, each screen of it slid over (in its own frame).
    const geometry = template.geometry.clone();
    const toLocal = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().multiplyMatrices(place, template.matrixWorld)).invert();
    const pieceOf = new Map();
    templatePieces.forEach((pts, i) => pts.forEach((p) => pieceOf.set(p, i)));
    const gpos = geometry.getAttribute('position');
    const deltas = shifts.map((d) => right.clone().multiplyScalar(d).applyMatrix3(toLocal));
    templatePoints.forEach((p, v) => {
      const i = pieceOf.get(p);
      if (i === undefined) return;
      gpos.setXYZ(v, gpos.getX(v) + deltas[i].x, gpos.getY(v) + deltas[i].y, gpos.getZ(v) + deltas[i].z);
    });
    gpos.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const screens = new THREE.Mesh(geometry, template.material);
    screens.name = 'MovieScreens';
    screens.matrix.multiplyMatrices(place, template.matrixWorld);
    screens.matrixAutoUpdate = false;
    screens.material = template.material;
    screens.userData.sharedMaterial = true; // its material is the lobby's
    const halo = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: HALO, ...inFront(1) }));
    halo.matrix.copy(screens.matrix).premultiply(new THREE.Matrix4().makeTranslation(front.clone().multiplyScalar(OFFSET / 2)));
    halo.matrixAutoUpdate = false;
    halo.layers.set(1); // the bloom's only
    halo.userData.sharedGeometry = true;
    group.add(screens, halo);
    glows.push(halo);
    const panels = templatePieces.map((pts, i) => {
      const placed = pts.map((p) => p.clone().applyMatrix4(place).addScaledVector(right, shifts[i]));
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
    // Off for now (the loop that builds them is commented out, not gone): with none built,
    // stripLights stays empty and setHouse only dims the unused stripMaterial.
    // for (const side of seatSides) {
    //   const across = side.clone().sub(center).projectOnVector(right);
    //   const out = across.clone().normalize(); // towards this side's wall
    //   // SIDE_INSET in from this side's wall `along` the way in (the walls needn't be square to
    //   // the screen: they can close in towards the back), on the floor.
    //   const floorAt = (along) => {
    //     const middle = center.clone().addScaledVector(inward, along - center.dot(inward)).setY(midAt(along));
    //     const wall = hit(middle, out) ?? side.clone().addScaledVector(inward, along - side.dot(inward)).setY(middle.y);
    //     const p = wall.addScaledVector(out, -SIDE_INSET);
    //     return hit(p, down) ?? p.setY(box.min.y);
    //   };
    //   const a = floorAt(start + SIDE_INSET);
    //   const b = floorAt(floorEnd - SIDE_INSET);
    //   const along = b.clone().sub(a);
    //   const length = along.length();
    //   along.normalize();
    //   // From here on `out` is square to the strip (so to the wall it runs beside), not to the
    //   // screen: the light is turned to face the same way all along the wall, or its edge cuts
    //   // a slanting line across the wall where the walls close in.
    //   const square = new THREE.Vector3(along.z, 0, -along.x).normalize();
    //   out.copy(square.dot(out) < 0 ? square.negate() : square);
    //   const normal = new THREE.Vector3().crossVectors(along, out).normalize();
    //   if (normal.y < 0) normal.negate();
    //   const strip = new THREE.Mesh(new THREE.BoxGeometry(length, STRIP.height, STRIP.width), stripMaterial);
    //   strip.name = 'FloorStrip';
    //   strip.matrix.makeBasis(along, normal, new THREE.Vector3().crossVectors(along, normal)).setPosition(a.clone().lerp(b, 0.5).addScaledVector(normal, STRIP.height / 2));
    //   strip.matrixAutoUpdate = false;
    //   group.add(strip);
    //   glows.push(strip);

    //   const stripLight = new THREE.RectAreaLight(STRIP.color, STRIP_LIGHT.intensity, STRIP_LIGHT.height, length);
    //   stripLight.position.copy(a.clone().lerp(b, 0.5)).addScaledVector(normal, STRIP.height + STRIP_LIGHT.height / 2);
    //   // Faces (its -z) down, turned in towards the middle of the room by `tilt`.
    //   const angle = (STRIP_LIGHT.tilt * Math.PI) / 2;
    //   const facing = normal.clone().multiplyScalar(-Math.cos(angle)).addScaledVector(out, -Math.sin(angle));
    //   stripLight.up.copy(along); // its height (local y) along the strip
    //   stripLight.lookAt(stripLight.position.clone().add(facing));
    //   stripLight.userData.intensity = STRIP_LIGHT.intensity;
    //   group.add(stripLight);
    //   lights.push(stripLight);
    //   stripLights.push(stripLight);
    // }

    // The curtain light: one long area light up by the ceiling in front of the curtains, as wide
    // as both of them closed, facing down at them (see CURTAIN_LIGHT).
    const spots = [];
    if (curtain) {
      const cb = new THREE.Box3().setFromObject(curtain);
      const face = Math.max(cb.min.dot(front), cb.max.dot(front)); // the curtains' front, along `front`
      // Both curtains together, closed: this one's far edge from the middle of the screen, either side.
      const span = 2 * Math.max(...[cb.min, cb.max].map((c) => Math.abs(c.dot(right) - center.dot(right))));
      const foot = Math.max(floorUnder(cb), stageBox?.max.y ?? -Infinity); // what shows of them, above any stage
      const L = CURTAIN_LIGHT;
      const onFace = center.clone().addScaledVector(front, face - center.dot(front));
      const p = onFace.clone().addScaledVector(front, L.out).setY(THREE.MathUtils.lerp(foot, cb.max.y, 0.5));
      p.setY((hit(p, up)?.y ?? cb.max.y) - L.below - L.tall / 2);
      const light = new THREE.RectAreaLight(L.color, L.intensity, span, L.tall);
      light.position.copy(p);
      light.up.copy(up);
      light.lookAt(onFace.clone().setY(THREE.MathUtils.lerp(foot, cb.max.y, L.aim)));
      // Only the top of them catches it: below `cut` of the way up they fade to dark (velvet()).
      const lit = curtain.material.userData.lit;
      if (lit) lit.value.set(THREE.MathUtils.lerp(foot, cb.max.y, L.cut), L.soft * (cb.max.y - foot));
      light.userData.intensity = L.intensity;
      group.add(light);
      lights.push(light);
      spots.push(light);
    }
    // The house lights at `level` (1 up, 0 down).
    const setHouse = (level) => {
      for (const l of spots) l.userData.intensity = l.intensity = CURTAIN_LIGHT.intensity * level;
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

    // The curtains, made here (the .blend's, hidden, only says where they hang): two pleated
    // drapes, one each side of the middle of the screen, each hung from its outer edge. Closed,
    // each reaches OVERLAP past the middle (the right one a little in front of the left);
    // open, they gather back to the .blend curtain's width, the same cloth in deeper folds.
    let drape = () => {};
    // Where the curtains' sounds come from: the middle of the rail, and each one's leading edge.
    const rail = new THREE.Object3D();
    const edges = [new THREE.Object3D(), new THREE.Object3D()];
    group.add(rail, ...edges);
    if (curtain) {
      const cb = new THREE.Box3().setFromObject(curtain);
      const mid = center.dot(right);
      const ends = [cb.min.dot(right), cb.max.dot(right)];
      const outer = Math.max(...ends.map((e) => Math.abs(e - mid)));
      // Open, a gap clear of the outer screens (see the screens above).
      const openWidth = outer - screensWidth / 2;
      const closedWidth = outer + OVERLAP;
      const plane = (cb.min.dot(front) + cb.max.dot(front)) / 2;
      const hem = floorUnder(cb) + DRAPE.clear;
      const drapes = [-1, 1].map((side, k) =>
        pleats({
          material: curtain.material,
          origin: center.clone().addScaledVector(right, side * outer).addScaledVector(front, plane - center.dot(front) + (k ? 1 : -1) * DRAPE.stagger),
          along: right.clone().multiplyScalar(-side), // from the outer edge towards the middle
          out: front,
          bottom: hem,
          height: cb.max.y - hem,
          closedWidth,
          seed: k + 1,
        }),
      );
      for (const d of drapes) group.add(d.mesh);
      rail.position.copy(center).addScaledVector(front, plane - center.dot(front)).setY(cb.max.y);
      curtain.visible = false;
      const t = curtain.material.userData.through;
      if (t) {
        t.right.value.copy(right);
        t.up.value.copy(up);
        t.front.value.copy(front);
        const screens = panels.slice(0, THROUGH.max).map((p) => p.light);
        screens.forEach((l, i) => {
          l.getWorldPosition(t.centre.value[i]);
          t.half.value[i].set(l.width / 2, l.height / 2);
        });
        drapes[0].mesh.onBeforeRender = () =>
          screens.forEach((l, i) => t.glow.value[i].copy(l.color).multiplyScalar((l.visible ? Math.max(l.intensity, GLOW * THROUGH.idle) : 0) * THROUGH.strength));
      }
      drape = (open) => {
        const w = THREE.MathUtils.lerp(closedWidth, openWidth, open);
        for (const d of drapes) d.set(w);
        // Each edge: in from its curtain's outer edge, half way up.
        [-1, 1].forEach((side, k) =>
          edges[k].position
            .copy(center)
            .addScaledVector(right, side * (outer - w))
            .addScaledVector(front, plane - center.dot(front))
            .setY((hem + cb.max.y) / 2),
        );
      };
    }

    return {
      group,
      rail,
      edges,
      panels,
      lights,
      glows,
      wall,
      setHouse,
      // `open` 0 shut, 1 open: the curtains and the screens' glow.
      setOpen: (open) => {
        drape(open);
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
      if (o.userData.sharedMaterial) return;
      for (const m of [o.material ?? []].flat()) {
        m.map?.dispose();
        m.dispose();
      }
    });
  };

  const show = (panel) => {
    if (!panel.order.length) panel.order = shuffle([...sentences]);
    draw(panel.canvas, panel.order.pop());
    panel.texture.needsUpdate = true;
  };
  const blank = (panel) => {
    panel.canvas.getContext('2d').clearRect(0, 0, panel.canvas.width, panel.canvas.height);
    panel.texture.needsUpdate = true;
    panel.timer = 0;
  };
  const tick = (panel) => {
    if (!panel.sound || listener.context.state !== 'running') return;
    const source = listener.context.createBufferSource();
    source.buffer = tickBuffer;
    source.connect(panel.sound.getOutput());
    source.start();
  };

  // The curtains' sounds, from where they are in the room, one play through as they open (or
  // close). Any still going are stopped first.
  const sounds = new Set();
  const curtainSounds = (gain = 1) => {
    for (const sound of sounds) sound.stop();
    if (!listener || listener.context.state !== 'running') return;
    const play = (buffer, at, { volume, ref }, offset = 0) => {
      if (!buffer) return;
      const sound = new THREE.PositionalAudio(listener).setBuffer(buffer).setRefDistance(ref);
      // Set the level before playback and feed reverb after the gain, downstream of the panner.
      sound.gain.gain.value = volume * gain;
      sound.offset = offset;
      if (reverb) sound.gain.connect(reverb.input);
      sound.onEnded = () => {
        sounds.delete(sound);
        sound.isPlaying = false;
        sound.removeFromParent();
        sound.disconnect();
      };
      at.add(sound);
      sounds.add(sound);
      sound.play();
    };
    play(motorBuffer, built.rail, CURTAIN_SOUND.motor);
    built.edges.forEach((e, k) => play(drawBuffer, e, CURTAIN_SOUND.draw, k * CURTAIN_SOUND.draw.offset));
  };

  const rebuild = () => {
    if (built) dispose(built);
    built = build();
    built.setHouse(house);
    built.setOpen(opened);
    if (playing) for (const p of built.panels) show(p);
  };
  rebuild();

  // Walking you somewhere (on the floor): towards `target`, slowing over the last metre.
  // True once there, or once it's stopped getting any closer for STALL s (something's in the way).
  const steer = new THREE.Vector3();
  const goTo = (player, target, dt, near = 0.1) => {
    steer.copy(target).sub(player.position).setY(0);
    const dist = steer.length();
    if (dist < best - 0.05) [best, stalled] = [dist, 0];
    else stalled += dt;
    if (dist < near || stalled > STALL) return true;
    player.steer = steer.multiplyScalar(Math.min(1, dist) / dist);
    return false;
  };
  const heading = (next) => {
    walk = next;
    [best, stalled] = [Infinity, 0];
  };
  // Turning the view, easing round, to look along `dir` (and up or down by `pitch`).
  const look = (player, dir, pitch, dt) => {
    const yaw = Math.atan2(-dir.x, -dir.z);
    const k = 1 - Math.exp(-TURN * dt);
    player.yaw += (THREE.MathUtils.euclideanModulo(yaw - player.yaw + Math.PI, 2 * Math.PI) - Math.PI) * k;
    player.pitch += (pitch - player.pitch) * k;
  };
  const eye = new THREE.Vector3();
  const toScreen = new THREE.Vector3();
  const lookAtScreen = (player, dt) => {
    toScreen.copy(center).sub(player.getEye(eye));
    look(player, toScreen, Math.atan2(toScreen.y, Math.hypot(toScreen.x, toScreen.z)), dt);
  };
  const take = (player) => {
    heading('in');
    armed = false;
    player.enabled = false;
    player.held = true; // (the joystick stays up, to leave by)
    dimDir = 1;
  };
  const leave = () => {
    heading('out');
    route = [...trail];
    dimDir = -1;
    if (opened > 0) curtainSounds(); // (stopping any still going as they opened)
    else for (const sound of sounds) sound.stop();
    openDir = -1;
  };
  const release = (player) => {
    walk = 'free';
    trail.length = 0;
    player.steer = null;
    player.held = false;
    player.enabled = true;
  };
  // Back as it was, for next time (once you've gone).
  const reset = () => {
    for (const sound of sounds) sound.stop();
    if (playing) for (const p of built.panels) blank(p);
    [dimDir, openDir, dimCue, openCue, playing, openFor] = [0, 0, 0, 0, false, 0];
    built.setHouse((house = 1));
    built.setOpen((opened = 0));
  };

  return {
    // For main.js, which hands these on.
    get meshes() {
      return built.panels.map((p) => p.text);
    },
    get lights() {
      return built.lights;
    },
    // For the bloom (see bloom.js): the screens' halo, the text over it (so it stays readable
    // through the glow), and the floor strips.
    get glows() {
      return [...built.glows, ...built.panels.map((p) => p.text)];
    },
    get blockers() {
      return [built.wall];
    },
    world,
    // Is a cutscene walking you (for main.js)?
    get walking() {
      return walk;
    },
    // `here`: the player is in this world; `player` for how far in they are.
    update(dt, here, player) {
      if (!here) {
        // Gone (some other way than walked out).
        if (walk !== 'free') release(player);
        trail.length = 0;
        if (dimDir || openDir || house < 1) reset();
        return;
      }
      const along = (player.position.dot(inward) - start) / depth;
      if (walk === 'free' && player.enabled && lastAlong < TRIGGER && along >= TRIGGER) take(player);
      lastAlong = along;
      if (walk === 'free') {
        const p = player.position;
        const loop = trail.findIndex((q) => Math.hypot(q.x - p.x, q.z - p.z) < LOOP);
        if (loop >= 0 && loop < trail.length - 2) trail.length = loop + 1;
        const last = trail[trail.length - 1];
        if (!last || Math.hypot(last.x - p.x, last.z - p.z) >= TRAIL) trail.push(p.clone());
      }

      if (walk !== 'free') {
        if (!player.wantsToMove()) armed = true;
        else if (armed && (walk === 'in' || walk === 'seated')) leave();
      }
      if (walk === 'in') {
        lookAtScreen(player, dt);
        if (goTo(player, seat, dt)) {
          heading('seated');
          player.steer = null;
          seatedFor = 0;
        }
      } else if (walk === 'seated') {
        lookAtScreen(player, dt);
        seatedFor += dt;
        if (seatedFor >= SETTLE && openDir !== 1) {
          openDir = 1;
          if (opened === 0) curtainSounds(0.125);
        }
      } else if (walk === 'out') {
        // Back along your footsteps (no slowing between them) until you're in the foyer, or
        // they run out.
        if (player.steer) look(player, player.steer, 0, dt);
        const target = route[route.length - 1];
        if (!target || player.position.dot(inward) < start - RELEASE_PAST) release(player);
        else if (goTo(player, target, dt, 0.3)) {
          // (Past a footstep, or stuck short of it: on to the next.)
          route.pop();
          [best, stalled] = [Infinity, 0];
        } else if (route.length > 1) player.steer.normalize();
      }

      if (dimDir) {
        dimCue = THREE.MathUtils.clamp(dimCue + dimDir * dt, 0, DIM_TIME);
        built.setHouse((house = 1 - THREE.MathUtils.smoothstep(dimCue, 0, DIM_TIME)));
      }
      if (openDir) {
        openCue = THREE.MathUtils.clamp(openCue + openDir * dt, 0, OPEN_TIME);
        built.setOpen((opened = THREE.MathUtils.smoothstep(openCue, 0, OPEN_TIME)));
      }
      openFor = opened === 1 ? openFor + dt : 0;
      if (openFor >= CARDS_AFTER && !playing) {
        playing = true;
        for (const p of built.panels) show(p);
      }
      if (opened < 1 && playing) {
        // Blank again, for the pause next time they open.
        playing = false;
        for (const p of built.panels) blank(p);
      }
      if (!playing) return;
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
// The curtains' pleats (see pleats()): about one every `fold` m when closed, the cloth `fullness`
// times as wide as it hangs then, so the folds are already deep; `jitter` how much one fold's
// depth differs from the next, `crease` how sharp their ridges are (1 a sine, lower sharper; each
// fold's own, `crease` ± `creaseJitter`), `flare` how much deeper they are at the hem than at the
// top; `uneven` how far (of a fold) each fold sits off even spacing, `lean` how far (of a fold) one
// drifts sideways from the top to the hem; `swell` how much each fold's depth waxes and wanes up
// the curtain (`waves` times, give or take); `ripple` a smaller fold in each, as deep as that (of
// the big folds' depth) at the most; `stagger` m the two curtains sit apart (front to back), so
// where they overlap one hangs in front; `clear` m their hem lies above the floor. They're too
// long, so pool on it: the cloth bends forward round a `bend` m radius onto the floor and lies
// `rest` m along it (each fold ± `restJitter` of that), in `kickRows` rows, its folds spreading
// `pool` times deeper out to its edge.
const DRAPE = {
  clear: 0.004, fold: 0.6, fullness: 1.7, jitter: 0.65, crease: 0.7, creaseJitter: 0.12, flare: 0.35,
  uneven: 0.35, lean: 0.3, swell: 0.3, waves: 2.5, ripple: 0.12, stagger: 0.09, segments: 14, rows: 32,
  bend: 0.08, rest: 0.06, restJitter: 0.6, pool: 0.3, kickRows: 8,
};

// One curtain: a sheet of `rows` × folds·`segments` quads hung from `origin` (its outer top
// corner's foot: x along `along`, depth along `out`), `height` tall. set(width) pleats it to
// that width, keeping its cloth: each fold's length of cloth stays the same, so narrower it
// folds deeper. Its UVs are the cloth's own (the pile stays put on it as it gathers).
function pleats({ material, origin, along, out, bottom, height, closedWidth, seed }) {
  const { fold, fullness, jitter, crease, creaseJitter, flare, uneven, lean, swell, waves, ripple, segments, bend, rest, restJitter, pool, kickRows } = DRAPE;
  const rows = DRAPE.rows + kickRows; // the bottom `kickRows` rest on the floor
  const kick = rest + (Math.PI / 2) * bend; // the cloth that does, from its edge to where it hangs
  const hang = height - bend; // what hangs straight
  // Along row r, from the resting edge: how far out it lies, how high, the cloth to it, and how
  // far out along what rests on the floor (1 at its edge, 0 from the bend up).
  const row = (r) => {
    if (r >= kickRows) {
      const v = (r - kickRows) / DRAPE.rows;
      return { v, forward: 0, y: bottom + bend + v * hang, s: kick + v * hang, floor: 0, flat: 0 };
    }
    const s = (r / kickRows) * kick;
    if (s <= rest) return { v: 0, forward: bend + rest - s, y: bottom, s, floor: 1 - s / rest, flat: rest - s };
    const a = (s - rest) / bend; // round the bend, from lying flat to hanging
    return { v: 0, forward: bend * (1 - Math.sin(a)), y: bottom + bend * (1 - Math.cos(a)), s, floor: 0, flat: 0 };
  };
  const folds = Math.max(1, Math.round(closedWidth / fold));
  const cols = folds * segments;
  const cloth = (closedWidth / folds) * fullness; // one fold's cloth, across
  // Each fold's own depth (smoothly from one to the next) and a slow sway of it up the curtain.
  const random = mulberry(seed * 9973);
  const depths = Array.from({ length: folds + 1 }, () => 1 + jitter * (random() * 2 - 1));
  const sways = Array.from({ length: folds + 1 }, () => random() * 2 - 1);
  // Each fold off its even place a little, and leaning a little one way or the other.
  const shifts = Array.from({ length: folds + 1 }, (_, i) => (i === 0 || i === folds ? 0 : uneven * (random() * 2 - 1)));
  const leans = Array.from({ length: folds + 1 }, (_, i) => (i === 0 || i === folds ? 0 : lean * (random() * 2 - 1)));
  // Each fold's own sharpness, how its depth swells up the curtain, its small ripple, and how
  // far it lies out on the floor.
  const creases = Array.from({ length: folds + 1 }, () => crease + creaseJitter * (random() * 2 - 1));
  const swells = Array.from({ length: folds + 1 }, () => [waves * (0.6 + 0.8 * random()), 2 * Math.PI * random()]);
  const ripples = Array.from({ length: folds + 1 }, () => [ripple * random(), 2 * Math.PI * random()]);
  const rests = Array.from({ length: folds + 1 }, () => 1 + restJitter * (random() * 2 - 1));
  // f(i) for the folds either side of t, eased from one to the next (so nothing jumps).
  const blend = (f, t) => {
    const i = Math.min(Math.floor(t), folds - 1);
    const e = (1 - Math.cos(Math.PI * (t - i))) / 2;
    return THREE.MathUtils.lerp(f(i), f(i + 1), e);
  };
  const smooth = (list, t) => {
    const i = Math.min(Math.floor(t), list.length - 2);
    const f = t - i;
    return THREE.MathUtils.lerp(list[i], list[i + 1], (1 - Math.cos(Math.PI * f)) / 2);
  };
  const geometry = new THREE.BufferGeometry();
  const count = (cols + 1) * (rows + 1);
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
  const index = [];
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) {
      uv.setXY(r * (cols + 1) + c, ((c / cols) * closedWidth * fullness) / height, row(r).s / height);
      if (r < rows && c < cols) {
        const a = r * (cols + 1) + c;
        const b = a + cols + 1;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  geometry.setIndex(index);
  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', uv);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Drape';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false; // (its bounds change as it opens)
  mesh.userData.shared = true; // the material is the level's
  const p = new THREE.Vector3();
  const set = (width) => {
    const wavelength = width / folds;
    const deep = Math.sqrt(Math.max(0, (cloth / 2) ** 2 - (wavelength / 2) ** 2)) / 2;
    for (let r = 0; r <= rows; r++) {
      const { v, forward, y, floor, flat } = row(r);
      const taper = (1 + flare * (0.5 - v)) * (1 + pool * floor); // deeper at the hem, and out on the floor
      for (let c = 0; c <= cols; c++) {
        const t = c / segments; // in folds
        // Shut flat at the outer edge (it's hung there), and a sharper-ridged sine.
        const wave = Math.cos(2 * Math.PI * t);
        const shape = Math.sign(wave) * Math.abs(wave) ** smooth(creases, t);
        const sway = 1 + swell * blend((i) => Math.sin(swells[i][0] * Math.PI * v + swells[i][1]), t) * (0.4 + 0.6 * (1 - v));
        const small = blend((i) => ripples[i][0] * Math.sin(4 * Math.PI * t + ripples[i][1]), t);
        const d = deep * taper * sway * smooth(depths, t) * (shape + small);
        const x = (c / cols + (smooth(shifts, t) + smooth(leans, t) * (1 - v)) / folds) * width;
        // What lies on the floor reaches further out on some folds than others.
        const reach = forward + (smooth(rests, t) - 1) * flat;
        p.copy(origin).addScaledVector(along, x).addScaledVector(out, d + reach).setY(y);
        position.setXYZ(r * (cols + 1) + c, p.x, p.y, p.z);
      }
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  };
  return { mesh, set };
}

function mulberry(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inFront(step) {
  return { polygonOffset: true, polygonOffsetFactor: -step, polygonOffsetUnits: -4 * step };
}

function velvet(from, side = from.side) {
  const color = from.color.clone();
  const m = new THREE.MeshPhysicalMaterial({
    name: 'Velvet',
    color: color.clone().multiplyScalar(BODY),
    roughness: 1,
    metalness: 0,
    sheen: 1,
    sheenColor: color.clone().offsetHSL(0, -SHEEN.desaturate, SHEEN.lighten),
    sheenRoughness: SHEEN.roughness,
    normalMap: pileNormals(),
    normalScale: new THREE.Vector2(PILE_DEPTH, PILE_DEPTH),
    side,
  });
  // Direct light only above a height: lit = (y, fade) in the world, fading out below y over
  // `fade` (see CURTAIN_LIGHT; off until set).
  const lit = (m.userData.lit = { value: new THREE.Vector2(-1e9, 1) });
  // Below it, a little of the light still (a fake ambient fill; see CURTAIN_LIGHT.fill).
  // The screens behind it glowing through it (see THROUGH; set by the cinema each frame): each
  // screen's centre, half its size, and its glow, in the frame of their right/up/front.
  const through = (m.userData.through = {
    centre: { value: Array.from({ length: THROUGH.max }, () => new THREE.Vector3()) },
    half: { value: Array.from({ length: THROUGH.max }, () => new THREE.Vector2()) },
    glow: { value: Array.from({ length: THROUGH.max }, () => new THREE.Color(0)) },
    right: { value: new THREE.Vector3(1, 0, 0) },
    up: { value: new THREE.Vector3(0, 1, 0) },
    front: { value: new THREE.Vector3(0, 0, 1) },
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.velvetLit = lit;
    for (const [k, v] of Object.entries(through)) shader.uniforms[`velvet_${k}`] = v;
    const N = THROUGH.max;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vVelvetPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvVelvetPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vVelvetPos;
        uniform vec2 velvetLit;
        uniform vec3 velvet_centre[${N}];
        uniform vec2 velvet_half[${N}];
        uniform vec3 velvet_glow[${N}];
        uniform vec3 velvet_right, velvet_up, velvet_front;`,
      )
      // An area light behind the cloth lights its other side, not this one (three's are lit
      // from both sides, so the screens' showed through it in patches).
      .replace(
        '#include <lights_fragment_begin>',
        THREE.ShaderChunk.lights_fragment_begin.replace(
          'RE_Direct_RectArea( rectAreaLight,',
          'if ( dot( rectAreaLight.position - geometryPosition, geometryNormal ) > 0.0 ) RE_Direct_RectArea( rectAreaLight,',
        ),
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float velvetMask = mix(${CURTAIN_LIGHT.fill.toFixed(3)}, 1.0, smoothstep(velvetLit.x - velvetLit.y, velvetLit.x + velvetLit.y, vVelvetPos.y));
        reflectedLight.directDiffuse *= velvetMask;
        reflectedLight.directSpecular *= velvetMask;
        sheenSpecularDirect *= velvetMask;
        vec3 velvetThrough = vec3(0.0);
        for (int i = 0; i < ${N}; i++) {
          vec3 q = vVelvetPos - velvet_centre[i];
          float d = dot(q, velvet_front);
          vec2 off = abs(vec2(dot(q, velvet_right), dot(q, velvet_up))) - velvet_half[i];
          float card = (1.0 - smoothstep(-${THROUGH.soft.toFixed(3)}, ${THROUGH.soft.toFixed(3)}, off.x))
            * (1.0 - smoothstep(-${THROUGH.soft.toFixed(3)}, ${THROUGH.soft.toFixed(3)}, off.y));
          velvetThrough += velvet_glow[i] * card * step(0.0, d) * exp(-max(d, 0.0) / ${THROUGH.depth.toFixed(3)});
        }
        reflectedLight.directDiffuse += velvetThrough * mix(material.diffuseColor, material.sheenColor, 0.5) * velvetMask;`,
      );
  };
  return m;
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
