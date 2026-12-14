import * as THREE from 'three';

// The flickering lightbulb (the "Lightbulb" object, with its "Filament" child), ported from
// the old Unity RealisticFlickerEmissionLightAndGlass with the values it had in the scene.
// Like a dead bulb with a loose contact, it's mostly dark, then now and then it arcs: a
// burst of quick flashes, now and then one that catches and burns for a moment before it
// cuts out again. The filament heats faster than it cools, and the glass follows more
// slowly still. The brightness drives the filament's glow, the glass's, a point light and
// the buzz's volume, and every time the bulb comes back on (crosses ON) it clinks. The light
// (and the glass) is orange, shimmering slowly between deep orange and gold, iridescent.

const DARK = [0.8, 3.5]; // s the bulb stays off between bursts
const BURST = [2, 7]; // flashes in a burst
const FLASH = [0.02, 0.08]; // s each flash lasts
const GAP = [0.02, 0.06]; // s dark between flashes
const HOLD = 0.2; // chance a burst ends with the bulb catching for a moment
const HOLD_LENGTH = [0.3, 1.2]; // s
const WAVER = 0.04; // the steady burn's wavering
const RISE = 50; // per second, as the filament heats
const FALL = 30; // per second, as it cools
const GLASS_EASE = 6;

const FILAMENT_COLOR = new THREE.Color(1, 0.75, 0.45);
const FILAMENT_GLOW = 220; // emissive strength at full (as exported from Blender)
const GLASS_GLOW = 0.4; // emissive intensity at full
// The glass: nearly clear face-on, turning reflective towards its silhouette (Fresnel).
const CAP_ENV = 0.6; // how strongly the metal cap reflects the room
const GLASS = { opacity: 0.08, edge: 0.85, roughness: 0.03, envMapIntensity: 1 };
// The glass and cap reflect a bright room (the env map) whatever the room is like. In a dark
// room (`dark`, see addFlickeringBulb), they reflect only `dark` of it while the bulb's off,
// up to all of it as it lights the room.
// The light's colour, as HSL: warm white, its hue drifting by up to SHIMMER either way
// (peach to gold) over a few seconds. GLASS_HSL is the glass's glow.
const LIGHT_HSL = { h: 0.095, s: 0.55, l: 0.8 };
const GLASS_HSL = { s: 0.6, l: 0.7 };
const SHIMMER = 0.025;
const LIGHT = 300; // candela at full (the bulb is ~10 m across)
const LIGHT_RANGE = 40; // m

const BUZZ_VOLUME = 1;
const CLINK_VOLUME = 0.6;
const ON = 0.2; // brightness that counts as "on"
const CLINK_COOLDOWN = 0.1; // s
const CLINK_DELAY = 0.03;
const SOUND_REF = 1.25; // m: full volume within this
const BUZZ_RANGE = 20; // m: silent beyond this (fading linearly, as in Unity)
const CLINK_RANGE = 17;

let sounds;

// A thin clear glass, its edges more opaque (so its reflections show there) than its middle.
// Unlit: only the room's reflection (Fresnel weighted, as a clearcoated glass's would be)
// and its own glow. The glass has many layers, so a lit material (every light in the scene,
// per layer, per pixel) slowed the frame down several times over when it filled the screen.
function glassMaterial(old, envMap) {
  const m = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: GLASS.opacity,
    envMap,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  // Set by the flicker, like a lit material's (three fills the uniform, given these).
  m.emissive = old.emissive?.clone() ?? new THREE.Color();
  m.emissiveIntensity = 1;
  m.userData.room = { value: 1 };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.emissive = { value: new THREE.Color() };
    shader.uniforms.glassRoom = m.userData.room;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGlassFacing;\nvarying vec3 vGlassNormal;')
      .replace('#include <envmap_vertex>', '#include <envmap_vertex>\nvGlassFacing = abs(dot(cameraToVertex, worldNormal));\nvGlassNormal = worldNormal;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\n#include <cube_uv_reflection_fragment>\nvarying float vGlassFacing;\nvarying vec3 vGlassNormal;\nuniform vec3 emissive;\nuniform float glassRoom;',
      )
      .replace(
        '#include <envmap_fragment>',
        `float glassEdge = 1.0 - saturate(vGlassFacing);
        float glassFresnel = 0.04 + 0.96 * pow(glassEdge, 5.0);
        vec3 glassEnv = textureCubeUV(envMap, envMapRotation * vReflect, ${GLASS.roughness.toFixed(2)}).rgb;
        vec3 glassAmbient = textureCubeUV(envMap, envMapRotation * normalize(vGlassNormal), 1.0).rgb;
        outgoingLight = emissive + (glassAmbient * 0.2 + glassEnv * glassFresnel * 1.7) * ${GLASS.envMapIntensity.toFixed(2)} * glassRoom;
        diffuseColor.a = mix(diffuseColor.a, 1.0, pow(glassEdge, 3.0) * ${GLASS.edge.toFixed(2)});`,
      );
  };
  return m;
}

