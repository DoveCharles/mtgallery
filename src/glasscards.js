import * as THREE from 'three';
import { addCardFixtures } from './fixtures.js';

// The glass cards (see GLASS_CARDS in main.js): a grid of sheets of low-iron (Optiwhite) glass
// hung just off a wall, each with its text frosted on its front face. The sheet
// is clear glass (real transmission: you see the wall through it); the letters are the same
// glass gone rough and milky, so they blur what's behind and scatter the light that falls on
// them, reading pale against the wall.
//
// One texture does all the cards' letters: each card's front face is mapped onto its own cell.
// Its red channel is the transmission (clear glass lets through everything, the frosting less:
// the rest is scattered, white) and its green the roughness (three reads transmissionMap's red
// and roughnessMap's green), so one canvas is both maps.

const FONT = 'Georgia, "Times New Roman", serif';
const CELL = [800, 560]; // texture px per card (its width and height, about the card's aspect)
const MARGIN = 0.09; // of the card's width, kept clear of text all round
const LINE = 1.22; // line height, in ems
const MAX_LINES = 4;

// The wall is the first face of the room a ray from `from` (room-local, metres) along `toward`
// meets. With `layout` 'grid' the grid's centre is there, `columns` wide; with 'line' the cards
// start at the left with clearance for the first square of light. Their centres are `centre` m above the floor.
export function addGlassCards(root, config, shadeFrom) {
  const { texts, layout = 'grid', card, gap, sheet, standOff, standoffs, centre, from, toward, ior, pass, edge, edgeGlow, clear, frost } = config;
  const columns = layout === 'line' ? texts.length : config.columns;
  const roomMesh = root.getObjectByName('Room');
  if (!roomMesh) return null;
  root.updateMatrixWorld(true);

  // Find the wall: the first face of the room the ray meets.
  const origin = root.localToWorld(new THREE.Vector3(...from));
  const dir = new THREE.Vector3(...toward).transformDirection(root.matrixWorld);
  const hit = new THREE.Raycaster(origin, dir).intersectObject(roomMesh, true)[0];
  if (!hit) return null;
  const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  if (normal.dot(dir) > 0) normal.negate(); // towards the room
  normal.y = 0;
  normal.normalize();
  const floorY = root.localToWorld(new THREE.Vector3()).y;

  // The grid's frame: +z out of the wall, +x to the right as you face it.
  const up = new THREE.Vector3(0, 1, 0);
  const right = up.clone().cross(normal);
  const group = new THREE.Group();
  group.name = 'GlassCards';
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, normal));
  group.position.copy(hit.point).setY(floorY + centre).addScaledVector(normal, standOff + sheet / 2);

  // A line runs the wall's length: its ends are where a ray along it, just off it, meets the
  // walls either side.
  let length = 0;
  if (layout === 'line') {
    const along = group.position.clone().addScaledVector(normal, 0.3);
    const end = (sign) => new THREE.Raycaster(along, right.clone().multiplyScalar(sign)).intersectObject(roomMesh, true)[0]?.distance;
    const r = end(1);
    // The side wall ends at the doorway on the left, before the far corner.
    const l = config.span ? config.span - r : end(-1);
    if (l === undefined || r === undefined) return null;
    group.position.addScaledVector(right, (r - l) / 2);
    length = l + r;
  }

  const rows = Math.ceil(texts.length / columns);
  // The texture's cells (a square-ish grid of them, whatever the layout).
  const atlasColumns = Math.ceil(Math.sqrt(texts.length));
  const atlasRows = Math.ceil(texts.length / atlasColumns);
  const { texture: map, px: textPx, lines: textLines } = frostMap(texts, atlasColumns, atlasRows, card, clear, frost, config.fontTexts);

  const shaded = (m) => Object.assign(m, { onBeforeCompile: shadeFrom?.onBeforeCompile, customProgramCacheKey: shadeFrom?.customProgramCacheKey });
  const glass = (extra) => {
    const m = shaded(new THREE.MeshPhysicalMaterial({ metalness: 0, roughness: 1, transmission: 1, thickness: 0, ior, specularIntensity: 1, ...extra }));
    m.color.setRGB(...pass, THREE.LinearSRGBColorSpace);
    return m;
  };
  // Roughness 1 scaled by the map's green; transmission 1 by its red.
  const front = glass({ roughnessMap: map, transmissionMap: map });
  // The blue channel carries the grain of the white frost. Keep the clear
  // glass tint outside the strokes and let the room lights shade the finish.
  const shade = front.onBeforeCompile;
  const shadeKey = front.customProgramCacheKey?.() ?? '';
  front.customProgramCacheKey = () => shadeKey + '+surfaceFrost';
  front.onBeforeCompile = (shader, renderer) => {
    shade?.call(front, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      float coverage = clamp((1.0 - texelRoughness.r) / ${(1 - frost.transmission).toFixed(4)}, 0.0, 1.0);
      diffuseColor.rgb = diffuseColor.rgb * (1.0 - coverage) + vec3(1.55 * texelRoughness.b);
    `);
  };
  const back = glass({ roughness: clear.roughness });
  const cut = shaded(new THREE.MeshPhysicalMaterial({ color: edge, metalness: 0, roughness: 0.3, emissive: edge, emissiveIntensity: edgeGlow }));
  // BoxGeometry's faces: ±x, ±y, ±z (the front, +z, towards the room).
  const materials = [cut, cut, cut, cut, front, back];

  const [w, h] = card;
  const first = config.first ?? 0;
  const lineGap = config.lineGap;
  // The shared corner is on the right of the short wall and the left of the long wall.
  const left = config.span
    ? length - config.cornerGap - columns * w - (columns - 1) * lineGap
    : config.cornerGap;
  const lineStart = -length / 2 + left + w / 2;
  const spots = [];
  texts.forEach((_, i) => {
    const col = i % atlasColumns;
    const row = Math.floor(i / atlasColumns);
    const geometry = new THREE.BoxGeometry(w, h, sheet);
    // The front face's corners onto this card's cell (the canvas's top is v = 1).
    const uv = geometry.attributes.uv;
    const { start, count } = geometry.groups[4];
    const index = geometry.index;
    const done = new Set();
    for (let k = start; k < start + count; k++) {
      const v = index.getX(k);
      if (done.has(v)) continue;
      done.add(v);
      uv.setXY(v, (col + uv.getX(v)) / atlasColumns, 1 - (row + 1 - uv.getY(v)) / atlasRows);
    }
    const mesh = new THREE.Mesh(geometry, materials);
    if (layout === 'line') mesh.position.set(lineStart + i * (w + lineGap), 0, 0);
    else mesh.position.set(((i % columns) - (columns - 1) / 2) * (w + gap), ((rows - 1) / 2 - Math.floor(i / columns)) * (h + gap), 0);
    spots.push(mesh.position);
    mesh.receiveShadow = true;
    mesh.name = `GlassCard${first + i + 1}`;
    group.add(mesh);
  });
  // Each card's standoffs: a stainless barrel in each corner from the wall to the glass's back,
  // and a cap screwed into it through the glass on the front, the thread between them (through
  // the hole in the glass) thinner than either.
  const so = standoffs;
  const steel = shaded(new THREE.MeshStandardMaterial({ color: so.colour, metalness: so.metalness, roughness: so.roughness }));
  const turn = new THREE.Matrix4().makeRotationX(Math.PI / 2); // cylinders run along y: to z
  const barrelGeometry = new THREE.CylinderGeometry(so.radius, so.radius, standOff, 24).applyMatrix4(turn);
  const [capH, capBevel] = so.cap;
  const capGeometry = new THREE.CylinderGeometry(so.radius - capBevel, so.radius, capH, 24).applyMatrix4(turn);
  const barrels = new THREE.InstancedMesh(barrelGeometry, steel, spots.length * 4);
  const caps = new THREE.InstancedMesh(capGeometry, steel, spots.length * 4);
  const threadGeometry = threadRod(so.thread, sheet + 0.002).applyMatrix4(turn); // into both a little
  const threads = new THREE.InstancedMesh(threadGeometry, steel, spots.length * 4);
  threads.name = 'StandoffThreads';
  barrels.name = 'StandoffBarrels';
  caps.name = 'StandoffCaps';
  const at = new THREE.Matrix4();
  spots.forEach((p, i) => {
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], j) => {
      const x = p.x + sx * (w / 2 - so.inset);
      const y = p.y + sy * (h / 2 - so.inset);
      barrels.setMatrixAt(i * 4 + j, at.makeTranslation(x, y, -(sheet + standOff) / 2));
      caps.setMatrixAt(i * 4 + j, at.makeTranslation(x, y, (sheet + capH) / 2));
      threads.setMatrixAt(i * 4 + j, at.makeTranslation(x, y, 0));
    });
  });
  for (const m of [barrels, caps, threads]) m.receiveShadow = true;
  group.add(barrels, caps, threads);
  root.parent.add(group);
  group.updateMatrixWorld(true);

  // The wall behind the grid (or behind each card), `margin` m round it, for a light to fall on.
  const z = -(standOff + sheet / 2);
  const rect = (cx, cy, hw, hh) => [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => group.localToWorld(new THREE.Vector3(cx + x, cy + y, z)));
  const wallRect = (margin) => rect(0, 0, (columns * w + (columns - 1) * gap) / 2 + margin, (rows * h + (rows - 1) * gap) / 2 + margin);
  const cardRects = (margin) => spots.map((p) => rect(p.x, p.y, w / 2 + margin, h / 2 + margin));
  const meshes = group.children.filter((o) => o !== barrels && o !== caps && o !== threads);
  if (layout === 'line') meshes.push(addCardFixtures(group, spots, (config.fixtureOut ?? config.spot.out + 1) + z, config.rail));

  // Each card's shadow on the wall, from its light (`lights[i]`, world): drawn, not a shadow map
  // (that would take the clear glass for solid, and at a spot this wide be a blur). The light
  // is a point, so a shadow is the card scaled about it onto the wall: the clear glass dims the
  // wall a little (`glass`, a multiplier: what it lets through), its letters more (`text`: the
  // frosting scatters the light off its way), its cut edges a thin line (`edge`), and each
  // standoff a streak (`steel`) from its foot to where its cap's shadow falls. Laid over the
  // wall `lift` m off it, multiplying what's drawn there; `density` px a metre, blurred `blur` px.
  const castShadows = (lights, { glass: glassShade, text: textShade, edge: edgeShade, steel: steelShade, density, blur, pad, lift }) => {
    const zWall = -(standOff + sheet / 2);
    const cellW = Math.round((w + 2 * pad) * density);
    const cellH = Math.round((h + 2 * pad) * density);
    const canvas = Object.assign(document.createElement('canvas'), { width: cellW * atlasColumns, height: cellH * atlasRows });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const grey = (v) => `rgb(${Math.round(v * 255)}, ${Math.round(v * 255)}, ${Math.round(v * 255)})`;
    const decal = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), blending: THREE.MultiplyBlending, premultipliedAlpha: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
    const decals = [];
    spots.forEach((p, i) => {
      const light = group.worldToLocal(lights[i].clone());
      const onWall = (x, y, z) => light.clone().lerp(new THREE.Vector3(x, y, z), (zWall - light.z) / (z - light.z));
      const col = i % atlasColumns;
      const row = Math.floor(i / atlasColumns);
      const [ox, oy] = [col * cellW, row * cellH];
      const at = (v) => [ox + (v.x - (p.x - w / 2 - pad)) * density, oy + (p.y + h / 2 + pad - v.y) * density];
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, cellW, cellH);
      ctx.clip();
      ctx.filter = `blur(${blur}px)`;
      // The sheet (its front and back faces' shadows, between them its edges).
      const corners = (z) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => at(onWall(p.x + (sx * w) / 2, p.y + (sy * h) / 2, z)));
      const outline = (pts) => {
        ctx.beginPath();
        pts.forEach(([x, y]) => ctx.lineTo(x, y));
        ctx.closePath();
      };
      outline(corners(sheet / 2));
      ctx.fillStyle = grey(glassShade);
      ctx.fill();
      ctx.strokeStyle = grey(edgeShade);
      ctx.lineWidth = Math.min(4, Math.max(1.5, sheet * density));
      ctx.stroke();
      // The letters: the card's texture cell scaled about the light onto the wall.
      const middle = at(onWall(p.x, p.y, sheet / 2));
      const scale = ((zWall - light.z) / (sheet / 2 - light.z)) * density * (w / CELL[0]);
      ctx.save();
      ctx.translate(...middle);
      ctx.scale(scale, scale);
      ctx.font = `${textPx}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = grey(textShade);
      const lines = textLines[i];
      lines.forEach((l, j) => ctx.fillText(l, 0, (j - (lines.length - 1) / 2) * textPx * LINE));
      ctx.restore();
      // The standoffs: from the foot on the wall to the cap's shadow.
      ctx.strokeStyle = grey(steelShade);
      ctx.lineWidth = 2 * so.radius * density;
      ctx.lineCap = 'round';
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = p.x + sx * (w / 2 - so.inset);
        const y = p.y + sy * (h / 2 - so.inset);
        ctx.beginPath();
        ctx.moveTo(...at(new THREE.Vector3(x, y, zWall)));
        ctx.lineTo(...at(onWall(x, y, sheet / 2 + capH)));
        ctx.stroke();
      }
      ctx.restore();

      const geometry = new THREE.PlaneGeometry(w + 2 * pad, h + 2 * pad);
      const uv = geometry.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, (col + uv.getX(k)) / atlasColumns, 1 - (row + 1 - uv.getY(k)) / atlasRows);
      const mesh = new THREE.Mesh(geometry, decal);
      mesh.position.set(p.x, p.y, zWall + lift);
      mesh.renderOrder = 1; // over the wall (it's drawn with the opaque things, to show through the glass)
      mesh.name = `GlassCardShadow${first + i + 1}`;
      group.add(mesh);
      decals.push(mesh);
    });
    decal.map.anisotropy = 8;
    meshes.push(...decals);
    group.updateMatrixWorld(true);
    return decals;
  };
  // DEBUG: each shadow and its casting point move together on this flat wall.
  // Keep original instance translations so repeated slider edits never accumulate drift.
  const row = { gap: lineGap, max: (length - left - columns * w) / (columns - 1) };
  const batches = group.children.filter(m => m.isInstancedMesh).map(mesh => ({
    mesh, perCard: mesh.count / columns, original: mesh.instanceMatrix.array.slice(),
  }));
  row.setGap = (gap, shadows) => {
    spots.forEach((p, i) => {
      p.x = lineStart + i * (w + gap);
      shadows[i].position.x = p.x;
      for (const { mesh, perCard, original } of batches) {
        for (let j = 0; j < perCard; j++) {
          const x = (i * perCard + j) * 16 + 12;
          mesh.instanceMatrix.array[x] = original[x] + i * (gap - row.gap);
        }
      }
    });
    for (const { mesh } of batches) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    group.updateMatrixWorld(true);
  };
  return { group, meshes, row, materials: [front, back, cut, steel], wallRect, cardRects, normal, castShadows };
}

