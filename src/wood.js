import * as THREE from 'three';

// Procedural wood: the grain is worked out from the position inside a block of wood (an
// object's local space), not from UVs, so it lines up across parts and needs no unwrapping.
// The grain runs horizontally along each side (along x on the faces facing z, along z on
// those facing x), like boards: growth rings around a heart well off below one side (they
// show as long, gently wavering bands, like flat-sawn boards), fine fibres along the grain,
// and some slow blotchiness, all from value noise. The same grain bumps the surface: the
// harder latewood stands a little proud of the earlywood and the fibres are fine grooves.

const GRAIN = /* glsl */ `
uniform vec3 woodEarly;
uniform vec3 woodLate;
uniform float woodRings;
uniform vec3 woodHeart;
uniform vec3 woodCentre;
uniform vec3 woodHalf;
uniform float woodBump;
varying vec3 vWood;
varying vec3 vWoodNormal;
float woodHeight; // set by woodAt

float woodHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1) * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float woodNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(woodHash(i), woodHash(i + vec3(1, 0, 0)), f.x), mix(woodHash(i + vec3(0, 1, 0)), woodHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(woodHash(i + vec3(0, 0, 1)), woodHash(i + vec3(1, 0, 1)), f.x), mix(woodHash(i + vec3(0, 1, 1)), woodHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float woodFbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * woodNoise(p);
    p *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
// Colour (linear) and roughness at p; the grain runs along x.
vec4 woodAt(vec3 p) {
  vec3 q = p - woodHeart;
  q.yz += (woodFbm(q * vec3(0.4, 1.2, 1.2)) - 0.5) * 0.12; // the log isn't quite straight
  float r = length(q.yz) * woodRings + woodFbm(q * vec3(0.3, 4.0, 4.0)) * 0.7;
  float ring = fract(r);
  // Each year's ring: pale earlywood darkening into latewood, then a sharp edge.
  float late = smoothstep(0.55, 0.97, ring) * (1.0 - smoothstep(0.97, 1.0, ring));
  float fibre = woodNoise(q * vec3(2.0, 160.0, 160.0));
  // Fibres finer than a pixel or so would only shimmer as bumps: they fade out with distance.
  float fibreBump = 1.0 - smoothstep(0.4, 1.2, length(fwidth(q.yz * 160.0)));
  woodHeight = late + (fibre - 0.5) * 0.45 * fibreBump;
  float year = woodHash(vec3(floor(r), 3.1, 7.7));
  vec3 colour = mix(woodEarly, woodLate, clamp(late * 0.85 + fibre * 0.2, 0.0, 1.0));
  colour *= (0.88 + 0.24 * year) * (0.8 + 0.4 * woodFbm(q * vec3(0.4, 2.5, 2.5)));
  return vec4(colour, mix(0.55, 0.75, late));
}
// The grain along whichever horizontal axis lies in the face; flat faces (the top, a slit's
// top and bottom) take that of the nearest side.
vec4 woodBoard() {
  vec3 p = vWood - woodCentre;
  vec3 n = abs(vWoodNormal);
  bool xSide = n.y > max(n.x, n.z) ? abs(p.x) / woodHalf.x > abs(p.z) / woodHalf.z : n.x > n.z;
  return woodAt(xSide ? p.zyx : p);
}
// The normal tilted by woodHeight's slope across the screen (as three's bump map does).
vec3 woodBumped(vec3 surfPos, vec3 n) {
  vec3 dpx = dFdx(surfPos);
  vec3 dpy = dFdy(surfPos);
  vec3 r1 = cross(dpy, n);
  vec3 r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dFdx(woodHeight) * r1 + dFdy(woodHeight) * r2);
  return normalize(abs(det) * n - woodBump * grad);
}
`;

const linear = (hex) => new THREE.Color(hex); // three converts sRGB hex to linear

