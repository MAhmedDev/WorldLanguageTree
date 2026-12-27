/**
 * The sound of each age, synthesised with WebAudio (no audio files): a warm chord and wind that never
 * stop, and one texture per age that crossfades as the story moves on. Mood only, like the light of
 * each age in story/cinematic.ts. Plays under the story and starts from the reader's own click.
 */
type Ctx = BaseAudioContext;

/** chord per chapter, in Hz: it opens upwards as the ages go by */
const CHORDS = [
  [55, 82.4, 110, 164.8],
  [55, 82.4, 110, 130.8],
  [65.4, 98, 130.8, 196],
  [73.4, 110, 146.8, 220],
  [61.7, 92.5, 123.5, 185],
  [65.4, 98, 164.8, 196],
  [55, 110, 164.8, 277.2]
];
/** the lowest notes are felt more than heard, and must stay well under the narrator */
const CHORD_GAIN = [0.2, 0.16, 0.13, 0.06];

function noiseBuffer(ctx: Ctx, seconds: number, brown: boolean): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = brown ? last * 3.5 : white;
  }
  return buffer;
}

/** A looping bar into which soft strokes are written once, so nothing has to be scheduled later. */
function strokes(ctx: Ctx, seconds: number, write: (put: (at: number, ms: number, sample: (t: number) => number) => void) => void): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  write((at, ms, sample) => {
    const start = Math.floor(at * ctx.sampleRate);
    const n = Math.floor((ms / 1000) * ctx.sampleRate);
    // wrap round the end, so the loop has no seam
    for (let i = 0; i < n; i++) data[(start + i) % data.length] += sample(i / ctx.sampleRate);
  });
  return buffer;
}
const bell = (hz: number, amp: number, decay: number) => (t: number) =>
  amp * Math.min(1, t * 200) * (Math.sin(6.283 * hz * t) * Math.exp(-t / decay) + 0.4 * Math.sin(6.283 * hz * 2.76 * t) * Math.exp(-t / (decay * 0.4)));
const pluck = (hz: number, amp: number) => (t: number) => amp * Math.min(1, t * 400) * Math.exp(-t * 2.6) * (Math.sin(6.283 * hz * t) + 0.35 * Math.sin(12.566 * hz * t));
const rasp = (amp: number, decay: number) => (t: number) => amp * Math.min(1, t * 300) * (Math.random() * 2 - 1) * Math.exp(-t / decay);

/** The texture of an age: [sound, filter type, filter Hz, gain, swell in Hz (0 = steady)] */
type Texture = [(ctx: Ctx) => AudioBuffer, BiquadFilterType, number, number, number];
const TEXTURES: Texture[] = [
  // night wind
  [ctx => noiseBuffer(ctx, 5, true), "bandpass", 520, 0.9, 0.07],
  // a reed pressing clay
  [ctx => strokes(ctx, 9, put => [0.4, 0.75, 1.05, 1.9, 2.2, 3.6, 3.95, 4.2, 4.6, 6.1, 6.4, 7.3, 7.6, 7.95].forEach((at, i) => put(at, 90, rasp(0.5 + (i % 3) * 0.15, 0.018)))), "bandpass", 1500, 0.9, 0],
  // the sea
  [ctx => noiseBuffer(ctx, 5, false), "lowpass", 650, 0.34, 0.11],
  // plucked strings
  [ctx => strokes(ctx, 14, put => [[0.2, 293.7], [1.6, 440], [3.1, 370], [5.4, 293.7], [7.2, 493.9], [8.6, 440], [10.9, 329.6]].forEach(([at, hz]) => put(at, 2200, pluck(hz, 0.4)))), "lowpass", 2400, 0.5, 0],
  // bells, far off
  [ctx => strokes(ctx, 16, put => [[0.5, 247], [5.8, 185], [10.6, 277.2]].forEach(([at, hz]) => put(at, 6000, bell(hz, 0.45, 1.9)))), "lowpass", 1600, 0.5, 0],
  // a hand press: the pull, then the sheet
  [ctx => strokes(ctx, 8, put => [0.3, 4.3].forEach(at => (put(at, 420, t => 0.9 * Math.sin(6.283 * (72 - 40 * t) * t) * Math.exp(-t * 11)), put(at + 1.5, 380, rasp(0.12, 0.14))))), "lowpass", 1900, 0.8, 0],
  // the hum of the wires
  [ctx => strokes(ctx, 12, put => [[0, 659.3], [2.5, 554.4], [5.2, 740], [7.4, 659.3], [9.8, 880]].forEach(([at, hz]) => put(at, 3000, t => 0.22 * Math.sin(6.283 * hz * t) * Math.sin(Math.min(1, t / 3) * Math.PI) ** 2))), "lowpass", 2600, 0.55, 0]
];

