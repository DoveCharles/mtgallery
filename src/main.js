import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadLevel, buildCollider } from './level.js';
import { EYE_HEIGHT, Player } from './player.js';
import { Mirror, joinMirrors } from './mirror.js';
import { PortalSystem } from './portals.js';
import { Intro, dressStartArea, concreteMaterial } from './intro.js';
import { KeypadSystem, isMovingPart } from './keypad.js';
import { AmbientOcclusion } from './ao.js';
import { Bloom } from './bloom.js';
import { softShadows } from './shadows.js';
import { addCards } from './cards.js';
import { addGlassCards } from './glasscards.js';
import { addTrack, washWalls } from './track.js';
import { addSentenceScreens } from './screens.js';
import { addMovie, BLOOM as MOVIE_BLOOM } from './movie.js';
import { metalFloor } from './floor.js';
import { addCeilingFixture } from './fixtures.js';
import { wallWear } from './wear.js';
import { addDownlights } from './foyer.js';
import { applyShadeZones, addVoid, setLightBox } from './shade.js';
import { addFlickeringBulb } from './bulb.js';
import { addVideoScreen } from './video.js';
import { charredMaterial } from './wood.js';
import { steelMaterial } from './steel.js';
import { reflectionProbe, reflectScreen, boxProject } from './probe.js';
import { hangPaintings } from './paintings.js';
import { starsMaterial } from './stars.js';
import { staticMaterial, addStatic, setStaticTime, addStaticHiss } from './static.js';
import { Sfx } from './sfx.js';
import { Reverb } from './reverb.js';

const overlay = document.getElementById('overlay');
const status = document.getElementById('status');
const crosshair = document.getElementById('crosshair');

// Mobile browsers restore the old pinch-zoom on refresh. Rewriting the viewport tag snaps it back to 1x.
const viewport = document.querySelector('meta[name=viewport]');
const resetZoom = () => {
  const content = viewport.content;
  viewport.content = content + ', minimum-scale=1';
  requestAnimationFrame(() => (viewport.content = content));
};
addEventListener('pageshow', resetZoom);
resetZoom();

// ?level=test loads the portal prototype instead of the starting area.
const levelName = new URLSearchParams(location.search).get('level') ?? 'start';

const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
document.body.prepend(renderer.domElement);

// The cinema's foyer (room 5555 left) used to have the lobby's sentence screens on its wall
// (see screens.js); it's just a foyer with doors now. true brings them back.
const FOYER_SCREENS = false;
// Rooms whose "Floor" material is zigzag metal strips (see floor.js): the cinema's, and the
// diorama's and cube's rooms (room 5555 right) the same, its UVs reset to the cinema's scale,
// and its reflections only as bright as the cinema's (its shade, see SHADE), however lit the room.
const METAL_FLOORS = { 'room5555-left': {}, 'room5555-right': { worldUVs: true, reflect: 0.06 } };
// Rooms whose walls (these materials; the ceilings share them; the bedrooms' white too) get a
// little wear (see wear.js): in their roughness (by `amount`, else wear.js's), and in the pale
// ones' colour too (by `tint`).
const PALE = { tint: 0.12 };
const WORN_WALLS = {
  'room5555-left': { 'Material.003': PALE, CinemaWall: {} },
  'room5555-right': { 'Material.003': { tint: 0.01, amount: 0.0125 } }, // fainter: the diorama's and cube's rooms
  'bedroom-closed': { Room: PALE, Material: PALE },
  'bedroom-open': { Room: PALE, Material: PALE },
};
const DOWNLIT = new Set(['room5555-left']); // ceiling downlights (foyer.js)
const FLOOR_FADE = 2.5; // seconds
const DROP_LATE = 1.5; // s: on a slow first load the drop's sound may still start this far into the drop
const SKY_LIGHT = 0.08; // the Sky shader is very bright HDR
// Rooms in shadow: in these worlds, everything under the named ceiling gets only `light`
// of the sky and bounce light (see shade.js), so the sentence screens (lit by area
// lights, see screens.js) are what lights it. With `entrance`, the zone reaches on out to the
// room's Entrance portal, over the corridor in from it.
const SHADE = { 'room5555-left': { under: 'Ceiling', light: 0.06 }, 'room5555-right': { under: 'Ceiling', light: 0.12, entrance: true } };
// Room 5555 (right) is in shade, lit by square spotlights (see squareSpot) from its ceiling:
// one straight down on the plinth and its cube (`square` m across on the floor), and one on
// each row of wax frames (with `margin` m round them, from `out` m in front of the wall),
// which comes up from off `far` m from the row (short of the middle of the room, so both are
// off there) to full at `near` m. The frames' covers (their WaxCover material, see
// tools/build_room5555.py) fade right away, over `fade` s, once you're within `reveal` m of
// the row, and come back once you're `hide` m off again. Each row is lowered (or raised) so
// its paintings' middles are `hang` m above the floor, at the player's eye height.
// (Was: walking up to a row, the eye eased to the height of its paintings' middles, from none
// at `eye.far` m off to fully at `eye.near` m. Disabled for now; see addGallerySpots.)
const GALLERY = {
  world: 'room5555-right',
  plinth: { objects: ['Plinth', 'Cube'], square: 1.8, intensity: 40 },
  frames: { objects: ['WaxFrame', 'WaxFrame001'], margin: 0.3, out: 2.5, intensity: 70, near: 3.5, far: 7, ease: 1.5 },
  covers: { material: 'WaxCover', reveal: 2.5, hide: 3, fade: 2.5 },
  eye: { near: 2.5, far: 5 },
  hang: EYE_HEIGHT, // m above the floor
};
// Walls that are pure black (see addVoid in shade.js): in each world, the wall the named screen
// hangs on, all along under the ceiling (its doorways stay as they are).
// The metal cube on the plinth reflects the room around it (a probe, see probe.js), not the
// sky, which turned it blue. Re-photographed every `every` s while you're in the room, so it
// picks up the frames' lights as they come on. Polished, like the real one: nearly a mirror
// (`roughness`), a light steel (`colour`), the room as bright as it looks (`intensity`, making
// up for `colour`), at `size` px a face so the reflection's sharp. The probe sees the real view
// out through the entrance (a small photo of the far side, see probe.js's `through`); other
// portals, and the entrance while it leads nowhere, are a flat stand-in as bright as sunlit
// concrete (`door`).
// Box-projected onto the room's walls (measured), so each face reflects what's really on its side.
const CUBE_PROBE = { object: 'Cube', intensity: 1.25, colour: 0.8, roughness: 0.04, size: 512, door: [3.5, 3.5, 3.4], every: 0.5 };
// The plinth under the cube is a hollow box of sheets of low-iron (Optiwhite) glass, built here
// in place of its .blend mesh (a solid block, which stays as its collision): four walls (front
// and back full width, the sides fitted between them) and a lid on top, each `sheet` m thick.
// The sheets' faces are clear (real transmission, so you see through both walls), reflecting the
// room as the cube does (the cube's probe, box-projected, the plinth left out of its photo) at
// `intensity`, sharp (`roughness`). Each sheet lets through `pass` of the light (linear rgb: low-iron
// glass's ~91%, its faint aqua), so what's seen through two walls is a touch dimmer. Their cut
// edges are the pale green of low-iron glass (`edge`), lit by the room (a faint `edgeGlow` of
// their own), and show along the floor too: a `foot` m high line of it at each wall's base, darker
// (`footShade` of the colour: it's seen through the glass, and sits in the plinth's spotlight).
const PLINTH_GLASS = { object: 'Plinth', sheet: 0.019, ior: 1.52, roughness: 0.02, intensity: 2, pass: [0.89, 0.93, 0.92], edge: 0xb9dccf, edgeGlow: 0.015, foot: 0.012, footShade: 0.3 };
const BLACK_WALLS = { 'room5555-right': { screen: 'Vid', under: 'Ceiling' } };
// A box round the lightbulb's room (a wireframe in the .blend): its light stops at the box,
// so it doesn't shine through the walls (see setLightBox).
const LIGHT_BOX = 'BulbRoom';
// The lightbulb lies in the cinema's foyer: how much its glass and cap reflect while it's off
// (see bulb.js), so it doesn't look lit in the dim room.
const BULB_DARK = { 'room5555-left': 0.2 };
// The lightbulb's room is in shade too (all of LIGHT_BOX gets `light` of the sky and bounce
// light, `tint`ed, in place of the room's own shade, which it overrides), so the bulb lights it, and a square spotlight (see squareSpot) falls on the diorama,
// its footprint and `margin` m round it, from `above` m over its top (low, so its light comes
// at its sides steeply enough to light them too).
// The spot's lamp spills light round its beam:
// `spill`, a wider area light facing down from it, so the sides are lit more from above.
const DEBUG_CARD_SPACING = false;
const DEBUG_DIORAMA_HEIGHT = false;
const BULB_ROOM = {
  world: 'room5555-right',
  light: 0.3,
  tint: 0xfff3e2, // its sky and bounce light: what spills off the spot's, warm white
  spot: { object: 'Dierama', margin: 0.4, above: 2, intensity: 40 },
  spill: { intensity: 1.2, colour: 0xfff3e2, size: 1.6 },
};
// The mirror round the corner behind the diorama (see mirror.js): two sheets that meet in the
// corner, from the floor to `height` m up, where the light on the walls ends (TRACK.wash). Each is
// `width` m wide, on the wall a ray `from` its middle [x, z] (room-local metres) meets going `toward`.
const MIRROR = {
  world: 'room5555-right',
  height: 5.8,
  panels: [
    { from: [-34.946, -29], toward: [0, 0, -1], width: 7 }, // behind the diorama
    { from: [-33, -26.91], toward: [1, 0, 0], width: 7 }, // the wall you come in by, short of its doorway
  ],
  depth: 0.012,
  tint: [0.9, 0.93, 0.92],
  edge: 0x3c4a46,
};
// The track lighting round the diorama's room (see track.js), in room-local metres: the rail, at
// `rail` under the `ceiling`, in four `lines` that cross near the corners, over where the glass
// cards' lights hang (their `fixtureOut`) and over the diorama, whose light hangs off it too. The
// rest of its heads wash the walls: `washers`, by the way they face, all along `at` (z for the
// first two, x for the others), between the other lights. They light only the bottom two thirds
// of the walls of `room` (its inside): up to `wash.top`, which their heads are aimed under.
const TRACK = {
  world: 'room5555-right',
  rail: 8.1,
  ceiling: 8.48,
  room: { min: [-78.71, 0, -30.41], max: [-31.45, 8.48, -1.15] },
  lines: [
    [-77.6, -5.15, -32.1, -5.15],
    [-77.6, -23.33, -32.1, -23.33], // (over the diorama)
    [-34.75, -29.3, -34.75, -1.8],
    [-74.7, -29.3, -74.7, -1.8],
  ],
  washers: [
    { line: -34.75, at: [-4.45, -8, -11.7, -15.5, -19.8, -24.6, -28.2] }, // +x: the wall you come in by
    { line: -74.7, at: [-3.5, -7.5, -11.5, -15.5, -19.8, -24.6, -28.2] }, // -x: the far end
    { line: -5.15, at: [-33.25, -37.75, -42.25, -46.75, -51.25, -55.75, -60.25, -64.75, -69.25, -73.3, -76.8] }, // +z: the cards' wall
    { line: -23.33, at: [-33, -36.7, -40.4, -44.5, -48.5, -52.5, -56.5, -60.5, -64.5, -68.5, -72.5, -76.5] }, // -z: the mirror's wall
  ],
  wash: { top: (8.48 * 2) / 3, soft: 0.3, middle: 3.2, low: 0.55, spread: 2.9, intensity: 0.75, colour: 0xfff3e2 },
};
// The glass cards in the diorama's room (see glasscards.js): a grid `columns` wide of sheets of
// low-iron (Optiwhite) glass, `card` m (w, h) and `sheet` m thick, `gap` m apart, hung `standOff`
// m off a wall (the first wall a ray `from` a point in the room, room-local metres, meets going
// `toward`), the grid's middle `centre` m above the floor, in reading order. Or (`layout` 'line')
// the first three on the left wall, then the rest along the long wall. The
// glass is clear (`clear`); each card's words are frosted into its front face (`frost`: rougher,
// and letting through less, the rest scattered white). Each sheet lets through `pass` of the
// light (linear rgb: low-iron glass is near neutral); its cut edges are its pale `edge`.
// A square spotlight from the ceiling (`spot`) lights the wall `margin` m round them, from `out`
// m in front of it; in a line, each card gets its own square, from one of `lights` spotlights
// along the wall (each lighting its share of the cards).
const GLASS_CARDS = {
  world: 'room5555-right',
  texts: [
    'Parenthesis',
    'D[e]ad',
    'Pseudo parent',
    'Mum & Dud',
    'A day in the death',
    "It's good of you to invite me down",
    "We didn't think you'd go",
    'Late picking me up',
    'Egolitarian',
    'Unsorry',
    'Happy to disappoint',
    'Contrary to you',
    'Not like you',
    "Let's not forget the original cunt",
    'Hole in one',
    'Get in the hole',
    'Comfortably a cunt',
    'Your culpability is only matched by my resistance',
    'A photo of my nicotine stained fingers',
    'Petering out',
    'Going going',
    'Happy daze',
    'Over over',
    'Over Pa',
    'Passed experience past',
  ],
  layout: 'line', // the long wall across the room from the Dierama ('grid': 5 x 5 on the far end wall)
  columns: 5,
  card: [0.625, 0.4375],
  sheet: 0.025, // 25 mm thick
  gap: 0.12, // grid
  leftWall: { count: 3, fixtureOut: 3.3, from: [-55, 1.6, -4], toward: [1, 0, 0], span: 8.46175 }, // doorway to corner
  cornerGap: 0.7375, // 40 cm of bare wall before each square of light
  lineGap: 0.875, // clear distance between adjacent sheets in metres (their middles 1.5 apart)
  standOff: 0.025, // the gap between the wall and the glass: the standoffs' barrels
  // Brushed stainless standoffs, one `inset` m in from each corner of each card (to its middle):
  // `radius` m (13 mm across), the cap on the front `cap` [height, bevel] m, the thread joining
  // them through the glass `thread` [radius, pitch] m. Part metal: fully, it mirrors the navy
  // floor and reads black.
  standoffs: { radius: 0.0065, inset: 0.035, cap: [0.009, 0.0015], thread: [0.004, 0.0015], colour: 0xeff0f0, metalness: 0.5, roughness: 0.28 },
  centre: EYE_HEIGHT, // m above the floor
  from: [-55, 1.6, -15.8],
  toward: [0, 0, 1], // ([-1, 0, 0] for the grid on the far end wall)
  ior: 1.52,
  pass: [0.94, 0.95, 0.945],
  edge: 0xd2e8e2,
  edgeGlow: 0.015,
  clear: { transmission: 1, roughness: 0.03 },
  frost: { transmission: 0.035, roughness: 0.85 },
  spot: { margin: 0.3375, out: 3, intensity: 60, lights: 2 },
  // Each card's shadow on the wall, from its spotlight (see castShadows in glasscards.js): what
  // the clear glass, its frosted letters, its edges and the standoffs let through.
  shadow: { glass: 0.92, text: 0.72, edge: 0.78, steel: 0.62, density: 900, blur: 1.5, pad: 0.12, lift: 0.002 },
};

