/**
 * The story is told as one continuous shot: the camera rides the sourced threads between languages,
 * drifts in time with the narrator, and light runs along the threads (see map/GlobeMap.tsx).
 */

/** How long the camera and the time river take to ride to a step. */
export const RIDE_MS = 4600;
/** ...and to pull back to the whole world when an age opens. */
export const PULL_BACK_MS = 3600;

/**
 * On all but small screens a step is composed around the globe: the quotation in a column on its left,
 * the telling on its right. Keep in step with "the composition" in global.css.
 */
export const COLUMNS_MIN = 900;
export const quoteColumn = (width: number) => 20 + Math.min(330, width * 0.24);
export const cardColumn = (width: number) => 84 + Math.min(340, width * 0.3);

/**
 * The light of each age, in chapter order: near-dark before writing, then clay, sea, marble,
 * candlelight, ink and paper, and the electric present. Mood only: it says nothing about any place.
 */
export interface AgeLight {
  ocean: string;
  land: string;
  coast: string;
  /** strength of the coastline, 0..1 */
  shine: number;
  /** the glow behind the globe */
  glow: string;
}
export const DAYLIGHT: AgeLight = { ocean: "#070d18", land: "#17191f", coast: "#efcd85", shine: 0.46, glow: "#1d150a" };
const AGES: AgeLight[] = [
  { ocean: "#04070d", land: "#0e0f13", coast: "#b98f55", shine: 0.26, glow: "#100b06" },
  { ocean: "#0a0c12", land: "#211811", coast: "#d99a5c", shine: 0.42, glow: "#2a160a" },
  { ocean: "#06141c", land: "#161a1d", coast: "#e6cb8e", shine: 0.5, glow: "#0d1c20" },
  { ocean: "#0a1020", land: "#201e1d", coast: "#f3dfb2", shine: 0.52, glow: "#241d12" },
  { ocean: "#080c20", land: "#1d1710", coast: "#f2bd5c", shine: 0.56, glow: "#2e1b08" },
  { ocean: "#0c1015", land: "#231d15", coast: "#ecd3a0", shine: 0.54, glow: "#241a0e" },
  { ocean: "#060f1f", land: "#171b24", coast: "#ffe0a0", shine: 0.68, glow: "#1b1a1c" }
];
export const ageLight = (chapter: number | undefined): AgeLight => (chapter === undefined ? DAYLIGHT : (AGES[chapter] ?? DAYLIGHT));
