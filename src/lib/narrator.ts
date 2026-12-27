/**
 * Narration: pre-rendered clips (scripts/narrate.py, local neural voice) played on demand.
 * A clip plays only if its recorded text equals the current, verified narration, so the
 * voice can never say something the screen (and the fact-checker) does not.
 */
type Manifest = Record<string, { file: string; hash: string; text: string }>;

let manifest: Promise<Manifest> | null = null;
let audio: HTMLAudioElement | null = null;
let token = 0;
let volume = 1;
/** true once the current step's clip has really started (not missing, mismatched or blocked) */
let started = false;
/** id of the clip being told, and whether it should be sounding (false while paused, even if still loading) */
let current = "";
let playing = false;

export function clipStarted(): boolean {
  return started;
}

export function setNarratorVolume(v: number) {
  volume = v;
  if (audio) audio.volume = v;
}

/** Pause mid-sentence (resumable). */
export function pauseSpeaking() {
  playing = false;
  audio?.pause();
}

/** Continue the current clip from where it was paused. */
export function resumeSpeaking() {
  playing = true;
  play();
}

function play() {
  const a = audio;
  if (!a || !a.paused || a.ended) return;
  void a
    .play()
    .then(() => {
      if (a === audio) started = true;
    })
    .catch(() => {
      /* autoplay blocked until a user gesture; the next page turn will play */
    });
}

/** How far through the current clip the narrator is, 0..1. */
export function speechProgress(): number {
  return audio && audio.duration > 0 ? audio.currentTime / audio.duration : 0;
}

const loadManifest = () =>
  // the build id busts the browser cache for the index on every deploy
  (manifest ??= fetch(`/audio/narration/manifest.json?v=${__BUILD_ID__}`)
    .then(r => (r.ok ? (r.json() as Promise<Manifest>) : ({} as Manifest)))
    .catch(() => ({}) as Manifest));

export const narrationSupported = () => typeof Audio !== "undefined";

/** Tell a clip, or continue it if it is the one already being told. */
export function speak(id: string, text: string) {
  if (current === id) return resumeSpeaking();
  stopSpeaking();
  const mine = token;
  current = id;
  playing = true;
  void loadManifest().then(m => {
    const clip = m[id];
    if (mine !== token || !clip || clip.text !== text) return;
    // the clip's hash changes whenever its audio is re-rendered, so fixed clips are never served stale
    audio = new Audio(`/audio/narration/${clip.file}?v=${clip.hash}`);
    audio.volume = volume;
    if (playing) play();
  });
}

export function stopSpeaking() {
  token++;
  current = "";
  playing = false;
  started = false;
  if (audio) {
    audio.pause();
    audio = null;
  }
}

export function isSpeaking(): boolean {
  return !!audio && !audio.paused && !audio.ended;
}