// How high you see from (m) in the rooms where it isn't EYE_HEIGHT: 6 ft in the bedrooms.
const EYE_HEIGHTS = { 'bedroom-closed': 1.8288, 'bedroom-open': 1.8288 };
const MAX_EYE = { 'room5555-left': 5 }; // rooms where scrolling up goes past the usual 3 m
// Which reverb (a space in reverb.js) you hear where: a whole world's `all`, else the first of
// its `zones` you're in, each [space, [x0, z0, x1, z1]...] in the room's own metres (measured
// off its walls; the floor's at 0, and the zones reach from under it to over the ceiling).
// Nowhere listed is dry.
const REVERB_ZONES = {
  start: { all: 'start' },
  'room5555-left': {
    zones: [
      ['cinema', [-49.5, -30.5, -31.45, -1.1]],
      // The two doorways through the cinema's back wall (it's 7 m thick), and the entrance's corridor.
      ['passage', [-31.45, -22.3, -24.3, -20], [-31.45, -11.85, -24.3, -9.55], [-12.3, -17.25, -3, -14.6]],
      ['foyer', [-24.3, -30.5, -12.3, -1.1]],
    ],
  },
};

// Keypad codes and the rooms they open (public/levels/<room>.glb, entered through its
// "Entrance" portal): one room for the code, or one per door (by the door's mesh name).
// Rooms share the scene with the starting area, each moved out of the way, and are lit
// by the shared sky plus their own sun and lights (see setWorld).

const ROOMS = { 5555: { DoorLeft: 'room5555-left', DoorRight: 'room5555-right' } };
const roomBehind = (door, room) => (typeof room === 'string' ? room : room[door.mesh.name]);
// Worlds reached from inside the rooms rather than through a door, and the portals joining
// them up: the slits through the Dierama's doors (room 5555 right) each lead to one
// configuration of the bedroom (see tools/build_bedroom.py).
const EXTRA_WORLDS = ['bedroom-closed', 'bedroom-open'];
const LINKS = [
  ['room5555-right/SlitClosed', 'bedroom-closed/Exit'],
  ['room5555-right/SlitOpen', 'bedroom-open/Exit'],
];
// Rooms' materials replaced by the starting area's concrete (Blender's had textures from
// elsewhere), at the scale their UVs had it.
const CONCRETE = 'concrete_layers_02';
const ROOM_CONCRETE_REPEAT = 1;
// Meshes given charred shou sugi ban boards (src/wood.js).
const WOOD = ['Dierama', 'DieramaDoors'];
// The arrow signs on the Dierama (by material): while trying the arrows cut into the char
// instead, the signs are hidden (not deleted) and their arrows engraved in the boards. Set
// ENGRAVE_ARROWS false to have the signs back as they were.
const ARROW_SIGN = 'gettyimages-92216986-2048x2048_(2)';
const ENGRAVE_ARROWS = true;
// Frames' finishes: their materials (by name, under the named object) replaced by brown yakisugi
// (src/wood.js) or grey powder-coated steel (src/steel.js), after the real ones. Each keeps its
// name, so the covers (WaxCover, see GALLERY) are still found to fade.
// Where a sign's arrow lies, to engrave it: the sign's centre, the way its face looks out of
// `block` and the way its arrow points (the picture's arrow points to its left, -u), from its
// biggest triangle.
function arrowOfSign(sign, block) {
  const { position: P, uv: U } = sign.geometry.attributes;
  const index = sign.geometry.index;
  const at = (i) => (index ? index.getX(i) : i);
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  let best = 0, normal = null, along = null;
  for (let t = 0; t < (index ? index.count : P.count); t += 3) {
    const v = [at(t), at(t + 1), at(t + 2)];
    v.forEach((k, j) => p[j].fromBufferAttribute(P, k).applyMatrix4(sign.matrixWorld));
    e1.subVectors(p[1], p[0]);
    e2.subVectors(p[2], p[0]);
    n.crossVectors(e1, e2);
    const area = n.length();
    if (area <= best) continue;
    const du1 = U.getX(v[1]) - U.getX(v[0]), dv1 = U.getY(v[1]) - U.getY(v[0]);
    const du2 = U.getX(v[2]) - U.getX(v[0]), dv2 = U.getY(v[2]) - U.getY(v[0]);
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-8) continue;
    best = area;
    normal = n.clone().normalize();
    along = e1.clone().multiplyScalar(dv2).addScaledVector(e2, -dv1).divideScalar(det).negate(); // -u
  }
  if (!normal) return null;
  const box = new THREE.Box3().setFromObject(sign);
  const centre = box.getCenter(new THREE.Vector3());
  if (normal.dot(centre.clone().sub(new THREE.Box3().setFromObject(block).getCenter(new THREE.Vector3()))) < 0) normal.negate();
  along.addScaledVector(normal, -along.dot(normal)).normalize();
  const width = along.clone().set(Math.abs(along.x), Math.abs(along.y), Math.abs(along.z)).dot(box.getSize(new THREE.Vector3()));
  return { centre, normal, along, length: width * 0.72 };
}
// Shared shader colours also reach the covers cloned for each row's fade.
const framePalette = { deep: new THREE.Color(), base: new THREE.Color(), sheen: new THREE.Color() };
function setFrameColour(hex) {
  const { deep, base, sheen } = framePalette;
  base.set(hex);
  deep.copy(base).multiplyScalar(0.12);
  sheen.copy(base).multiplyScalar(2.8);
}
const frameDefault = '#36221b';
setFrameColour(frameDefault);