// `space`: the object whose local space is the block of wood (pass the same one for parts
// that should share a grain). `heart`: where the log's centre line passes, from the
// middle of `space`'s mesh (x is along the grain, y up, z the depth into the face).
export function woodMaterial({
  space,
  side = THREE.FrontSide,
  early = 0xb08458,
  late = 0x6b4426,
  rings = 14, // per unit (of `space`)
  heart = new THREE.Vector3(0, -3, -2.5),
  bump = 0.001, // how deep the grain is (world units, roughly)
} = {}) {
  const material = new THREE.MeshStandardMaterial({ side, roughness: 1, metalness: 0 });
  material.name = 'ProceduralWood';
  space.updateWorldMatrix(true, false);
  space.geometry.computeBoundingBox();
  const uniforms = {
    woodSpace: { value: space.matrixWorld.clone().invert() },
    woodEarly: { value: linear(early) },
    woodLate: { value: linear(late) },
    woodRings: { value: rings },
    woodHeart: { value: heart },
    woodCentre: { value: space.geometry.boundingBox.getCenter(new THREE.Vector3()) },
    woodHalf: { value: space.geometry.boundingBox.getSize(new THREE.Vector3()).multiplyScalar(0.5) },
    woodBump: { value: bump },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 woodSpace;\nvarying vec3 vWood;\nvarying vec3 vWoodNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWood = (woodSpace * modelMatrix * vec4(transformed, 1.0)).xyz;\nvWoodNormal = normalize(mat3(woodSpace * modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GRAIN}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec4 wood = woodBoard();\ndiffuseColor.rgb *= wood.rgb;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= wood.a;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = woodBumped(-vViewPosition, normal);');
  };
  material.customProgramCacheKey = () => 'procedural-wood';
  return material;
}

// Stained quarter-sawn oak (room 5555's frames, after a photo of the real ones): boards
// laid flat, one above another, each showing the growth rings edge-on as fine straight lines
// along it, with the oak's ray fleck rippling along them in patches, faint lighter flakes outlined
// darker. All in world space (a metre is a metre), so separate pieces don't line up like one
// block.
const OAK = /* glsl */ `
uniform vec3 oakDark;
uniform vec3 oakMid;
uniform vec3 oakLight;
uniform float oakBoard;
uniform float oakBump;
varying vec3 vOak;
varying vec3 vOakNormal;
float oakHeight; // set by oakAt

float oakHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1) * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float oakNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(oakHash(i), oakHash(i + vec3(1, 0, 0)), f.x), mix(oakHash(i + vec3(0, 1, 0)), oakHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(oakHash(i + vec3(0, 0, 1)), oakHash(i + vec3(1, 0, 1)), f.x), mix(oakHash(i + vec3(0, 1, 1)), oakHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float oakFbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * oakNoise(p);
    p *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
// Colour (linear) and roughness at g: x across the grain, y along it (m).
vec4 oakAt(vec2 g) {
  float board = floor(g.x / oakBoard);
  float bh = oakHash(vec3(board, 1.3, 2.7));
  // The rings, edge on: crisp lines along the grain (each year's latewood, a few mm apart,
  // some years darker), wavering a little, with the oak's pores as short dark ticks along
  // them. Lines, not stretched noise, which would smear. Each blurs to its average where it
  // would be finer than a pixel.
  float x = g.x + (oakFbm(vec3(g.x * 4.0, g.y * 0.7, bh * 10.0)) - 0.5) * 0.03;
  float r = x * 100.0 + oakFbm(vec3(x * 8.0, g.y * 1.5, bh * 20.0)) * 5.0;
  float year = oakHash(vec3(floor(r), bh * 13.0, 5.1));
  float wide = oakHash(vec3(floor(r), bh * 7.0, 9.3));
  float ring = smoothstep(mix(0.4, 0.85, wide), 0.92, fract(r)) * (1.0 - smoothstep(0.92, 1.0, fract(r)));
  ring *= 0.3 + 0.7 * year;
  ring = mix(ring, 0.18, smoothstep(0.3, 0.8, fwidth(r)));
  float pore = smoothstep(0.7, 0.9, oakNoise(vec3(x * 900.0, g.y * 60.0, bh * 40.0)));
  pore *= 1.0 - smoothstep(0.3, 0.8, fwidth(x * 900.0));
  // Ray fleck: the contours of a field that changes faster across the grain than along,
  // so they lie along it as thin wavy lines round faintly lighter flakes; in patches.
  float f = oakFbm(vec3(g.x * 26.0, g.y * 9.0, bh * 30.0 + 5.0)) * 5.0;
  float band = fract(f);
  float edge = 1.0 - smoothstep(0.0, max(0.09, fwidth(f) * 1.5), min(band, 1.0 - band));
  edge *= 1.0 - smoothstep(0.5, 1.0, fwidth(f)); // too fine to see: gone
  float patches = smoothstep(0.4, 0.62, oakFbm(vec3(g.x * 6.0, g.y * 3.0, bh * 7.0)));
  float flake = smoothstep(0.3, 0.7, band) * patches;
  oakHeight = ring * 0.4 + flake * 0.15 - edge * patches * 0.15 - pore * 0.3;
  vec3 colour = mix(oakMid, oakDark, 0.22 + ring * 0.7 + pore * 0.3);
  colour = mix(colour, oakLight, flake * 0.2);
  colour = mix(colour, oakDark, edge * patches * 0.25);
  colour *= (0.85 + 0.3 * bh) * (0.85 + 0.3 * oakFbm(vec3(g.x * 2.0, g.y * 0.4, 3.0)));
  return vec4(colour, mix(0.5, 0.62, ring) - flake * 0.08);
}
// The grain runs horizontally along the sides; on the faces looking up or down, along x.
vec4 oakBoardAt() {
  vec3 n = abs(vOakNormal);
  vec2 g = n.y > max(n.x, n.z) ? vOak.zx : vec2(vOak.y, n.x > n.z ? vOak.z : vOak.x);
  return oakAt(g);
}
vec3 oakBumped(vec3 surfPos, vec3 n) {
  vec3 dpx = dFdx(surfPos);
  vec3 dpy = dFdy(surfPos);
  vec3 r1 = cross(dpy, n);
  vec3 r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dFdx(oakHeight) * r1 + dFdy(oakHeight) * r2);
  return normalize(abs(det) * n - oakBump * grad);
}
`;

export function oakMaterial({
  side = THREE.FrontSide,
  dark = 0x24160b,
  mid = 0x4a3020,
  light = 0x6e4e30,
  board = 0.16, // m, how wide the boards are
  bump = 0.0006,
} = {}) {
  const material = new THREE.MeshStandardMaterial({ side, roughness: 1, metalness: 0 });
  material.name = 'Oak';
  const uniforms = {
    oakDark: { value: linear(dark) },
    oakMid: { value: linear(mid) },
    oakLight: { value: linear(light) },
    oakBoard: { value: board },
    oakBump: { value: bump },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOak;\nvarying vec3 vOakNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOak = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvOakNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${OAK}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec4 oak = oakBoardAt();\ndiffuseColor.rgb *= oak.rgb;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= oak.a;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = oakBumped(-vViewPosition, normal);');
  };
  material.customProgramCacheKey = () => 'quarter-sawn-oak';
  return material;
}

// Shou sugi ban (the diorama, after a photo): boards charred black, the char split into
// "alligator" scales, longer along the grain than across, by deep dark cracks. The scales
// bulge a little and catch a dull silvery sheen; the cracks are matte. Boards are laid flat,
// one above another, with a dark seam between. In world space (a metre is a metre).
const CHAR = /* glsl */ `
uniform vec3 charDeep;
uniform vec3 charBlack;
uniform vec3 charSheen;
uniform float charBoard;
uniform vec2 charScale;
uniform float charBump;
varying vec3 vChar;
varying vec3 vCharNormal;
float charHeight; // set by charAt

float charHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1) * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
vec2 charHash2(vec2 p, float s) {
  return vec2(charHash(vec3(p, s)), charHash(vec3(p.yx + 7.3, s + 3.1)));
}
float charNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(charHash(i), charHash(i + vec3(1, 0, 0)), f.x), mix(charHash(i + vec3(0, 1, 0)), charHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(charHash(i + vec3(0, 0, 1)), charHash(i + vec3(1, 0, 1)), f.x), mix(charHash(i + vec3(0, 1, 1)), charHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float charFbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * charNoise(p);
    p *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
// Cells round jittered points: (distance to the nearest, to the next nearest, the nearest's id).
vec4 charCells(vec2 p, float seed) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  vec2 id = vec2(0.0);
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(x, y);
      vec2 r = o + 0.1 + 0.8 * charHash2(i + o, seed) - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; id = i + o; }
      else if (d < d2) d2 = d;
    }
  return vec4(sqrt(d1), sqrt(d2), id);
}
// The char's scales: cells stretched along the grain at c (in scales), split here and there
// by cracks. (crack, dome, the scale's own hash, how split it is here.)
vec4 charScales(vec2 c, float seed, float splitLo) {
  c += (vec2(charFbm(vec3(c * 0.35, seed * 9.0)), charFbm(vec3(c * 0.35 + 5.2, seed * 9.0))) - 0.5) * vec2(0.9, 0.5);
  vec4 cell = charCells(c, seed * 31.0);
  float gap = cell.y - cell.x; // 0 on a crack
  float aa = fwidth(gap);
  // Not every edge has split: the cracks come and go along their length and vary in width,
  // so they read as a crazed, broken surface rather than a net of cells.
  float split = smoothstep(splitLo, splitLo + 0.3, charFbm(vec3(c * vec2(0.6, 1.2), seed * 17.0)));
  float crackWidth = (0.02 + 0.08 * charNoise(vec3(c * 0.8, 2.0))) * split;
  float crack = (1.0 - smoothstep(crackWidth, crackWidth + max(0.04, aa * 1.5), gap)) * split;
  crack *= 1.0 - smoothstep(0.3, 0.9, aa); // too fine to see: gone
  float dome = 1.0 - smoothstep(0.0, 0.8, cell.x);
  return vec4(crack, dome, charHash(vec3(cell.zw, seed * 5.0)), split);
}
// Where on the boards p is: x across the grain, y along it (m).
vec2 charG(vec3 p) {
  vec3 n = abs(vCharNormal);
  return n.y > max(n.x, n.z) ? p.zx : vec2(p.y, n.x > n.z ? p.z : p.x);
}
#if CHAR_ARROWS > 0
#define CHAR_CUT 0.009 // how deep the arrows are cut (m)
uniform vec3 charArrowAt[CHAR_ARROWS]; // centre
uniform vec3 charArrowOut[CHAR_ARROWS]; // the face's normal
uniform vec4 charArrowDir[CHAR_ARROWS]; // the way it points; w its length
#endif
// Colour (linear) and roughness at g: x across the grain, y along it (m).
vec4 charAt(vec2 g) {
  // Continuous wood keeps one grain pattern across the whole surface.
  float board = CHAR_CONTINUOUS ? 0.0 : floor(g.x / charBoard);
  float bh = charHash(vec3(board, 4.1, 1.9));
  // Every board burnt its own way (as in the photo): fine tight scales on one, big blocky ones
  // on the next, longer or squarer, more or less cracked, greyer or blacker.
  float freq = mix(0.6, 1.8, charHash(vec3(board, 8.3, 2.6)));
  float stretch = mix(0.65, 1.6, charHash(vec3(board, 1.7, 6.4)));
  float splitLo = mix(0.2, 0.52, charHash(vec3(board, 5.9, 3.3)));
  float gritty = charHash(vec3(board, 3.4, 7.2));
  float tone = charHash(vec3(board, 6.6, 0.8));
  // Keep the darker boards intact and soften the brightest charcoal and sheen.
  tone -= 0.45 * max(tone - 0.45, 0.0);
  float across = fract(g.x / charBoard);
  float edge = min(across, 1.0 - across) * charBoard; // to the nearest seam
  float seam = 1.0 - smoothstep(0.003, 0.003 + max(0.003, fwidth(edge) * 1.5), edge); // a gap ~1 cm across
  float lip = smoothstep(0.04, 0.0, across); // each board's lower edge in the shadow of the one above (~1.5 cm)
  if (CHAR_CONTINUOUS) {
    seam = 0.0;
    lip = 0.0;
  }
  // The figure: here and there the growth rings show, as the arches of a flat-sawn board
  // (a cathedral) or round a knot, and the char follows them, cracking along the rings.
  float seg = floor(g.y / 1.2);
  float kind = charHash(vec3(board, seg, 1.3));
#if CHAR_ARROWS > 0
  // None round an arrow, to keep it clear.
  for (int i = 0; i < CHAR_ARROWS; i++) {
    vec2 ga = charG(charArrowAt[i]);
    if (floor(ga.x / charBoard) == board && abs(ga.y - (seg + 0.5) * 1.2) < 1.2 + charArrowDir[i].w) kind = 0.0;
  }
#endif
  float fx = charHash(vec3(board, seg, 3.7));
  // Centre figures so they fade out before the coordinate wraps.
  float u = (across - (CHAR_CONTINUOUS ? 0.5 : mix(0.3, 0.7, fx))) * charBoard;
  float v = (g.y - (seg + mix(0.35, 0.65, charHash(vec3(board, seg, 6.1)))) * 1.2) * (charHash(vec3(board, seg, 8.8)) > 0.5 ? 1.0 : -1.0);
  float rr, figure;
  if (kind > 0.75) { // a knot
    rr = length(vec2(u, v / 2.2));
    figure = 1.0 - smoothstep(0.09, 0.15, rr);
  } else { // a cathedral; on the plainer boards none
    rr = length(vec2(u, max(v, 0.0) / mix(4.0, 7.0, fx)));
    figure = (1.0 - smoothstep(0.12, 0.17, rr)) * (1.0 - smoothstep(0.25, 0.5, -v)) * step(0.35, kind);
  }
  rr += (charFbm(vec3(u * 25.0, v * 8.0, bh * 4.0)) - 0.5) * 0.012;
  float knot = kind > 0.75 ? 1.0 - smoothstep(0.015, 0.025, rr) : 0.0;
  float ring = rr / 0.011;
  float ringLine = 1.0 - smoothstep(0.0, max(0.12, fwidth(ring) * 1.5), min(fract(ring), 1.0 - fract(ring)));
  ringLine *= smoothstep(0.35, 0.6, charNoise(vec3(u * 40.0, v * 15.0, floor(ring)))) * figure;
  ringLine *= 1.0 - smoothstep(0.3, 0.8, fwidth(ring));
  // The scales, their rows bent round the rings inside the figure; in patches a finer second
  // crop of them, so a board's scales aren't all one size either.
  float a = g.x + ((u < 0.0 ? -rr : rr) - u) * figure * 0.85; // off the figure (and below an arch) rr is |u|: no bend
  vec2 c = vec2(g.y / (charScale.x * stretch), a / charScale.y) * freq;
  vec4 s1 = charScales(c, bh, splitLo);
  vec4 s2 = charScales(c * vec2(1.6, 1.9) + 3.1, bh + 0.37, splitLo - 0.08);
  float fine = smoothstep(0.42, 0.62, charFbm(vec3(g.y * 1.2, g.x * 5.0, bh * 21.0)));
  vec4 s = mix(s1, s2, fine);
  float crack = max(s.x, ringLine * 0.9);
  float dome = s.y;
  float scale = s.z;
  float split = s.w;
  // Fine fibre along the grain on the scales' faces, and the char's own powdery grit.
  float fibre = charNoise(vec3(g.y * 30.0, g.x * 900.0, bh * 11.0));
  fibre *= 1.0 - smoothstep(0.3, 1.0, fwidth(g.x * 900.0));
  float grit = charNoise(vec3(g * 400.0, bh * 13.0));
  grit = mix(grit, 0.5, smoothstep(0.3, 1.0, fwidth(g.x * 400.0)));
  float ash = smoothstep(0.45, 0.8, charFbm(vec3(g.y * 3.0, g.x * 8.0, bh * 6.0))) * gritty; // greyer, mottled patches
  charHeight = dome * 0.35 * split + fibre * 0.15 + grit * 0.1 - crack - seam * 1.4 + (CHAR_CONTINUOUS ? 0.0 : across * 0.1) - knot * 0.3;
  // Almost all charcoal: only a faint lift on some scales' crowns and a little grit.
  vec3 colour = mix(charBlack, charSheen, scale * dome * split * mix(0.3, 0.65, tone) + grit * (0.1 + 0.25 * ash));
  colour = mix(colour, charDeep, max(max(crack, seam), knot * 0.8));
  colour *= (0.85 + 0.3 * charFbm(vec3(g.x * 1.5, g.y * 0.5, bh * 3.0))) * (1.0 - 0.3 * lip) * (0.85 + 0.3 * tone);
  float rough = mix(0.5 + 0.25 * scale - 0.15 * dome * split + 0.1 * grit + 0.15 * ash, 1.0, max(crack, seam));
  return vec4(colour, rough + 0.35 * max(0.65 - rough, 0.0));
}
#if CHAR_ARROWS > 0
// Signed distance (m) to an arrow pointing along +s, l long, centred on the origin.
float charArrowShape(vec2 q, float l) {
  float head = 0.17, halfHead = 0.1, halfShaft = 0.032;
  float tip = l * 0.5, base = tip - head;
  // The shaft: from the tail to the head's base.
  vec2 sq = vec2(abs(q.x - (base - tip) * 0.5) - (base + tip) * 0.5, abs(q.y) - halfShaft);
  float shaft = length(max(sq, 0.0)) + min(max(sq.x, sq.y), 0.0);
  // The head: a triangle from its base to the tip.
  vec2 e = normalize(vec2(halfHead, head));
  float tri = max(base - q.x, dot(vec2(q.x - tip, abs(q.y)), e));
  return min(shaft, tri);
}
#endif
vec4 charBoardAt() {
  vec3 p = vChar;
#if CHAR_ARROWS > 0
  // The arrows cut into the char, a centimetre or so deep. Not modelled: looking into the
  // cut, the eye's ray is followed down to its floor (so the floor shifts against the face as
  // you move), or, if it meets the side first, that's what shows: a wall, lit where it faces
  // up into the light and dark where it faces down. The upper edge shades the floor below it.
  // Floor and walls are the same char, the floor black.
  float floorShade = -1.0; // -1: on the face; else on the floor, this bright
  float wallLight = -1.0; // -1: not on a wall; else how much it faces the light
  for (int i = 0; i < CHAR_ARROWS; i++) {
    vec3 n = charArrowOut[i];
    vec3 d = vChar - charArrowAt[i];
    if (dot(vCharNormal, n) < 0.9 || abs(dot(d, n)) > 0.05) continue; // its face only
    vec3 along = charArrowDir[i].xyz;
    vec3 side = cross(n, along);
    float l = charArrowDir[i].w;
    vec2 q = vec2(dot(d, along), dot(d, side));
    if (charArrowShape(q, l) > 0.0) continue;
    vec3 view = normalize(vChar - cameraPosition);
    vec3 down = view * (CHAR_CUT / max(-dot(view, n), 0.15));
    vec2 qf = q + vec2(dot(down, along), dot(down, side));
    vec2 up = vec2(along.y, side.y); // world up, in the face
    float sf = charArrowShape(qf, l);
    if (sf < 0.0) {
      p = vChar + down;
      // In the shadow of the edge above when the light's way up (in the face) leaves the cut.
      float lit = smoothstep(0.0, 0.004, -charArrowShape(qf + up * CHAR_CUT * 1.6, l));
      floorShade = mix(0.02, 0.05, lit); // black
    } else {
      // On the wall: the side the ray met, its normal (into the cut) from the shape's slope.
      vec2 e = vec2(0.001, 0.0);
      vec2 grad = vec2(charArrowShape(q + e.xy, l) - charArrowShape(q - e.xy, l), charArrowShape(q + e.yx, l) - charArrowShape(q - e.yx, l));
      wallLight = clamp(dot(-normalize(grad), up), 0.0, 1.0);
    }
  }
#endif
  vec4 c = charAt(charG(p));
#if CHAR_ARROWS > 0
  if (floorShade >= 0.0) {
    c.rgb *= floorShade;
    c.a = min(1.0, c.a + 0.1);
  } else if (wallLight >= 0.0) {
    c.rgb = charBlack * mix(0.08, 0.6, wallLight);
    c.a = 0.9;
    charHeight = -1.0;
  }
#endif
  return c;
}
vec3 charBumped(vec3 surfPos, vec3 n) {
  vec3 dpx = dFdx(surfPos);
  vec3 dpy = dFdy(surfPos);
  vec3 r1 = cross(dpy, n);
  vec3 r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dFdx(charHeight) * r1 + dFdy(charHeight) * r2);
  return normalize(abs(det) * n - charBump * grad);
}
`;

export function charredMaterial({
  side = THREE.FrontSide,
  deep = 0x0e0e0e, // in the cracks
  black = 0x34312e,
  sheen = 0x625d57, // the scales' crowns, faintly
  continuous = false,
  board = 0.36, // how wide the boards are
  scale = new THREE.Vector2(0.07, 0.02), // a scale's size, along the grain and across it
  bump = 0.004,
  lift = 1.45, // all of it brighter, by this (linear)
  palette = {
    deep: linear(deep).multiplyScalar(lift),
    base: linear(black).multiplyScalar(lift),
    sheen: linear(sheen).multiplyScalar(lift),
  },
  // Arrows engraved in the boards: { centre, normal, along (the way it points), length }, in
  // world space. Each is moved to the middle of the board it's on.
  arrows = [],
} = {}) {
  const material = new THREE.MeshStandardMaterial({ side, roughness: 1, metalness: 0 });
  material.name = 'ShouSugiBan';
  const uniforms = {
    charDeep: { value: palette.deep },
    charBlack: { value: palette.base },
    charSheen: { value: palette.sheen },
    charBoard: { value: board },
    charScale: { value: scale },
    charBump: { value: bump },
    charLift: { value: 0 },
    charArrowAt: { value: arrows.map((a) => {
      // The board's across the grain (up the sides, x on top): to the middle of that one.
      const at = a.centre.clone();
      const n = a.normal;
      const k = Math.abs(n.y) > Math.max(Math.abs(n.x), Math.abs(n.z)) ? 'z' : 'y';
      at[k] = (Math.floor(at[k] / board) + 0.5) * board;
      return at;
    }) },
    charArrowOut: { value: arrows.map((a) => a.normal) },
    charArrowDir: { value: arrows.map((a) => new THREE.Vector4(a.along.x, a.along.y, a.along.z, a.length)) },
  };
  material.userData.lift = uniforms.charLift;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float charLift;\nvarying vec3 vChar;\nvarying vec3 vCharNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvChar = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvChar.y -= charLift;\nvCharNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n#define CHAR_CONTINUOUS ${continuous}\n#define CHAR_ARROWS ${arrows.length}\n${CHAR}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec4 charred = charBoardAt();\ndiffuseColor.rgb *= charred.rgb;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= charred.a;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = charBumped(-vViewPosition, normal);');
  };
  material.customProgramCacheKey = () => `shou-sugi-ban-${arrows.length}-${continuous}`;
  return material;
}
