/**
 * The story is told as one continuous shot: the camera rides the sourced threads between languages,
 * drifts in time with the narrator, and light runs along the threads (see map/GlobeMap.tsx).
 */

/** How long the camera and the time river take to ride to a step. */
export const RIDE_MS = 4600;
/** ...and to pull back to the whole world when an age opens. */
export const PULL_BACK_MS = 2600;

/**
 * On all but small screens a step is composed around the globe: the quotation in a column on its left,
 * the telling on its right. Keep in step with "the composition" in global.css.
 */
export const COLUMNS_MIN = 900;
export const quoteColumn = (width: number) => 20 + Math.min(330, width * 0.24);
export const cardColumn = (width: number) => 84 + Math.min(340, width * 0.3);