const FINISHES = {
  brownYakisugi: ({ side }) => charredMaterial({
    side, continuous: true, palette: framePalette,
  }),
  steel: steelMaterial,
};
const FRAME_FINISHES = [
  { object: 'WaxFrame', materials: ['Material.011', 'WaxCover'], finish: 'brownYakisugi' },
  { object: 'WaxFrame001', materials: ['Material.011', 'WaxCover'], finish: 'steel' },
];
// The wax paintings in the frames (see src/paintings.js), left to right as you face each row,
// as the Unity project hung them.
const WAX_PAINTINGS = {
  WaxFrame: { material: 'Material.012', paintings: ['test-3-1-2', 'test-3', 'test-3-2', 'test-3 turned', 'test-3-1-2 turned'] },
  WaxFrame001: { material: 'Material.012', paintings: ['test-2-2', 'test-4 ccw 0.85', 'test-5', 'test-2', 'test-6'] },
};
// The bedrooms' rug (bare in Bedroom.blend, and exported without UVs): the Unity project's
// carpet material ("Brass 3"), a grey wool zigzag with a worn carpet's normal map, projected
// from above at about the size Unity had it (0.48 of the image across a 0.7 m rug).
const CARPET = ['CarpetClosed', 'CarpetOpen'];
const CARPET_TILE = 1.5; // metres per repeat
// The closed bedroom's TV (Cube): its screen (Material.008) shows static (src/static.js).
// The open bedroom's TV keeps its own material.
const TV = { room: 'bedroom-closed', object: 'Cube', material: 'Material.008' };
const TV_LIGHT = { colour: 0xd6deff, intensity: 3, flicker: 0.25 }; // the screen's glow on the room
// Worlds in the dark: no sun, bounce light or lights of their own (from the .blend), and only
// a trace of sky light, so the closed bedroom is lit by its TV.
const DARK = new Set(['bedroom-closed']);
const DARK_SKY = 0.005;
// The closed bedroom's coat hangers: metal shows nothing in the dark (nothing to reflect)
// and they're out of the TV's light, so pale wire with a faint glow of its own, flickering a
// little with the TV's static.
const HANGERS = { name: 'CoatHangerClosed', glow: 0.1, static: 0.5 };
// And its carpet glows very faintly (its own pattern), so it shows in the dark.
const CARPET_GLOW = { CarpetClosed: 0.16 };
// Meshes that show space instead of themselves (src/stars.js): the closed bedroom's Star corridor.
const SPACE = ['Star'];
// The window at the Star corridor's end, the only thing in it besides space (see windowMask).
const SPACE_WINDOW = { corridor: 'Star', window: 'WindowWall' };
// Worlds drawn without the black ground: the open bedroom, so its windows show sky all the
// way down; room 5555 (left), whose cinema floor slopes down through it.
const NO_GROUND = new Set(['bedroom-open', 'room5555-left']);
// Exits (the far end of a LINK) masked down to their slit's opening (see slitMask): with space
// in the closed bedroom's Star corridor, with the white of its walls in the open one's.
const SLIT_MASKED = { 'bedroom-closed/Exit': 'space', 'bedroom-open/Exit': 'wall' };
const WALL_MATERIAL = 'Material'; // the open bedroom corridor's white
const BARE_COLOUR = 0xe7e7e7; // the bedrooms' walls'
// The bedrooms' silver trim (Blender's Highlight): metal, so it reflects the studio softboxes
// (roomEnv) rather than the rooms' dim sky, which would leave it black.
const SILVER = { material: 'Highlight', colour: 0xd8d8d8, env: 1 };
// Half the width of the Dierama's face around a slit (each slit is in the middle of one).
const SLIT_FACE = 1.6;
// How far the slits' portals sit into the doors (tools/build_room5555.py's SLIT_DEPTH, at the
// room's 1.25 scale): the funnel's face stands this plus the player's radius off a portal, so
// the player's body never reaches the solid box around the doors.
const SLIT_DEPTH = 0.0875;
// Room i sits at (1000 * (i + 1), ROOM_HEIGHT, 0): raised clear of the intro's white
// ground plane (y 0) so its floor doesn't fight with it and light can get in from outside.
const ROOM_SPACING = 1000;
const ROOM_HEIGHT = 2;

softShadows();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050506);

const PLAY_FOV = 70;
const camera = new THREE.PerspectiveCamera(PLAY_FOV, innerWidth / innerHeight, 0.05, 500);

// Sky and sky light, shared by every world (the rooms are outdoors too, so the sky shows
// through any openings). The sky itself (blurred into an environment map) lights everything
// the sun doesn't, so shaded walls pick up a cool blue and lit ones a warm white.
const SUN_DIR = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(40), THREE.MathUtils.degToRad(150));