// The MT logo (public/favicon.svg's path), engraved in outline on the cap's contact: the
// round button at the very bottom (the cap's mesh, local -Y, radius ~0.42 around the axis).
const LOGO_PATH = 'M303 266H1149V1177H979V645L810 1022V1171H642V1022L472 645V1177H303Z M534 409H642V645Z M810 409H917L810 645Z';
const LOGO_VIEW = [226, 222, 1000]; // the favicon's viewBox: x, y, size
const ENGRAVE = {
  size: 0.34, // local units the viewBox spans on the contact (the logo is 0.91 of it tall: ~0.31)
  below: -3.3, // local y under which the cap faces down (the contact's face)
  stroke: 25, // the groove's width, in viewBox units
  bevel: 4, // px the groove's walls slope over (the height's blur)
  depth: -6, // how steep the walls are in the normal map (negative: cut in, not raised)
  shade: 0.8, // the groove's grey (1: the metal's own)
  turn: Math.PI, // radians round the bulb's axis (upright as it lies)
  flip: false, // mirror, so it reads the right way round from below
};

function logoCanvas(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  const k = c.width / LOGO_VIEW[2];
  draw(ctx, () => {
    ctx.save();
    ctx.scale(k, k);
    ctx.translate(-LOGO_VIEW[0], -LOGO_VIEW[1]);
    ctx.lineJoin = 'miter';
    ctx.lineWidth = ENGRAVE.stroke;
    ctx.stroke(new Path2D(LOGO_PATH));
    ctx.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}

function engraveContact(bulb) {
  let cap = null;
  bulb.traverse((o) => o.isMesh && o.material.name === 'Material.010' && (cap = o));
  if (!cap?.geometry.attributes.normal) return;
  // Height: the metal at 1, the outline's groove sunk to 0, its walls sloped by a blur.
  // The normal map is its slope (tangent space: +x along u, +y along v, which runs up the
  // canvas, as the texture's flipped).
  const normal = logoCanvas((ctx, stroke) => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.filter = `blur(${ENGRAVE.bevel}px)`;
    ctx.strokeStyle = '#000';
    stroke();
    const img = ctx.getImageData(0, 0, 1024, 1024);
    const h = new Float32Array(1024 * 1024);
    for (let i = 0; i < h.length; i++) h[i] = img.data[i * 4] / 255;
    const at = (x, y) => h[Math.min(1023, Math.max(0, y)) * 1024 + Math.min(1023, Math.max(0, x))];
    const n = new THREE.Vector3();
    for (let y = 0; y < 1024; y++) {
      for (let x = 0; x < 1024; x++) {
        const du = (at(x + 1, y) - at(x - 1, y)) / 2;
        const dv = (at(x, y - 1) - at(x, y + 1)) / 2;
        n.set(-du * ENGRAVE.depth, -dv * ENGRAVE.depth, 1).normalize();
        const i = (y * 1024 + x) * 4;
        img.data[i] = (n.x * 0.5 + 0.5) * 255;
        img.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
        img.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  // Colour: the groove only a little darker than the metal round it.
  const shade = Math.round(ENGRAVE.shade * 255);
  const color = logoCanvas((ctx, stroke) => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.filter = 'blur(1px)';
    ctx.strokeStyle = `rgb(${shade},${shade},${shade})`;
    stroke();
  });
  color.colorSpace = THREE.SRGBColorSpace;
  for (const t of [normal, color]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;

  // UVs projected straight down the axis onto the contact; everywhere else off the logo.
  const geo = cap.geometry.clone();
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  const cos = Math.cos(ENGRAVE.turn);
  const sin = Math.sin(ENGRAVE.turn);
  for (let i = 0; i < pos.count; i++) {
    const down = pos.getY(i) < ENGRAVE.below && nrm.getY(i) < 0;
    let x = pos.getX(i) * cos - pos.getZ(i) * sin;
    const z = pos.getX(i) * sin + pos.getZ(i) * cos;
    if (ENGRAVE.flip) x = -x;
    uv[i * 2] = down ? 0.5 + x / ENGRAVE.size : 0;
    uv[i * 2 + 1] = down ? 0.5 - z / ENGRAVE.size : 0;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  cap.geometry = geo;
  Object.assign(cap.material, { map: color, normalMap: normal });
  cap.material.needsUpdate = true;
}

// `reverb`: the Reverb (reverb.js) its buzz and clinks feed.
export async function addFlickeringBulb(level, listener, world, envMap, { dark = 1, reverb = null } = {}) {
  const bulb = level.root.getObjectByName('Lightbulb');
  const filament = bulb?.getObjectByName('Filament');
  if (!filament) return null;
  sounds ??= Promise.all(
    ['buzz.wav', 'clink1.m4a', 'clink2.m4a', 'clink3.m4a'].map((f) => new THREE.AudioLoader().loadAsync(`/audio/${f}`).catch(() => null)),
  );
  const [buzzBuffer, ...clinkBuffers] = await sounds;
  const clinks = clinkBuffers.filter(Boolean);

  // The filament's glowing part and the glass, each with its own copy of its material.
  const glows = [];
  filament.traverse((o) => o.isMesh && o.material.emissiveIntensity !== undefined && o.material.emissive.getHex() && glows.push(o));
  for (const m of glows) {
    m.material = m.material.clone();
    m.material.emissive.copy(FILAMENT_COLOR);
  }
  const glass = bulb.isMesh ? bulb : null;
  if (glass) {
    glass.material = glassMaterial(glass.material, envMap); // its glow's colour is set as it shimmers
    glass.renderOrder = 1; // after what's inside it
  }
  // The bulb's own parts would block its light. Its metal cap reflects the room's softboxes,
  // not the sky (scene.environment), which turned it blue.
  const caps = [];
  bulb.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = false;
    if (o !== glass && o.material.metalness > 0) {
      o.material = Object.assign(o.material.clone(), { envMap, envMapIntensity: CAP_ENV });
      caps.push(o.material);
    }
  });

  engraveContact(bulb);

  level.root.updateMatrixWorld(true);
  const center = new THREE.Box3().setFromObject(filament).getCenter(new THREE.Vector3());
  const light = new THREE.PointLight(0xffffff, 0, LIGHT_RANGE, 2);
  light.userData.intensity = 0;
  light.position.copy(center);
  const group = new THREE.Group();
  group.name = 'FlickeringBulb';
  group.add(light);
  level.root.parent.add(group);

  const positional = (buffer, range) => {
    const s = new THREE.PositionalAudio(listener);
    s.setDistanceModel('linear');
    s.setRefDistance(SOUND_REF);
    s.setMaxDistance(range);
    s.position.copy(center);
    if (buffer) s.setBuffer(buffer);
    if (reverb) s.getOutput().connect(reverb.input);
    group.add(s);
    return s;
  };
  const buzz = buzzBuffer ? positional(buzzBuffer, BUZZ_RANGE) : null;
  buzz?.setLoop(true).setVolume(0);
  const clink = positional(null, CLINK_RANGE);
  group.updateMatrixWorld(true);
  // three only moves a positional sound's panner while it's playing, and the clinks play
  // through this one's without it ever playing, so it would stay at the origin, out of earshot.
  const at = clink.getWorldPosition(new THREE.Vector3());
  clink.panner.positionX.value = at.x;
  clink.panner.positionY.value = at.y;
  clink.panner.positionZ.value = at.z;

  const rand = ([lo, hi]) => THREE.MathUtils.randFloat(lo, hi);
  // The flicker to come, as [brightness, seconds] steps.
  const steps = [];
  const plan = () => {
    steps.push([0, rand(DARK)]);
    const flashes = THREE.MathUtils.randInt(...BURST);
    for (let i = 0; i < flashes; i++) {
      if (i) steps.push([rand([0, 0.1]), rand(GAP)]);
      steps.push([rand([0.5, 1]), rand(FLASH)]);
    }
    if (Math.random() < HOLD) steps.push([rand([0, 0.1]), rand(GAP)], [rand([0.9, 1]), rand(HOLD_LENGTH)]);
  };

  let brightness = 0;
  let target = 0;
  let glassBrightness = 0;
  let timer = 0;
  let waver = 0;
  let wasOn = false;
  let lastClink = -Infinity;
  let time = 0;
  const pending = []; // clinks waiting out CLINK_DELAY: [time, volume]

  const playClink = (volume) => {
    if (!clinks.length || listener.context.state !== 'running') return;
    const source = listener.context.createBufferSource();
    source.buffer = clinks[Math.floor(Math.random() * clinks.length)];
    const gain = listener.context.createGain();
    gain.gain.value = THREE.MathUtils.clamp(volume * CLINK_VOLUME, 0, 1);
    source.connect(gain).connect(clink.getOutput());
    source.start();
  };

  return {
    meshes: glass ? [glass] : [], // see-through, so kept out of the AO
    glows,
    light,
    world,
    // `here`: the player is in this world, so the bulb can be heard.
    update(dt, here) {
      time += dt;
      timer -= dt;
      if (timer <= 0) {
        if (!steps.length) plan();
        [target, timer] = steps.shift();
      }
      // A slow random walk, only while it's burning well.
      waver = THREE.MathUtils.clamp(waver + (Math.random() - 0.5) * dt * 4, -1, 1) * 0.98;
      const goal = target > 0.85 ? target * (1 + waver * WAVER) : target;
      brightness = THREE.MathUtils.lerp(brightness, goal, 1 - Math.exp(-dt * (goal > brightness ? RISE : FALL)));
      glassBrightness = THREE.MathUtils.lerp(glassBrightness, brightness, Math.min(dt * GLASS_EASE, 1));

      for (const m of glows) m.material.emissiveIntensity = brightness * FILAMENT_GLOW;
      if (glass) glass.material.emissiveIntensity = glassBrightness * GLASS_GLOW;
      const room = THREE.MathUtils.lerp(dark, 1, glassBrightness);
      if (glass) glass.material.userData.room.value = room;
      for (const m of caps) m.envMapIntensity = CAP_ENV * room;
      // The world switch (main.js) sets every light from userData.intensity.
      light.userData.intensity = brightness * LIGHT;
      const hue = LIGHT_HSL.h + SHIMMER * (0.6 * Math.sin(time * 0.9) + 0.4 * Math.sin(time * 2.3 + 1.7));
      light.color.setHSL((hue + 1) % 1, LIGHT_HSL.s, LIGHT_HSL.l, THREE.SRGBColorSpace);
      if (glass) glass.material.emissive.setHSL((hue + 1) % 1, GLASS_HSL.s, GLASS_HSL.l, THREE.SRGBColorSpace);

      if (buzz) {
        if (here && listener.context.state === 'running' && !buzz.isPlaying) buzz.play();
        else if (!here && buzz.isPlaying) buzz.pause();
        buzz.setVolume(brightness * BUZZ_VOLUME);
      }

      const on = brightness > ON;
      if (on && !wasOn && time > lastClink + CLINK_COOLDOWN) {
        pending.push(time + CLINK_DELAY);
        lastClink = time;
      }
      wasOn = on;
      while (pending.length && pending[0] <= time) {
        pending.shift();
        if (here) playClink(brightness);
      }
    },
  };
}
