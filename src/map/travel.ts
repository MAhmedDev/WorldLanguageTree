/** Pure camera geometry for the globe: framing points and travelling along sourced arcs. */
import { greatCircle } from "../data/model.ts";

export type LngLat = [number, number];

/**
 * The tightest box around some points, going whichever way round the globe is shorter.
 * East may exceed 180 when the box crosses the antimeridian (Aotearoa to Hawaiʻi).
 */
export function frameBounds(points: { lat: number; lng: number }[]): [LngLat, LngLat] {
  const lngs = points.map(p => p.lng).sort((a, b) => a - b);
  const lats = points.map(p => p.lat);
  // the widest empty stretch of longitude is the part to leave out of the frame
  let west = lngs[0];
  let east = lngs[lngs.length - 1];
  let widest = west + 360 - east;
  for (let i = 1; i < lngs.length; i++) {
    const gap = lngs[i] - lngs[i - 1];
    if (gap > widest) {
      widest = gap;
      west = lngs[i];
      east = lngs[i - 1] + 360;
    }
  }
  return [
    [west, Math.min(...lats)],
    [east, Math.max(...lats)]
  ];
}

/**
 * Centre and zoom that show every point within `halfW` x `halfH` pixels of the view's centre.
 * Worked out on the globe itself. MapLibre's fitBounds adds its padding on top of the padding the
 * map already has, which pushed groups of languages towards the pole.
 */
export function frameCamera(points: { lat: number; lng: number }[], halfW: number, halfH: number, maxZoom: number): { center: LngLat; zoom: number } {
  const [[w, s], [e, n]] = frameBounds(points);
  const center: LngLat = [near((w + e) / 2, 0), (s + n) / 2];
  const rad = Math.PI / 180;
  const lat0 = center[1] * rad;
  let radius = Infinity; // the largest globe, in pixels, that keeps every point inside
  for (const p of points) {
    const lat = p.lat * rad;
    const d = (p.lng - center[0]) * rad;
    const facing = Math.sin(lat0) * Math.sin(lat) + Math.cos(lat0) * Math.cos(lat) * Math.cos(d);
    const x = Math.abs(Math.cos(lat) * Math.sin(d));
    const y = Math.abs(Math.cos(lat0) * Math.sin(lat) - Math.sin(lat0) * Math.cos(lat) * Math.cos(d));
    // points over the horizon cannot be shown: settle for the whole globe
    radius = Math.min(radius, facing < 0.1 ? Math.min(halfW, halfH) : Math.min(halfW / x, halfH / y));
  }
  const zoom = Math.log2((radius * 2 * Math.PI * Math.cos(lat0)) / 512);
  return { center, zoom: Math.max(0.6, Math.min(maxZoom, zoom)) };
}

const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
/** Degrees of longitude nearest to `ref`, so a path never jumps by a full turn. */
const near = (lng: number, ref: number) => lng - 360 * Math.round((lng - ref) / 360);

/** Position a fraction `t` (0..1) of the way along a line, by index: arcs are evenly sampled. */
export function pointAlong(line: LngLat[], t: number): LngLat {
  const x = Math.max(0, Math.min(1, t)) * (line.length - 1);
  const i = Math.min(line.length - 2, Math.floor(x));
  if (i < 0) return line[0];
  const [a, b] = [line[i], line[i + 1]];
  return [a[0] + (near(b[0], a[0]) - a[0]) * (x - i), a[1] + (b[1] - a[1]) * (x - i)];
}

/**
 * A single unbroken camera path: from where the camera is, to the start of the thread,
 * then along the thread. Without a thread it is simply the great circle to `to`.
 * Returns position by eased time; the turn onto the thread is rounded off.
 */
export function travelPath(from: LngLat, to: LngLat, thread?: LngLat[]): (t: number) => LngLat {
  const leg = (a: LngLat, b: LngLat) => greatCircle({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] });
  const legs = thread && thread.length > 1 ? [leg(from, thread[0]), thread] : [leg(from, to)];
  const raw = (s: number): LngLat => {
    if (legs.length === 1) return pointAlong(legs[0], s);
    return s < 0.5 ? pointAlong(legs[0], s * 2) : pointAlong(legs[1], s * 2 - 1);
  };
  return t => {
    const s = smooth(Math.max(0, Math.min(1, t)));
    // the averaging window closes at both ends, so the path starts and finishes exactly on its points
    const w = Math.min(0.12, s, 1 - s);
    const mid = raw(s);
    let lng = 0;
    let lat = 0;
    for (const k of [-1, -0.5, 0, 0.5, 1]) {
      const p = raw(s + k * w);
      lng += near(p[0], mid[0]) / 5;
      lat += p[1] / 5;
    }
    return [lng, lat];
  };
}

/**
 * Radius in pixels of the globe's outline as the camera sees it. `eye` is the camera's distance from
 * the surface: up close the horizon hides part of the sphere, so the outline is not simply its radius.
 */
export function outlineRadius(zoom: number, lat: number, eye: number): number {
  const r = (512 * 2 ** zoom) / (2 * Math.PI) / Math.cos((lat * Math.PI) / 180);
  return (eye * r) / Math.sqrt((eye + r) ** 2 - r ** 2);
}