export interface Soundscape {
  setAge(age: number, seconds?: number): void;
  chime(): void;
}

/** Builds the whole graph into `out`. Exported so the levels can be measured offline. */
export function buildSoundscape(ctx: Ctx, out: AudioNode, first: number): Soundscape {
  const clamp = (age: number) => Math.max(0, Math.min(TEXTURES.length - 1, age));
  let age = clamp(first);

  const chord = CHORD_GAIN.map((gain, i) => {
    const osc = ctx.createOscillator();
    osc.frequency.value = CHORDS[age][i];
    const g = ctx.createGain();
    g.gain.value = gain;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05 + i * 0.017;
    const depth = ctx.createGain();
    depth.gain.value = gain * 0.35;
    lfo.connect(depth).connect(g.gain);
    osc.connect(g).connect(out);
    osc.start();
    lfo.start();
    return osc;
  });

  const wind = ctx.createBufferSource();
  wind.buffer = noiseBuffer(ctx, 4, true);
  wind.loop = true;
  const soften = ctx.createBiquadFilter();
  soften.type = "lowpass";
  soften.frequency.value = 420;
  const breath = ctx.createGain();
  breath.gain.value = 0.3;
  wind.connect(soften).connect(breath).connect(out);
  wind.start();

  // textures are made the first time their age comes round
  const layers = new Map<number, GainNode>();
  const layer = (i: number) => {
    const known = layers.get(i);
    if (known) return known;
    const [make, type, hz, gain, swell] = TEXTURES[i];
    const src = ctx.createBufferSource();
    src.buffer = make(ctx);
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    const body = ctx.createGain();
    body.gain.value = gain;
    if (swell) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = swell;
      const depth = ctx.createGain();
      depth.gain.value = gain * 0.6;
      lfo.connect(depth).connect(body.gain);
      lfo.start();
    }
    const fade = ctx.createGain();
    fade.gain.value = 0;
    src.connect(filter).connect(body).connect(fade).connect(out);
    src.start();
    layers.set(i, fade);
    return fade;
  };
  layer(age).gain.value = 1;

  return {
    setAge(next, seconds = 4) {
      next = clamp(next);
      if (next === age) return;
      age = next;
      layer(next);
      const now = ctx.currentTime;
      for (const [i, g] of layers) g.gain.setTargetAtTime(i === next ? 1 : 0, now, seconds / 3);
      chord.forEach((osc, i) => osc.frequency.setTargetAtTime(CHORDS[next][i], now, seconds / 3));
    },
    chime() {
      const now = ctx.currentTime;
      [4, 6, 8].forEach((harmonic, i) => {
        const osc = ctx.createOscillator();
        osc.frequency.value = CHORDS[age][1] * harmonic;
        const g = ctx.createGain();
        const at = now + i * 0.11;
        g.gain.setValueAtTime(0, now);
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(0.22 / (i + 1), at + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0004, at + 2.4);
        osc.connect(g).connect(out);
        osc.start(at);
        osc.stop(at + 2.5);
      });
    }
  };
}

export const AMBIENT_LEVEL = 0.16;
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let scape: Soundscape | null = null;
let level = 1;
let age = 0;

export function setAmbientVolume(v: number) {
  level = v;
  if (ctx && master) master.gain.setTargetAtTime(AMBIENT_LEVEL * v, ctx.currentTime, 0.4);
}

/** Move to the sound of another age (chapter index). */
export function setAmbientAge(next: number) {
  age = next;
  scape?.setAge(next);
}

/** A soft chime: the light has reached a language. */
export function chime() {
  scape?.chime();
}

export function startAmbient() {
  if (ctx) return;
  ctx = new AudioContext();
  master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  master.gain.setTargetAtTime(AMBIENT_LEVEL * level, ctx.currentTime, 1.6);
  scape = buildSoundscape(ctx, master, age);
}

export function stopAmbient() {
  if (!ctx || !master) return;
  const c = ctx;
  master.gain.cancelScheduledValues(c.currentTime);
  master.gain.setTargetAtTime(0, c.currentTime, 0.35);
  ctx = null;
  master = null;
  scape = null;
  setTimeout(() => void c.close(), 1800);
}
