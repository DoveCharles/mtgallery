// Reverb spaces. Every sound that should sound like it's in a room (footsteps, the doors and
// keypad, the bulb's clinks and buzz, the curtains) feeds `input`; it goes through one reverb
// per kind of space, and only the one for the space you're in is turned up (crossfading over
// FADE s as you go from one to another). Which space that is: set(name) each frame, from
// main.js's zones (see REVERB_ZONES there). null: dry.
// The impulse responses are made up here: a corridor (flutter between close walls, a slap
// off its ends) or a room (a few early reflections, then a dense tail), see SPACES.

const FADE = 0.4; // s
const SOUND_SPEED = 343;

// Each space: `kind` corridor or room, `rt60` s for its tail to die away, `wet` its level,
// `dark` how fast the tail loses its highs (0 bright, up to ~0.9 very dull), `preDelay` s.
// Corridors: `width` and `length` (m) for the flutter and slaps.
export const SPACES = {
  // The starting area's long concrete corridor (as it always was).
  start: { kind: 'corridor', rt60: 1.6, wet: 0.45, dark: 0.85, preDelay: 0.006, width: 3, length: 18 },
  // The cinema: big (18 × 29 m, 10 m up), bare concrete, so long, but darkened by the seats and curtains.
  cinema: { kind: 'room', rt60: 2.3, wet: 0.4, dark: 0.8, preDelay: 0.03 },
  // The lightbulb's foyer: 12 × 29 m, 8 m up, bare concrete: bright and a little shorter.
  foyer: { kind: 'room', rt60: 1.9, wet: 0.42, dark: 0.6, preDelay: 0.018 },
  // The short corridors joining them (and the entrance's): 2.2–2.5 m wide, 7–8 m long.
  passage: { kind: 'corridor', rt60: 0.9, wet: 0.38, dark: 0.65, preDelay: 0.004, width: 2.3, length: 7.5 },
};

export class Reverb {
  constructor(listener) {
    const ctx = listener.context;
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.wets = {};
    for (const [name, space] of Object.entries(SPACES)) {
      const convolver = ctx.createConvolver();
      convolver.buffer = (space.kind === 'corridor' ? corridorImpulse : roomImpulse)(ctx, space);
      const wet = ctx.createGain();
      wet.gain.value = 0;
      this.input.connect(convolver).connect(wet).connect(listener.getInput());
      this.wets[name] = wet;
    }
    this.space = null;
  }

  // The space you're in (a key of SPACES), or null for none. Call every frame.
  set(name) {
    if (name === this.space) return;
    this.space = name;
    const now = this.ctx.currentTime;
    for (const [n, wet] of Object.entries(this.wets)) {
      wet.gain.cancelScheduledValues(now);
      wet.gain.setValueAtTime(wet.gain.value, now);
      wet.gain.linearRampToValueAtTime(n === name ? SPACES[n].wet : 0, now + FADE);
    }
  }
}

// A diffuse tail from `start`, low-passed more and more as it decays (one-pole smoothing from
// `k0` to `dark`), into both channels with their own noise so it's wide.
function tail(ctx, { rt60, dark, preDelay }, { k0, swell = 0, gain = 0.5 }) {
  const rate = ctx.sampleRate;
  const length = Math.ceil(rate * (rt60 * 1.15 + preDelay));
  const buffer = ctx.createBuffer(2, length, rate);
  const decay = Math.log(1000) / rt60; // -60 dB over rt60
  const start = Math.round(rate * preDelay);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let lp = 0;
    for (let i = start; i < length; i++) {
      const t = (i - start) / rate;
      const k = k0 + (dark - k0) * Math.min(t / rt60, 1);
      lp += (1 - k) * (Math.random() * 2 - 1 - lp);
      data[i] = lp * Math.exp(-decay * t) * gain * (swell ? 1 - Math.exp(-t / swell) : 1);
    }
  }
  return { buffer, rate, length, start, decay };
}

// Fade the very end to nothing.
function fadeOut(buffer) {
  const fade = Math.round(buffer.sampleRate * 0.1);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < fade; i++) data[data.length - 1 - i] *= i / fade;
  }
  return buffer;
}

// A long, narrow corridor: a short pre-delay, a flutter echo between the close side walls,
// a slap back off the far ends, and the tail.
function corridorImpulse(ctx, space) {
  const { rt60, width, length: long } = space;
  const { buffer, rate, length, start, decay } = tail(ctx, space, { k0: 0.25 });
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    const flutter = (2 * width) / SOUND_SPEED;
    for (let n = 1, t = flutter * (c ? 0.55 : 0.5); t < rt60 * 0.6; n++, t += flutter * (1 + (Math.random() - 0.5) * 0.08)) {
      const i = start + Math.round(t * rate);
      if (i < length) data[i] += (n % 2 ? 0.7 : 0.5) * Math.exp(-decay * 1.6 * t);
    }
    for (const [d, g] of [[long * 0.9, 0.35], [long * 1.8, 0.18]]) {
      const i = start + Math.round((d / SOUND_SPEED) * rate * (c ? 1.03 : 1));
      if (i < length) data[i] += g;
    }
  }
  return fadeOut(buffer);
}

// A big room: a few scattered early reflections off its walls in the first 80 ms, then the
// tail, swelling in over 20 ms.
function roomImpulse(ctx, space) {
  const { buffer, rate, length, start } = tail(ctx, space, { k0: 0.4, swell: 0.02, gain: 1 });
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    for (let n = 0; n < 6; n++) {
      const i = start + Math.round(rate * (0.008 + Math.random() * 0.07));
      if (i < length) data[i] += (Math.random() < 0.5 ? -1 : 1) * 0.25 * (1 - n / 6);
    }
  }
  return fadeOut(buffer);
}