// A threaded rod `length` long (along y), [radius, pitch] `thread`: its ridges a ring of
// vertices every half pitch, alternately at the radius and the root (85% of it).
function threadRod([radius, pitch], length) {
  const points = [];
  const steps = Math.max(2, Math.round((2 * length) / pitch));
  for (let k = 0; k <= steps; k++) points.push(new THREE.Vector2(k % 2 ? radius : radius * 0.85, -length / 2 + (k * length) / steps));
  return new THREE.LatheGeometry(points, 16);
}

// The cards' frosting: each card's text in its cell, centred, all at one size (the largest at
// which every card fits in MAX_LINES lines inside its margins).
function frostMap(texts, columns, rows, card, clear, frost, fontTexts = texts) {
  const [cw, ch] = CELL;
  const canvas = Object.assign(document.createElement('canvas'), { width: cw * columns, height: ch * rows });
  const ctx = canvas.getContext('2d');
  const maxW = cw * (1 - 2 * MARGIN);
  const maxH = ch - 2 * cw * MARGIN;

  const wrap = (text) => {
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxW) (lines.push(line), (line = word));
      else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };
  const fits = (px) => {
    ctx.font = `${px}px ${FONT}`;
    return fontTexts.every((t) => {
      const lines = wrap(t);
      return lines.length <= MAX_LINES && lines.length * px * LINE <= maxH && lines.every((l) => ctx.measureText(l).width <= maxW);
    });
  };
  let px = Math.round(ch * 0.2);
  while (px > 8 && !fits(px)) px--;

  // Red: transmission, green: roughness, blue: frost grain.
  const rgb = ({ transmission, roughness }) => `rgb(${Math.round(transmission * 255)}, ${Math.round(roughness * 255)}, 0)`;
  ctx.fillStyle = rgb(clear);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = `${px}px ${FONT}`;
  ctx.fillStyle = rgb(frost);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  texts.forEach((t, i) => {
    const x = (i % columns) * cw + cw / 2;
    const y = Math.floor(i / columns) * ch + ch / 2;
    const lines = wrap(t);
    lines.forEach((line, j) => ctx.fillText(line, x, y + (j - (lines.length - 1) / 2) * px * LINE));
  });

  // Stable, fine grain only inside the lettering. Mipmaps average it at a distance.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  let seed = 5555;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === 255) continue;
    const coverage = (255 - data[i]) / (255 * (1 - frost.transmission));
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const grain = seed / 4294967296 - 0.5;
    data[i + 1] += coverage * grain * 16;
    data[i + 2] = coverage * (215 + grain * 20);
  }
  ctx.putImageData(pixels, 0, 0);

  const texture = new THREE.CanvasTexture(canvas); // data, not colour: no sRGB
  texture.anisotropy = 8;
  return { texture, px, lines: texts.map(wrap) };
}