function carpetMaterial() {
  const loader = new THREE.TextureLoader();
  const load = (file, srgb) => {
    const t = loader.load(`/textures/${file}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return new THREE.MeshStandardMaterial({
    name: 'Carpet',
    map: load('carpet_wool_diff.jpg', true),
    normalMap: load('carpet_wool_nor.jpg'),
    roughness: 0.95,
  });
}

// Space across the end of a corridor (along z, ending at its window, at +z), but for a hole
// just inside the window's casing and sill: they stand proud of the wall, in front of the
// panel, so its edge is hidden and the window and its frame are all that show.
function windowMask(corridor, win, material) {
  const end = new THREE.Box3().setFromObject(corridor);
  const z = end.max.z - 0.04; // just off the wall
  const casing = new THREE.Box3();
  const p = win.geometry.attributes.position;
  const v = new THREE.Vector3();
  win.updateWorldMatrix(true, false);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(win.matrixWorld);
    if (v.z < z) casing.expandByPoint(v);
  }
  const inset = 0.03;
  const shape = new THREE.Shape([
    new THREE.Vector2(end.min.x - 0.01, end.min.y - 0.01),
    new THREE.Vector2(end.max.x + 0.01, end.min.y - 0.01),
    new THREE.Vector2(end.max.x + 0.01, end.max.y + 0.01),
    new THREE.Vector2(end.min.x - 0.01, end.max.y + 0.01),
  ]);
  shape.holes.push(new THREE.Path([
    new THREE.Vector2(casing.min.x + inset, casing.min.y + inset),
    new THREE.Vector2(casing.min.x + inset, casing.max.y - inset),
    new THREE.Vector2(casing.max.x - inset, casing.max.y - inset),
    new THREE.Vector2(casing.max.x - inset, casing.min.y + inset),
  ]));
  const mask = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
  mask.name = 'WindowMask';
  mask.position.z = z;
  return mask;
}

// UVs straight down from above (world x, z), CARPET_TILE metres per repeat, but with height
// added along z, so where the rug turns up against the door (towards +z) its pattern carries
// on up it instead of stretching into streaks.
function carpetUvs(mesh) {
  const p = mesh.geometry.attributes.position;
  const v = new THREE.Vector3();
  const uv = new Float32Array(p.count * 2);
  mesh.updateWorldMatrix(true, false);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
    uv[i * 2] = v.x / CARPET_TILE;
    uv[i * 2 + 1] = -(v.z + v.y) / CARPET_TILE;
  }
  mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// A panel over an exit, but for a hole the size of its slit (an exit's centre is its slit's
// centre), so from the far side only the slit shows of the way back, as from the room.
function slitMask(exit, slit, material) {
  const w = exit.width / 2 + 0.02;
  const h = exit.height / 2 + 0.02;
  // Cover the corridor down to the floor even at the maximum slider height.
  const bottom = -h - 1.5;
  const shape = new THREE.Shape([new THREE.Vector2(-w, bottom), new THREE.Vector2(w, bottom), new THREE.Vector2(w, h), new THREE.Vector2(-w, h)]);
  const sw = slit.width / 2;
  const sh = slit.height / 2;
  shape.holes.push(new THREE.Path([new THREE.Vector2(-sw, -sh), new THREE.Vector2(-sw, sh), new THREE.Vector2(sw, sh), new THREE.Vector2(sw, -sh)]));
  const mask = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
  mask.name = `SlitMask_${exit.id}`;
  exit.frame.add(mask);
  mask.translateZ(0.003); // just on the near side of the screen
  return mask;
}

function addSky() {
  const sky = new Sky();
  sky.scale.setScalar(1000);
  sky.frustumCulled = false;
  const u = sky.material.uniforms;
  u.turbidity.value = 2;
  u.rayleigh.value = 1.2;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.8;
  u.sunPosition.value.copy(SUN_DIR);

  const skyScene = new THREE.Scene();
  skyScene.add(sky);
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(skyScene, 0, 0.1, 2000).texture;
  scene.environmentIntensity = SKY_LIGHT;
  // Keep the sky box around whichever camera is drawing (the rooms are 1000s of m away).
  sky.onBeforeRender = (r, s, cam) => {
    sky.position.setFromMatrixPosition(cam.matrixWorld);
    sky.updateMatrixWorld();
  };
  const bounce = new THREE.HemisphereLight(0xf2f0ea, 0x9a9a9a, 0.9); // a little bounce from the ground
  scene.add(bounce);
  sky.userData.bounce = bounce;

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.BasicShadowMap; // filtered by softShadows()
  // Redrawn once a frame (in the loop), not again for every portal view.
  renderer.shadowMap.autoUpdate = false;
  return sky;
}

// A sun for one world, its shadow camera fitted to that world's level.
const suns = new Map(); // level root -> its sun
function addSun(levelRoot, mapSize) {
  const sun = new THREE.DirectionalLight(0xfff1dc, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mapSize, mapSize);
  suns.set(levelRoot, sun);
  fitSun(levelRoot);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  levelRoot.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true;
  });
  return sun;
}

// (Re)fits a world's sun's shadow camera to its level, as it is now: a level that's been
// stretched (the cinema) would otherwise poke out of it, and the sun shine straight in there.
function fitSun(levelRoot) {
  const sun = suns.get(levelRoot);
  if (!sun) return;
  const bounds = new THREE.Box3().setFromObject(levelRoot);
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = bounds.getBoundingSphere(new THREE.Sphere()).radius;
  sun.position.copy(center).addScaledVector(SUN_DIR, radius * 2);
  sun.target.position.copy(center);
  sun.target.updateMatrixWorld();
  Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: radius, far: radius * 3 });
  sun.shadow.camera.updateProjectionMatrix();
}

// The glow of a TV screen showing static: a wide spotlight just in front of the screen, out
// from the TV (the screen's thinnest axis, on the side away from the TV's middle).
function tvLight(screen) {
  const box = new THREE.Box3().setFromObject(screen);
  const centre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  let tv = screen;
  while (tv.parent && tv.name !== TV.object) tv = tv.parent;
  const out = new THREE.Vector3().subVectors(centre, new THREE.Box3().setFromObject(tv).getCenter(new THREE.Vector3()));
  const axis = size.x < Math.min(size.y, size.z) ? 'x' : size.y < size.z ? 'y' : 'z';
  const normal = new THREE.Vector3().setComponent(['x', 'y', 'z'].indexOf(axis), Math.sign(out[axis]) || 1);
  const light = new THREE.SpotLight(TV_LIGHT.colour, TV_LIGHT.intensity, 0, Math.PI / 2.4, 1, 2);
  light.position.copy(centre).addScaledVector(normal, 0.04);
  light.target.position.copy(centre).addScaledVector(normal, 1);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.camera.near = 0.03;
  light.shadow.bias = -0.0005;
  light.shadow.normalBias = 0.02;
  light.userData.intensity = TV_LIGHT.intensity;
  scene.add(light, light.target);
  return light;
}

// A spotlight from `from` whose light falls exactly on the quadrilateral `corners` (four
// points on a surface, in order): the cone just takes them in, and a mask (the light's map,
// projected as its shadow camera sees) cuts the light to their outline, hard edged. Or, given
// `shapes` (quadrilaterals, `corners` all their points), to each of theirs.
function squareSpot(from, corners, { intensity, colour = 0xfff3e2 }, shapes = [corners], existing) {
  const target = corners.reduce((sum, c) => sum.add(c), new THREE.Vector3()).divideScalar(corners.length);
  const view = new THREE.PerspectiveCamera(); // as three aims the light's shadow camera
  view.position.copy(from);
  view.lookAt(target);
  view.updateMatrixWorld();
  const project = (c) => {
    const p = c.clone().applyMatrix4(view.matrixWorldInverse);
    return new THREE.Vector2(p.x / -p.z, p.y / -p.z);
  };
  const reach = Math.max(...corners.map((c) => project(c).length())) * 1.05; // tan of the cone's angle
  const size = shapes.length > 1 ? 2048 : 512; // small squares in a wide cone need the finer mask
  const canvas = existing?.map.image ?? Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#fff';
  for (const shape of shapes) {
    ctx.beginPath();
    for (const p of shape.map(project)) ctx.lineTo((p.x / reach / 2 + 0.5) * size, (0.5 - p.y / reach / 2) * size);
    ctx.fill();
  }
  const light = existing ?? new THREE.SpotLight(colour, intensity, 0, Math.atan(reach), 0, 2);
  light.angle = Math.atan(reach);
  if (existing) light.map.needsUpdate = true;
  else light.map = new THREE.CanvasTexture(canvas);
  light.position.copy(from);
  light.target.position.copy(target);
  light.userData.intensity = intensity;
  if (!existing) scene.add(light, light.target);
  return light;
}

// The wall behind `screen`, under `ceiling`, as a void: its face (just round the screen's plane,
// facing into the room) from the floor up to the ceiling, across the ceiling's whole width.
function blackWall(screen, ceiling) {
  const s = new THREE.Box3().setFromObject(screen);
  const room = new THREE.Box3().setFromObject(ceiling);
  const size = s.getSize(new THREE.Vector3());
  const axis = size.x < size.z ? 'x' : 'z'; // the screen's thin side: across the wall
  const plane = s.getCenter(new THREE.Vector3())[axis];
  const facing = new THREE.Vector3();
  facing[axis] = Math.sign(room.getCenter(new THREE.Vector3())[axis] - plane);
  const box = room.clone();
  box.min.y = -1e4;
  box.max.y = room.min.y + 0.05;
  box.min[axis] = plane - 0.2;
  box.max[axis] = plane + 0.2;
  addVoid(box, facing);
}

function debugFrameColour() {
  const panel = document.createElement('section');
  panel.id = 'frame-colour';
  panel.hidden = true;
  panel.innerHTML = `
    <strong>Wax frames &amp; covers</strong>
    <div><input type="color" aria-label="Wood colour">
      <input type="text" readonly aria-label="Hex code" size="7">
      <button>Copy hex</button></div>
    ${['Red', 'Green', 'Blue'].map(name => `
      <label>${name}<input type="range" min="0" max="255"><output></output></label>`).join('')}
    <div><button>Reset</button><small>P to close</small></div>`;
  document.body.append(panel);
  const picker = panel.querySelector('[type=color]');
  const hex = panel.querySelector('[readonly]');
  const sliders = [...panel.querySelectorAll('[type=range]')];
  const [copy, reset] = panel.querySelectorAll('button');
  function update(value) {
    setFrameColour(value);
    picker.value = value;
    hex.value = value.toUpperCase();
    copy.textContent = 'Copy hex';
    sliders.forEach((slider, i) => {
      slider.value = parseInt(value.slice(1 + i * 2, 3 + i * 2), 16);
      slider.nextElementSibling.value = slider.value;
    });
  }
  picker.oninput = () => update(picker.value);
  for (const slider of sliders) {
    slider.oninput = () => update('#' + sliders.map(s => s.valueAsNumber.toString(16).padStart(2, '0')).join(''));
  }
  reset.onclick = () => update(frameDefault);
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(hex.value);
      copy.textContent = 'Copied';
    } catch {
      hex.select();
      copy.textContent = '⌘/Ctrl+C';
    }
  };
  update(frameDefault);
  addEventListener('keydown', e => {
    if (e.code !== 'KeyP' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden && document.pointerLockElement) document.exitPointerLock();
  });
}

function debugCardSpacing(row, count, apply) {
  const panel = document.createElement('label');
  panel.id = 'card-spacing';
  panel.hidden = true;
  panel.innerHTML = `Card gap <output></output>
    <input type="range" min="0" step="1" aria-label="Card gap in centimetres">
    <small>Esc to drag · [ closer · ] farther</small>`;
  document.body.append(panel);
  const input = panel.querySelector('input');
  const output = panel.querySelector('output');
  input.max = Math.floor(row.max * 100);
  input.value = Math.round(row.gap * 100);
  const show = gap => {
    const end = (row.max - gap) * (count - 1);
    output.value = Math.round(gap * 100) + ' cm · right ' + Math.round(end * 100) + ' cm';
  };
  show(row.gap);
  let pending = false;
  input.oninput = () => {
    show(input.valueAsNumber / 100);
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      apply(input.valueAsNumber / 100);
    });
  };
  input.onkeydown = e => {
    if (e.code.startsWith('Arrow')) e.stopPropagation();
  };
  addEventListener('keydown', e => {
    if (panel.hidden || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'BracketLeft') input.stepDown();
    else if (e.code === 'BracketRight') input.stepUp();
    else return;
    input.dispatchEvent(new Event('input'));
  });
  return panel;
}

function debugDioramaHeight(box, levels, player, portals) {
  const scale = box.parent.getWorldScale(new THREE.Vector3()).y;
  const initial = box.position.y * scale;
  const shadow = box.getObjectByName('DioramaFloorShadow');
  const slits = LINKS.map(([id]) => portals.byId.get(id))
    .filter((p) => p?.world === BULB_ROOM.world && p.linked)
    .flatMap((p) => [p, p.linked])
    .map((p) => ({ p, y: p.frame.position.y }));
  // The merged collider retains the vertex order of the levels and their meshes.
  const positions = player.collider.geometry.attributes.position;
  let start = 0;
  for (const level of levels) {
    if (level.colliderStarts.has(box)) {
      start += level.colliderStarts.get(box);
      break;
    }
    start += level.colliderGeometry.attributes.position.count;
  }
  const count = box.geometry.index?.count ?? box.geometry.attributes.position.count;
  const heights = Array.from({ length: count }, (_, i) => positions.getY(start + i));
  const panel = document.createElement('label');
  panel.id = 'diorama-height';
  panel.innerHTML = `Diorama height <output></output>
    <input type="range" min="0" max="150" step="1" aria-label="Diorama height in centimetres">
    <small>[ lower &nbsp; ] raise &nbsp; · &nbsp; Esc to drag</small>`;
  document.body.append(panel);
  const input = panel.querySelector('input');
  const output = panel.querySelector('output');
  input.value = Math.round(initial * 100);
  output.value = input.value + ' cm';
  input.onkeydown = (e) => {
    if (e.code.startsWith('Arrow')) e.stopPropagation();
  };
  input.oninput = () => {
    output.value = input.value + ' cm';
    const height = input.valueAsNumber / 100;
    const delta = height - initial;
    box.position.y = height / scale;
    if (box.material.userData.lift) box.material.userData.lift.value = delta;
    if (shadow) shadow.position.y = 0.002 - box.position.y;
    box.updateMatrixWorld(true);
    for (const { p, y } of slits) {
      p.frame.position.y = y + delta;
      p.frame.updateMatrixWorld(true);
      p.plane.setFromNormalAndCoplanarPoint(p.normal, p.frame.position);
      p.link(p.linked);
      p.linked.link(p);
      for (const f of player.funnels) if (f.frame === p.frame) {
        f.toWorld.copy(p.frame.matrixWorld);
        f.toLocal.copy(f.toWorld).invert();
      }
    }
    for (let i = 0; i < count; i++) positions.setY(start + i, heights[i] + delta);
    player.collider.refit();
  };
  addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'BracketLeft') input.stepDown();
    else if (e.code === 'BracketRight') input.stepUp();
    else return;
    input.dispatchEvent(new Event('input'));
  });
}

// The square spotlight on the diorama (see BULB_ROOM), turned as the diorama is.
function addDioramaSpot(room) {
  const { object, margin, above, intensity } = BULB_ROOM.spot;
  const diorama = room.getObjectByName(object);
  if (!diorama?.geometry) return [];
  diorama.updateWorldMatrix(true, false);
  diorama.geometry.computeBoundingBox();
  const local = diorama.geometry.boundingBox;
  // Keep the soft shadow aligned with the box, on the room floor at y = 0.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.shadowBlur = 20;
  ctx.shadowColor = 'black';
  ctx.shadowOffsetX = 256;
  ctx.fillRect(32 - 256, 32, 192, 192);
  const size = local.getSize(new THREE.Vector3()).multiplyScalar(1.25 * 256 / 192);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(size.x, size.z),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas), color: 0, opacity: 0.78,
      transparent: true, depthWrite: false,
    }));
  shadow.rotation.x = -Math.PI / 2;
  local.getCenter(shadow.position).setY(0.002 - diorama.position.y);
  shadow.name = "DioramaFloorShadow";
  diorama.add(shadow);

  const scale = diorama.getWorldScale(new THREE.Vector3());
  const [mx, mz] = [margin / scale.x, margin / scale.z];
  const square = [
    [local.min.x - mx, local.min.z - mz],
    [local.max.x + mx, local.min.z - mz],
    [local.max.x + mx, local.max.z + mz],
    [local.min.x - mx, local.max.z + mz],
  ].map(([x, z]) => new THREE.Vector3(x, local.min.y, z).applyMatrix4(diorama.matrixWorld));
  const c = square.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(4);
  const top = new THREE.Box3().setFromObject(diorama).max.y;
  const spot = squareSpot(new THREE.Vector3(c.x, top + above, c.z + 1e-3), square, { intensity });
  // Area lights with their sides along the square's, `size` times it, facing up or down (an
  // area light shines along its -z).
  const along = square[1].clone().sub(square[0]).normalize();
  const area = ({ intensity, colour, size }, y, up) => {
    const l = new THREE.RectAreaLight(colour, intensity, square[0].distanceTo(square[1]) * size, square[1].distanceTo(square[2]) * size);
    l.position.copy(c).setY(y);
    const z = new THREE.Vector3(0, up ? -1 : 1, 0);
    l.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, z.clone().cross(along), z));
    l.userData.intensity = intensity;
    scene.add(l);
    return l;
  };
  return [spot, area(BULB_ROOM.spill, top + above, false)];
}

// The plinth's glass sheets (see PLINTH_GLASS), alongside the solid plinth, which is hidden.
// Its materials keep the shade zones' patch the plinth's own had.
function glassPlinth(plinth) {
  const { sheet: t, ior, roughness, intensity, pass, edge, edgeGlow, foot, footShade } = PLINTH_GLASS;
  const shaded = (m) => Object.assign(m, { onBeforeCompile: plinth.material.onBeforeCompile, customProgramCacheKey: plinth.material.customProgramCacheKey });
  const face = shaded(new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness, transmission: 1, thickness: 0, ior, specularIntensity: 1, envMapIntensity: intensity, side: THREE.DoubleSide }));
  face.color.setRGB(...pass, THREE.LinearSRGBColorSpace);
  const cut = shaded(new THREE.MeshPhysicalMaterial({ color: edge, metalness: 0, roughness: 0.3, emissive: edge, emissiveIntensity: edgeGlow, envMapIntensity: 1 }));
  const footing = shaded(new THREE.MeshPhysicalMaterial({ metalness: 0, roughness: 0.3, envMapIntensity: 1 }));
  footing.color.set(edge).multiplyScalar(footShade);
  // Its extent in its parent (the room), whose up is +y.
  plinth.geometry.computeBoundingBox();
  const box = plinth.geometry.boundingBox.clone().applyMatrix4(plinth.matrix);
  const { min, max } = box;
  const group = new THREE.Group();
  group.name = 'PlinthGlass';
  // A sheet from `lo` to `hi`, thin along `axis` (0 x, 1 y, 2 z): its two faces clear, its four cut edges not.
  // A wall also gets its foot: its bottom edge, seen through its faces along the floor (just
  // inside them, so they don't fight over the same depth).
  const box3 = (lo, hi, materials) => {
    const size = hi.clone().sub(lo);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), materials);
    mesh.position.copy(lo).add(hi).multiplyScalar(0.5);
    mesh.receiveShadow = true; // in the ceiling's shadow, like the room: else the sun lights it through the roof
    group.add(mesh);
  };
  const sheet = (lo, hi, axis) => {
    box3(lo, hi, [0, 1, 2, 3, 4, 5].map((i) => (i >> 1 === axis ? face : cut))); // BoxGeometry's faces: ±x, ±y, ±z
    if (axis === 1) return;
    const inset = 0.001;
    const footLo = lo.clone().setComponent(axis, lo.getComponent(axis) + inset);
    const footHi = hi.clone().setComponent(axis, hi.getComponent(axis) - inset).setY(lo.y + foot);
    box3(footLo, footHi, footing);
  };
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  const top = max.y - t; // the walls stop under the lid
  sheet(v(min.x, min.y, min.z), v(max.x, top, min.z + t), 2); // front and back, full width
  sheet(v(min.x, min.y, max.z - t), v(max.x, top, max.z), 2);
  sheet(v(min.x, min.y, min.z + t), v(min.x + t, top, max.z - t), 0); // the sides, between them
  sheet(v(max.x - t, min.y, min.z + t), v(max.x, top, max.z - t), 0);
  sheet(v(min.x, top, min.z), v(max.x, max.y, max.z), 1); // the lid
  plinth.parent.add(group);
  plinth.visible = false;
  return { group, meshes: group.children, materials: [face, cut, footing] };
}

// The square spotlight fixture on the ceiling over the cube on its plinth (the look of the spot
// on it, see fixtures.js), before the room's shade zones patch it. Returns its lens and halo.
function addSpotFixtures(root) {
  // Turned as the first of `names` is (its square spot is, see addDioramaSpot).
  const over = (names) => {
    const objects = names.map((n) => root.getObjectByName(n)).filter(Boolean);
    if (!objects.length) return null;
    const box = new THREE.Box3();
    for (const o of objects) box.expandByObject(o);
    const at = box.getCenter(new THREE.Vector3()).setY(box.max.y + 0.01);
    const facing = new THREE.Vector3(1, 0, 0).transformDirection(objects[0].matrixWorld);
    const yaw = Math.atan2(-facing.z, facing.x);
    return addCeilingFixture(root, at, [...objects, root.getObjectByName(LIGHT_BOX)].filter(Boolean), yaw);
  };
  return [over(GALLERY.plinth.objects)].filter(Boolean).flat();
}

// The track in the diorama's room, with the diorama's own head on it and the wall washers (see
// TRACK), before the room's shade zones patch it. Returns their lenses and halos.
function addRoomTrack(root) {
  root.updateMatrixWorld(true);
  const { room, wash, washers } = TRACK;
  const heads = washers.flatMap(({ line, at }, wall) => at.map((a) => {
    const [x, z] = wall < 2 ? [line, a] : [a, line];
    const aim = new THREE.Vector3(x, wash.top / 2, z);
    if (wall < 2) aim.x = wall ? room.min[0] : room.max[0];
    else aim.z = wall === 3 ? room.min[2] : room.max[2];
    return { x, z, aim };
  }));
  const diorama = root.getObjectByName(WOOD[0]);
  if (diorama) {
    const c = new THREE.Box3().setFromObject(diorama).getCenter(new THREE.Vector3()).sub(root.position);
    const facing = new THREE.Vector3(1, 0, 0).transformDirection(diorama.matrixWorld);
    heads.push({ x: c.x, z: TRACK.lines[1][1], yaw: Math.atan2(-facing.z, facing.x) }); // turned as its square of light is
  }
  return addTrack(root, { ...TRACK, heads });
}

// The washers' light, on the walls of the track's room (after what borrows their material's patch).
function washRoom(root) {
  const { room, wash, washers } = TRACK;
  const at = root.position;
  const box = new THREE.Box3(new THREE.Vector3(...room.min).add(at), new THREE.Vector3(...room.max).add(at));
  const lamps = washers.flatMap(({ line, at: along }, wall) => along.map((a) => (wall < 2 ? { x: line + at.x, z: a + at.z, wall } : { x: a + at.x, z: line + at.z, wall })));
  const done = new Set();
  root.getObjectByName('Room')?.traverse((o) => {
    if (!o.isMesh || !o.material.isMeshStandardMaterial || done.has(o.material)) return;
    done.add(o.material);
    washWalls(o.material, box, lamps, { ...wash, top: wash.top + at.y, middle: wash.middle + at.y });
  });
}

// Room 5555 (right)'s spotlights (see GALLERY), and an update for the frames' to brighten as
// the player comes up to them (and the eye to line up with the paintings).
function addGallerySpots(room) {
  const ceiling = new THREE.Box3().setFromObject(room.getObjectByName('Ceiling'));
  const top = ceiling.min.y - 0.05;
  const middle = ceiling.getCenter(new THREE.Vector3());
  const { plinth, frames, covers, hang } = GALLERY;
  // const align = GALLERY.eye; // (the eye pull, disabled below)

  const stand = new THREE.Box3();
  for (const name of plinth.objects) stand.expandByObject(room.getObjectByName(name));
  const c = stand.getCenter(new THREE.Vector3());
  const h = plinth.square / 2;
  const floorY = stand.min.y;
  const square = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, z]) => new THREE.Vector3(c.x + x, floorY, c.z + z));
  const lights = [squareSpot(new THREE.Vector3(c.x, top, c.z + 1e-3), square, plinth)];

  const rows = frames.objects.map((name) => {
    const frame = room.getObjectByName(name);
    // Lowered so the paintings' middles are at eye height (visual only: the collider was built
    // at load, but the frames are flat on the wall).
    const hanging = new THREE.Box3();
    frame.traverse((o) => o.isMesh && o.material.name === 'WaxPainting' && hanging.expandByObject(o));
    if (!hanging.isEmpty()) {
      const at = frame.getWorldPosition(new THREE.Vector3());
      at.y += floorY + hang - hanging.getCenter(new THREE.Vector3()).y;
      frame.position.copy(frame.parent.worldToLocal(at));
      frame.updateMatrixWorld(true);
    }
    const b = new THREE.Box3().setFromObject(frame).expandByScalar(frames.margin);
    // This row's covers, in a material of their own so they fade apart from the other row's.
    let cover = null;
    const coverMeshes = [];
    frame.traverse((o) => {
      if (!o.isMesh || o.material.name !== covers.material) return;
      // (clone() leaves out the shade zones' shader patch: carried over by hand)
      const { onBeforeCompile, customProgramCacheKey } = o.material;
      o.material = cover ??= Object.assign(o.material.clone(), { transparent: true, onBeforeCompile, customProgramCacheKey });
      coverMeshes.push(o);
    });
    const centre = b.getCenter(new THREE.Vector3());
    const hung = new THREE.Box3();
    frame.traverse((o) => o.isMesh && o.material.name === 'WaxPainting' && hung.expandByObject(o));
    const paintingsY = hung.isEmpty() ? centre.y : hung.getCenter(new THREE.Vector3()).y;
    const facing = Math.sign(middle.z - centre.z); // the frames hang on walls across z
    const z = facing > 0 ? b.min.z + frames.margin : b.max.z - frames.margin; // the wall, behind them
    // The light comes from high up, so its square on the wall reaches down far enough to light
    // the frames' bottom edges, standing out from it (no further: the frames cast no shadow),
    // and as far up again and out to the sides, so the margin round them is even.
    const from = new THREE.Vector3(centre.x, top, z + facing * frames.out);
    const front = facing > 0 ? b.max.z - frames.margin : b.min.z + frames.margin;
    const edge = b.min.y + frames.margin;
    const bottom = Math.min(b.min.y, from.y + ((z - from.z) / (front - from.z)) * (edge - from.y) - 0.05);
    const extra = b.min.y - bottom;
    const [left, right, ceil] = [b.min.x - extra, b.max.x + extra, b.max.y + extra];
    const rect = [[left, bottom], [right, bottom], [right, ceil], [left, ceil]].map(([x, y]) => new THREE.Vector3(x, y, z));
    const light = squareSpot(from, rect, frames);
    light.userData.intensity = 0;
    lights.push(light);
    return { light, x: centre.x, halfWidth: (b.max.x - b.min.x) / 2, z, paintingsY, level: 0, cover, coverMeshes, shown: true };
  });

  // `player`'s eyePull was set to the nearest row's paintings (disabled: the paintings are
  // hung at eye height instead).
  const update = (dt, player) => {
    const eye = player.position;
    const pull = null;
    for (const row of rows) {
      const d = Math.hypot(Math.max(0, Math.abs(eye.x - row.x) - row.halfWidth), eye.z - row.z);
      // const amount = 1 - THREE.MathUtils.smoothstep(d, align.near, align.far);
      // if (amount > (pull?.amount ?? 0)) pull = { height: row.paintingsY - eye.y, amount };
      const goal = 1 - THREE.MathUtils.smoothstep(d, frames.near, frames.far);
      row.level += (goal - row.level) * Math.min(1, dt * frames.ease);
      row.light.userData.intensity = frames.intensity * row.level;
      if (!row.cover) continue;
      if (d < covers.reveal) row.shown = false;
      else if (d > covers.hide) row.shown = true;
      const m = row.cover;
      m.opacity = THREE.MathUtils.clamp(m.opacity + (row.shown ? dt : -dt) / covers.fade, 0, 1);
      m.depthWrite = m.opacity === 1;
      for (const o of row.coverMeshes) o.visible = m.opacity > 0;
    }
    player.eyePull = pull;
  };
  return { lights, update };
}

async function start() {
  const isStart = levelName === 'start';
  // Before the levels, so the sounds download alongside them and are in by the title.
  const listener = new THREE.AudioListener();
  camera.add(listener);
  const resumeAudio = () => listener.context.state !== 'running' && listener.context.resume();
  addEventListener('pointerdown', resumeAudio);
  addEventListener('keydown', resumeAudio);
  const reverb = new Reverb(listener);
  const sfx = isStart ? new Sfx(listener, reverb) : null;
  const level = await loadLevel(`/levels/${levelName}.glb`, scene, (e) => {
    if (e.total) status.textContent = `Loading… ${Math.round((e.loaded / e.total) * 100)}%`;
  }, isMovingPart, isStart ? { world: 'start' } : {});
  const roomNames = isStart ? [...new Set([...Object.values(ROOMS).flatMap((r) => (typeof r === 'string' ? r : Object.values(r))), ...EXTRA_WORLDS])] : [];
  const rooms = await Promise.all(
    roomNames.map((name, i) =>
      loadLevel(`/levels/${name}.glb`, scene, null, undefined, { world: name, offset: new THREE.Vector3(ROOM_SPACING * (i + 1), ROOM_HEIGHT, 0) }),
    ),
  );
  // The reverb for where `p` (world space) is in `world` (see REVERB_ZONES).
  const worldRoots = Object.fromEntries([[isStart ? 'start' : levelName, level.root], ...rooms.map((r, i) => [roomNames[i], r.root])]);
  const local = new THREE.Vector3();
  const reverbSpace = (world, p) => {
    const z = REVERB_ZONES[world];
    if (!z) return null;
    if (z.all) return z.all;
    worldRoots[world].worldToLocal(local.copy(p));
    const inBox = ([x0, z0, x1, z1]) => local.x >= x0 && local.x <= x1 && local.z >= z0 && local.z <= z1;
    return z.zones.find(([, ...boxes]) => boxes.some(inBox))?.[0] ?? null;
  };

  const roomConcrete = {}; // by side
  const bare = {}; // by side
  const spaceMeshes = [];
  const tvScreens = [];
  let tvStatic = null;
  const finishes = {};
  let carpet = null;
  let starry = null;
  for (const room of rooms) {
    room.root.traverse((o) => {
      if (o.isMesh && o.material.name === CONCRETE) {
        const { side } = o.material;
        o.material = roomConcrete[side] ??= Object.assign(concreteMaterial(ROOM_CONCRETE_REPEAT), { side });
      }
      // Meshes with no material in Blender (the beds, the ramps) get glTF's default, which is
      // fully metallic, so they'd mirror the sky: matte white instead, as the walls.
      if (o.isMesh && o.material.name === '' && o.material.metalness === 1) {
        const { side } = o.material;
        o.material = bare[side] ??= new THREE.MeshStandardMaterial({ name: 'Bare', color: BARE_COLOUR, roughness: 0.85, side });
      }
    });
    const block = room.root.getObjectByName(WOOD[0]);
    if (block) {
      const arrows = [];
      if (ENGRAVE_ARROWS) {
        block.updateWorldMatrix(true, true);
        block.traverse((o) => {
          if (!o.isMesh || o.material.name !== ARROW_SIGN) return;
          const arrow = arrowOfSign(o, block);
          if (!arrow) return;
          arrows.push(arrow);
          o.visible = false;
        });
      }
      const wood = charredMaterial({ side: block.material.side, arrows });
      for (const name of WOOD) {
        const o = room.root.getObjectByName(name);
        if (o?.isMesh) o.material = wood;
      }
    }
    for (const frame of FRAME_FINISHES) {
      room.root.getObjectByName(frame.object)?.traverse((o) => {
        const { name, side } = o.material ?? {};
        if (o.isMesh && frame.materials.includes(name)) o.material = finishes[`${frame.finish}/${name}`] ??= Object.assign(FINISHES[frame.finish]({ side }), { name });
      });
    }
    for (const [name, { material, paintings }] of Object.entries(WAX_PAINTINGS)) {
      const rows = [];
      room.root.getObjectByName(name)?.traverse((o) => o.isMesh && o.material.name === material && rows.push(o));
      for (const row of rows) hangPaintings(row, paintings);
    }
    if (roomNames[rooms.indexOf(room)] === TV.room) room.root.traverse((o) => {
      if (!o.isMesh || o.material.name !== TV.material) return;
      for (let a = o; a && a !== room.root; a = a.parent) {
        if (a.name !== TV.object) continue;
        o.material = tvStatic ??= staticMaterial();
        o.castShadow = false;
        tvScreens.push(o);
        return;
      }
    });
    const hangers = room.root.getObjectByName(HANGERS.name);
    if (hangers?.isMesh) {
      hangers.material = new THREE.MeshStandardMaterial({ name: 'Hangers', color: 0xffffff, roughness: 0.5, emissive: 0xffffff, emissiveIntensity: HANGERS.glow });
      addStatic(hangers.material, { amount: HANGERS.static });
    }
    for (const name of CARPET) {
      const o = room.root.getObjectByName(name);
      if (!o?.isMesh) continue;
      if (!o.geometry.attributes.uv) carpetUvs(o);
      o.material = carpet ??= carpetMaterial();
      if (name in CARPET_GLOW) {
        o.material = o.material.clone();
        Object.assign(o.material, { emissive: new THREE.Color(0xffffff), emissiveMap: o.material.map, emissiveIntensity: CARPET_GLOW[name] });
      }
    }
    for (const name of SPACE) {
      const o = room.root.getObjectByName(name);
      if (!o?.isMesh) continue;
      o.material = starry ??= starsMaterial();
      o.castShadow = false;
      spaceMeshes.push(o);
    }
    const corridor = room.root.getObjectByName(SPACE_WINDOW.corridor);
    const win = room.root.getObjectByName(SPACE_WINDOW.window);
    if (corridor?.isMesh && win?.isMesh) {
      const mask = windowMask(corridor, win, starry ??= starsMaterial());
      scene.add(mask);
      spaceMeshes.push(mask);
    }
  }

  const player = new Player(camera, renderer.domElement, buildCollider([level, ...rooms]));
  if (level.spawn) player.spawnAt(level.spawn);

  let landed = false; // the drone comes in once the intro's drop is over

  let intro = null;
  let keypads = null;
  let floor = null;
  let floorReveal = 0;
  let setWorld;
  const fixtureGlows = []; // the spot fixtures' lenses and halos (see addSpotFixtures)
  // A studio's softboxes, for the keypads' steel and the lightbulb's glass to reflect.
  const roomEnv = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  for (const room of rooms) room.root.traverse((o) => {
    if (o.isMesh && o.material.name === SILVER.material) {
      Object.assign(o.material, { metalness: 1, envMap: roomEnv, envMapIntensity: SILVER.env });
      o.material.color.set(SILVER.colour);
    }
  });
  if (isStart) {
    let button, logo, ground;
    const sky = addSky();
    ({ button, logo, floor, ground } = dressStartArea(level.root, scene, sky));

    // Each world keeps its own sun and lights; the others' are switched off while it's drawn.
    const worldLights = { start: [addSun(level.root, 4096)] };
    rooms.forEach((room, i) => {
      worldLights[roomNames[i]] = [addSun(room.root, 2048)];
      room.root.traverse((o) => o.isLight && worldLights[roomNames[i]].push(o));
    });
    for (const [name, lights] of Object.entries(worldLights)) {
      for (const l of lights) l.userData.intensity = DARK.has(name) ? 0 : l.intensity;
    }
    const { bounce } = sky.userData;
    const bounceIntensity = bounce.intensity;
    setWorld = (world) => {
      for (const [name, lights] of Object.entries(worldLights)) {
        // Hidden, not just dimmed: a light at 0 still costs every pixel (and a sun its shadow
        // map), in every room. (Each room's own set of lights gets shaders of its own.)
        for (const l of lights) {
          l.visible = name === world;
          l.intensity = l.visible ? l.userData.intensity : 0;
        }
      }
      const dark = DARK.has(world);
      scene.environmentIntensity = dark ? DARK_SKY : SKY_LIGHT;
      bounce.intensity = dark ? 0 : bounceIntensity;
      ground.visible = !NO_GROUND.has(world);
    };
    setWorld.lights = worldLights;
    rooms.forEach((room, i) => {
      if (roomNames[i] === GALLERY.world) fixtureGlows.push(...addSpotFixtures(room.root));
      if (roomNames[i] === TRACK.world) fixtureGlows.push(...addRoomTrack(room.root));
      if (METAL_FLOORS[roomNames[i]]) metalFloor(room.root, 'Floor', METAL_FLOORS[roomNames[i]]); // (before the shade zones patch it)
      if (WORN_WALLS[roomNames[i]]) wallWear(room.root, WORN_WALLS[roomNames[i]]);
      const shade = SHADE[roomNames[i]];
      const ceiling = shade && room.root.getObjectByName(shade.under);
      const entrance = shade?.entrance && room.portals.find((p) => p.id.endsWith('Entrance'))?.mesh;
      const zone = ceiling && new THREE.Box3().setFromObject(ceiling);
      if (entrance) zone.union(new THREE.Box3().setFromObject(entrance));
      if (ceiling) applyShadeZones(room.root, [zone], shade.light);
      const black = BLACK_WALLS[roomNames[i]];
      const screen = black && room.root.getObjectByName(black.screen);
      if (screen) blackWall(screen, room.root.getObjectByName(black.under));
      const lightBox = room.root.getObjectByName(LIGHT_BOX);
      if (lightBox) {
        room.root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(lightBox);
        setLightBox(box);
        if (roomNames[i] === BULB_ROOM.world) applyShadeZones(room.root, [box], BULB_ROOM.light, BULB_ROOM.tint, { override: true });
        room.root.userData.lightBox = box;
        lightBox.removeFromParent();
      }
    });

    player.enabled = false;
    intro = new Intro({
      camera,
      dom: renderer.domElement,
      player,
      button,
      logo,
      onPress: () => {
        renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
        sfx.drop({ late: DROP_LATE });
      },
      onLanded: () => (landed = true),
      onDone: () => {
        intro = null;
        crosshair.hidden = false;
      },
    });
    crosshair.hidden = true;
    const title = intro;
    keypads = new KeypadSystem({
      root: level.root,
      camera,
      dom: renderer.domElement,
      player,
      envMap: roomEnv,
      codes: ROOMS,
      sfx,
      onOpen: (door, room) => portals.connect(`door${keypads.doors.indexOf(door)}`, `${roomBehind(door, room)}/Entrance`),
      onEnter: () => (crosshair.hidden = true),
      onLeave: () => (crosshair.hidden = false),
      // The return keypad: the player waits at the spawn while the camera rises to the title.
      onReturn: () => {
        for (const d of keypads.doors) d.close();
        player.spawnAt(level.spawn);
        landed = false;
        intro = title;
        intro.rise();
      },
    });
    player.blockers = keypads.blockers;
  } else {
    scene.add(new THREE.HemisphereLight(0xffffff, 0x222226, 0.6));
  }
  // After the suns, which turn shadows on for everything in a level: the cards only receive them.
  const cards = (await Promise.all([level, ...rooms].map((l) => addCards(l.root)))).filter(Boolean);
  const worldNames = [isStart ? 'start' : undefined, ...roomNames];
  const screens = (
    await Promise.all(
      [level, ...rooms].map((l, i) => {
        // (The cinema still copies the panels for its own screens, see movie.js.)
        const foyer = !FOYER_SCREENS && l.root.getObjectByName('CardMovie') && l.root.getObjectByName('CardScreens');
        if (!foyer) return addSentenceScreens(l, listener, worldNames[i]);
        foyer.visible = false;
        return null;
      }),
    )
  ).filter(Boolean);
  // The screens' area lights belong to their world, like its other lights.
  for (const s of screens) {
    for (const l of s.lights) {
      l.userData.intensity = l.intensity;
      setWorld?.lights[s.world]?.push(l);
    }
  }
  const movies = (await Promise.all([level, ...rooms].map((l, i) => addMovie(l, worldNames[i], listener, reverb)))).filter(Boolean);
  for (const m of movies) for (const l of m.lights) setWorld?.lights[m.world]?.push(l);
  for (const m of movies) player.blockers.push(...m.blockers);
  const bulbs = (await Promise.all([level, ...rooms].map((l, i) => addFlickeringBulb(l, listener, worldNames[i], roomEnv, { dark: BULB_DARK[worldNames[i]] ?? 1, reverb })))).filter(Boolean);
  for (const b of bulbs) setWorld?.lights[b.world]?.push(b.light);
  const tvLights = tvScreens.map(tvLight);
  for (const l of tvLights) setWorld?.lights[TV.room]?.push(l);
  const tvHiss = tvScreens.map((s) => addStaticHiss(s, listener));
  const galleryRoom = rooms[roomNames.indexOf(GALLERY.world)];
  const gallery = galleryRoom && addGallerySpots(galleryRoom.root);
  for (const l of gallery?.lights ?? []) setWorld?.lights[GALLERY.world]?.push(l);
  const bulbRoom = rooms[roomNames.indexOf(BULB_ROOM.world)]?.root;
  const dioramaLights = (bulbRoom?.userData.lightBox && addDioramaSpot(bulbRoom)) || [];
  for (const l of dioramaLights) setWorld?.lights[BULB_ROOM.world]?.push(l);
  // The glass cards, lit by a square spotlight from the ceiling on the wall round them.
  const glassRoom = rooms[roomNames.indexOf(GLASS_CARDS.world)]?.root;
  let shadeFrom = null;
  glassRoom?.getObjectByName('Room')?.traverse((o) => o.isMesh && o.material.onBeforeCompile && (shadeFrom ??= { onBeforeCompile: o.material.onBeforeCompile, customProgramCacheKey: o.material.customProgramCacheKey }));
  if (glassRoom) washRoom(glassRoom);
  const cardRows = [];
  let spacingPanel;
  const { leftWall, texts, spot: cardSpot } = GLASS_CARDS;
  const rows = GLASS_CARDS.layout === 'line' ? [
    { ...GLASS_CARDS, ...leftWall, texts: texts.slice(0, leftWall.count), spot: { ...cardSpot, lights: 1 } },
    { ...GLASS_CARDS, first: leftWall.count, texts: texts.slice(leftWall.count) },
  ] : [GLASS_CARDS];
  for (const config of rows) {
    const glassCards = glassRoom && addGlassCards(glassRoom, { ...config, fontTexts: texts, rail: TRACK.rail + glassRoom.position.y }, shadeFrom);
    if (!glassCards) continue;
    cardRows.push(glassCards);
    const { margin, out, intensity, lights } = config.spot;
    // Each light: from the ceiling, `out` in front of the middle of what it lights.
    const lightOf = []; // where each card's shadow is cast from
    const projectors = [];
    const spot = (shapes, index = 0) => {
      const corners = shapes.flat();
      const middle = corners.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(corners.length);
      const below = middle.clone().addScaledVector(glassCards.normal, out);
      const ceiling = new THREE.Raycaster(below, new THREE.Vector3(0, 1, 0)).intersectObject(glassRoom.getObjectByName('Room'), true)[0];
      const from = below.setY((ceiling?.point.y ?? middle.y + 4) - 0.05);
      const light = squareSpot(from, corners, { intensity }, shapes, projectors[index]);
      if (!projectors[index]) setWorld?.lights[GLASS_CARDS.world]?.push(light);
      projectors[index] = light;
      return from;
    };
    const aimRow = () => {
      lightOf.length = 0;
      const rects = glassCards.cardRects(margin);
      for (let i = 0; i < lights; i++) {
        const share = rects.slice(Math.round((i * rects.length) / lights), Math.round(((i + 1) * rects.length) / lights));
        const from = spot(share, i);
        // Each card's shadow as if from straight out in front of it at that light's height (from
        // the light itself, the end cards' would fall well to one side: a double, not a shadow).
        for (const r of share) lightOf.push(r.reduce((sum, c) => sum.add(c), new THREE.Vector3()).divideScalar(4).addScaledVector(glassCards.normal, out).setY(from.y));
      }
    };
    if (GLASS_CARDS.layout === 'line') aimRow();
    else {
      const from = spot([glassCards.wallRect(margin)]);
      for (const _ of GLASS_CARDS.texts) lightOf.push(from);
    }
    const shadows = glassCards.castShadows(lightOf, GLASS_CARDS.shadow);
    if (DEBUG_CARD_SPACING && !config.span && config.layout === 'line') {
      spacingPanel = debugCardSpacing(glassCards.row, config.texts.length, gap => {
        glassCards.row.setGap(gap, shadows);
        aimRow();
      });
    }
  }
  const downlights = rooms.map((r, i) => DOWNLIT.has(roomNames[i]) && Object.assign(addDownlights(r.root) ?? {}, { world: roomNames[i] })).filter((d) => d?.lights);
  for (const d of downlights) for (const l of d.lights) setWorld?.lights[d.world]?.push(l);
  const videos = [level, ...rooms].map((l, i) => addVideoScreen(l, worldNames[i])).filter(Boolean);
  const mirrors = [];
  const portals = new PortalSystem(renderer, scene, [...level.portals, ...rooms.flatMap((r) => r.portals), ...(keypads?.portalDefs ?? [])], {
    world: isStart ? 'start' : undefined,
    setWorld,
    beforeView: (cam, portal) => {
      for (const m of mirrors) if (m.box.containsPoint(portal.linked.frame.position)) m.capture(cam, portals, { nested: true });
    },
    // AO only on the view straight through a portal: the deeper, smaller views would
    // each cost a whole AO pass.
    afterView: (cam, target, level, scissor, portal) => level === 0 && ao.renderFactor(cam, scissor, portal),
  });
  const mirrorRoom = rooms[roomNames.indexOf(MIRROR.world)]?.root;
  if (mirrorRoom?.userData.lightBox) {
    const edge = new THREE.MeshStandardMaterial({ name: 'MirrorEdge', color: MIRROR.edge, metalness: 0.2, roughness: 0.25 });
    if (shadeFrom) Object.assign(edge, { onBeforeCompile: shadeFrom.onBeforeCompile, customProgramCacheKey: shadeFrom.customProgramCacheKey });
    const { height, depth, tint, panels } = MIRROR;
    for (const { from: [x, z], toward, width } of panels) {
      mirrors.push(new Mirror(renderer, scene, mirrorRoom, mirrorRoom.getObjectByName('Room'), { from: [x, height / 2, z], toward, width, height, depth, tint }, {
        edge, box: mirrorRoom.userData.lightBox, world: MIRROR.world, occlude: (cam, scissor, key) => ao.renderFactor(cam, scissor, key),
      }));
    }
    joinMirrors(...mirrors);
  }
  // Funnels into the slits, and into their exits (which show only the slit, see slitMask,
  // and lead to it: an exit's offset from its centre is kept on the far side).
  for (const [a, b] of LINKS) {
    const slit = portals.byId.get(a);
    const exit = portals.byId.get(b);
    if (!slit || !exit) continue;
    // Both rooms share a floor elevation. Match the opening heights so the
    // portal transform never puts the player above or below the other floor.
    exit.frame.position.y = slit.frame.position.y;
    exit.frame.updateMatrixWorld(true);
    exit.plane.setFromNormalAndCoplanarPoint(exit.normal, exit.frame.position);
    portals.connect(slit, exit);
    player.addFunnel(slit.frame, slit.width, slit.height, { face: SLIT_FACE, stand: SLIT_DEPTH + player.radius + 0.01 });
    if (b in SLIT_MASKED) player.addFunnel(exit.frame, slit.width, slit.height, { face: exit.width / 2 });
  }
  for (const [id, kind] of Object.entries(SLIT_MASKED)) {
    const exit = portals.byId.get(id);
    const slit = exit?.linked;
    if (!slit) continue;
    const outline = { id, frame: exit.frame, width: exit.width, height: exit.height }; // before it narrows
    const mask = (material) => slitMask(outline, slit, material);
    exit.resize(slit.width, slit.height); // only the slit shows the way back, even up close
    if (kind === 'space') {
      const panel = mask(starry ??= starsMaterial());
      spaceMeshes.push(panel);
    } else {
      const room = rooms[roomNames.indexOf(id.split('/')[0])];
      let wall = null;
      room?.root.traverse((o) => o.isMesh && o.material.name === WALL_MATERIAL && (wall ??= o.material));
      const panel = mask(wall ?? new THREE.MeshStandardMaterial({ color: 0xe7e7e7 }));
      panel.receiveShadow = true;
    }
  }
  const box = worldRoots[BULB_ROOM.world]?.getObjectByName(BULB_ROOM.spot.object);
  debugFrameColour();
  if (DEBUG_DIORAMA_HEIGHT && box) debugDioramaHeight(box, [level, ...rooms], player, portals);
  const doorPortals = keypads?.doors.map((_, i) => portals.byId.get(`door${i}`)) ?? [];

  // After the intro (or after Esc), clicking the scene captures the mouse again.
  renderer.domElement.addEventListener('click', () => {
    if (!intro && !keypads?.busy && document.pointerLockElement !== renderer.domElement) {
      renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
    }
  });

  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    portals.setSize();
    for (const m of mirrors) m.setSize();
    ao.setSize();
    bloom.setSize();
    intro?.resize();
  });

  const ao = new AmbientOcclusion(renderer, scene, camera);
  // Card text too: its letter quads are solid in the AO's normal pass and would come out as black bars.
  ao.hidden = [...portals.screens, ...cards.map((c) => c.getObjectByName('CardText')), ...screens.flatMap((s) => s.meshes), ...movies.flatMap((m) => m.meshes), ...bulbs.flatMap((b) => b.meshes), ...videos.flatMap((v) => v.meshes), ...downlights.flatMap((d) => d.meshes), ...fixtureGlows, ...spaceMeshes, ...tvScreens];
  const bloom = new Bloom(renderer, scene, camera);
  if (keypads) bloom.add(keypads.glowMeshes);
  for (const b of bulbs) bloom.add(b.glows);
  for (const m of movies) bloom.add(m.glows);
  for (const d of downlights) bloom.add(d.glows);
  // (Before the warm-up, so the cube's shader with its probe is compiled with the rest.)
  const cubeObject = galleryRoom?.root.getObjectByName(CUBE_PROBE.object);
  const plinth = galleryRoom?.root.getObjectByName(PLINTH_GLASS.object);
  const plinthGlass = plinth && glassPlinth(plinth);
  const cubeProbe = cubeObject && reflectionProbe(cubeObject, { intensity: CUBE_PROBE.intensity, size: CUBE_PROBE.size, hide: plinthGlass ? [plinthGlass.group] : [], cover: portals.screens, coverColour: CUBE_PROBE.door, room: galleryRoom.root, through: setWorld && { portals: portals.portals, setWorld, world: GALLERY.world } });
  if (plinthGlass) {
    ao.hidden.push(...plinthGlass.meshes); // see-through: no AO smudged on it
    if (cubeProbe?.walls) for (const m of plinthGlass.materials) boxProject(m, cubeProbe.walls, cubeProbe.centre);
  }
  for (const glassCards of cardRows) ao.hidden.push(...glassCards.meshes); // see-through, like the plinth
  let probeAge = Infinity;
  const updateCubeProbe = () => {
    setWorld?.(GALLERY.world);
    cubeProbe.update(renderer, scene);
    setWorld?.(portals.world);
    for (const m of plinthGlass?.materials ?? []) {
      const envMap = cubeProbe.materials[0]?.envMap ?? null;
      if (m.envMap === envMap) continue;
      m.envMap = envMap;
      m.needsUpdate = true;
    }
    probeAge = 0;
  };
  for (const m of cubeProbe?.materials ?? []) Object.assign(m, { roughness: CUBE_PROBE.roughness }).color.setScalar(CUBE_PROBE.colour);
  // The video wall, live in the cube's face that looks at it (the probe only catches a frame every so often).
  const galleryVideo = videos.find((v) => v.world === GALLERY.world);
  if (galleryVideo) for (const m of cubeProbe?.materials ?? []) cubeProbe.screen = reflectScreen(m, galleryVideo.meshes[0], galleryVideo.texture);
  if (cubeProbe) updateCubeProbe();
  await warmUp(portals, ao, bloom, setWorld);
  overlay.classList.add('hidden');

  const clock = new THREE.Clock();
  const prevEye = new THREE.Vector3();
  const eye = new THREE.Vector3();

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    setStaticTime(clock.elapsedTime);
    gallery?.update(dt, player);
    // The glow flickers with the static's frames (30 a second).
    const tvFrame = Math.floor(clock.elapsedTime * 30);
    for (const l of tvLights) {
      if (l.userData.frame === tvFrame) continue;
      l.userData.frame = tvFrame;
      l.userData.intensity = TV_LIGHT.intensity * (1 - TV_LIGHT.flicker * Math.random());
    }
    if (spacingPanel) spacingPanel.hidden = portals.world !== GLASS_CARDS.world;
    player.maxEye = MAX_EYE[portals.world] ?? 3;
    player.eyeTarget = Math.min(EYE_HEIGHTS[portals.world] ?? EYE_HEIGHT, player.maxEye);
    player.getEye(prevEye);
    player.update(dt);
    reverb.set(reverbSpace(portals.world, player.getEye(eye)));
    if (sfx) {
      // Horizontal speed this frame, before any portal moves the player.
      const speed = Math.hypot(player.getEye(eye).x - prevEye.x, eye.z - prevEye.z) / dt;
      sfx.footsteps(dt, (player.enabled || player.steer) && player.onGround && speed > 0.1, speed / player.walkSpeed);
    }
    const cutscene = intro?.update(dt);
    // The floor stays black (part of the logo) until the camera is down in the corridor,
    // and goes black again on the way back up.
    if (floor) {
      const s = intro?.state;
      if (s === 'return' || s === 'rise') floorReveal = Math.max(floorReveal - dt / FLOOR_FADE, 0);
      else if (s !== 'title' && s !== 'drop') floorReveal = Math.min(floorReveal + dt / FLOOR_FADE, 1);
      floor.setReveal(floorReveal);
    }
    // A door's portal only needs drawing once the door has started to open.
    keypads?.doors.forEach((d, i) => (doorPortals[i].active = d.state !== 'closed'));
    if (!keypads?.update(dt, portals.world === 'start') && !cutscene) {
      portals.handleTraversal(player, prevEye, player.getEye(eye));
      player.updateCamera();
      // (The intro's drop narrows it, and can leave it so.)
      if (camera.fov !== PLAY_FOV) {
        camera.fov = PLAY_FOV;
        camera.updateProjectionMatrix();
      }
    }

    for (const s of screens) s.update(dt, portals.world === s.world);
    for (const m of movies) m.update(dt, portals.world === m.world, player);
    for (const b of bulbs) b.update(dt, portals.world === b.world);
    for (const v of videos) v.update(dt, portals.world === v.world);
    for (const h of tvHiss) h.update(portals.world === TV.room);
    sfx?.setDrone(landed && portals.world === 'start');
    probeAge += dt;
    if (cubeProbe && portals.world === GALLERY.world && probeAge > CUBE_PROBE.every) updateCubeProbe();
    renderer.shadowMap.needsUpdate = true;
    ao.strength = intro ? intro.aoStrength : 1;
    for (const m of mirrors) {
      if (portals.world !== m.world || !m.box.containsPoint(camera.position)) continue;
      camera.updateMatrixWorld();
      m.capture(camera, portals);
    }
    portals.render(scene, camera);
    renderer.render(scene, camera);
    ao.render();
    bloom.render(false, movies.some((m) => m.world === portals.world) ? MOVIE_BLOOM : undefined);
  });

  // DEBUG (remove before the final version): 5 / 6 skip the intro and put the player in
  // room 5555 left / right, just inside its entrance, with the door behind them open.
  const DEBUG_ROOMS = { Digit5: 'room5555-left', Digit6: 'room5555-right', Numpad5: 'room5555-left', Numpad6: 'room5555-right' };
  addEventListener('keydown', (e) => {
    const room = DEBUG_ROOMS[e.code];
    const entrance = room && portals.byId.get(`${room}/Entrance`);
    if (!entrance || keypads?.busy) return;
    intro?.skip();
    const door = keypads?.doors.find((d) => roomBehind(d, ROOMS[5555]) === room);
    if (door) {
      door.open();
      keypads.onOpen(door, ROOMS[5555]);
    }
    const c = entrance.frame.getWorldPosition(new THREE.Vector3());
    player.position.copy(c).addScaledVector(entrance.normal, 1.5).setY(c.y - entrance.height / 2);
    player.velocity.set(0, 0, 0);
    player.yaw = Math.atan2(-entrance.normal.x, -entrance.normal.z);
    player.pitch = 0;
    portals.world = room;
    setWorld?.(room);
    renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
  });

  if (import.meta.env.DEV) window.__mt = { cubeProbe, THREE, scene, camera, player, portals, renderer, ao, bloom, movies, intro: () => intro, keypads: () => keypads, setWorld: (w) => setWorld?.(w), sfx, reverb };
}

// Compiles every shader and allocates every render target the game can need while still
// loading, so nothing hitches the first time a door opens onto a portal or you walk into a
// room. Portal views are clipped at the exit, a separate variant of every shader, and the
// AO and bloom draw the scene with their own override materials.
async function warmUp(portals, ao, bloom, setWorld) {
  // Each world has its own lights (the others' are hidden, see setWorld), so shaders of its own:
  // all compiled now, rather than in the middle of a portal view.
  for (const world of setWorld ? Object.keys(setWorld.lights) : [undefined]) {
    setWorld?.(world);
    await warmWorld(portals, ao, bloom);
  }
  setWorld?.(portals.world);
  for (const target of [portals.scratch, ...portals.portals.map((p) => p.target)]) {
    renderer.setRenderTarget(target);
    renderer.clear();
  }
  renderer.setRenderTarget(null);
  bloom.render(true);
}

async function warmWorld(portals, ao, bloom) {
  const overrides = new THREE.Scene();
  for (const m of [ao.pass.normalMaterial, bloom.black]) overrides.add(new THREE.Mesh(new THREE.BoxGeometry(), m));
  const compiling = [];
  for (const planes of [[], [new THREE.Plane()]]) {
    renderer.clippingPlanes = planes;
    compiling.push(renderer.compileAsync(scene, camera), renderer.compileAsync(overrides, camera, scene));
  }
  renderer.clippingPlanes = [];
  await Promise.all(compiling);

  // compileAsync misses the variants a portal view needs (drawn into a target, so linear
  // output and no tone mapping, under a clip plane, then AO under the same plane), so draw
  // one for real, with culling off so every room's textures and buffers are uploaded too.
  const culled = [];
  scene.traverse((o) => o.frustumCulled && culled.push(o));
  for (const o of culled) o.frustumCulled = false;
  renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e6)];
  renderer.setRenderTarget(portals.scratch);
  renderer.render(scene, camera);
  ao.renderFactor(camera, null, portals.portals[0]);
  renderer.clippingPlanes = [];
  for (const o of culled) o.frustumCulled = true;
}

start().catch((err) => {
  console.error(err);
  status.textContent = 'Failed to load.';
});
