/**
 * The opening loader is plain HTML in index.html, so it is on screen before any script arrives. Its
 * motion is transform-only, which the browser keeps smooth even while scripts and the map are
 * starting up. It stays until the globe has been drawn completely, then everything appears at once.
 */
const root = () => document.documentElement;
export const isLoading = () => root().hasAttribute("data-loading");

/** the lettering of the opening screen, so it never changes typeface in view */
async function lettering() {
  const sheet = document.querySelector<HTMLLinkElement>("link[data-fonts]");
  if (sheet && sheet.media !== "all") await new Promise(done => ["load", "error"].forEach(e => sheet.addEventListener(e, done, { once: true })));
  await Promise.all([document.fonts.load('500 48px "Cormorant Garamond"'), document.fonts.load('italic 400 24px "Cormorant Garamond"')]);
}
const atMost = (ms: number, p: Promise<unknown>) => Promise.race([p.catch(() => {}), new Promise(done => setTimeout(done, ms))]);

/** Lift the loader. Resolves as the scene starts to appear; safe to call more than once. */
export async function reveal(): Promise<void> {
  await atMost(2500, lettering());
  // two frames, so the work that finished loading is not in the same frame as the fade
  await atMost(200, new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  if (!isLoading()) return;
  root().removeAttribute("data-loading");
  setTimeout(() => document.getElementById("loader")?.remove(), 1200);
}

/** Never leave anyone behind the loader, whatever fails to arrive. */
export const revealAnyway = (ms: number) => setTimeout(() => void reveal(), ms);

/** Start fetching the coastlines now; the map asks for them only once it exists. */
export function warmUp() {
  for (const f of ["land", "lakes", "rivers"]) void fetch(`/geo/${f}.geojson`).then(r => r.arrayBuffer()).catch(() => {});
}
