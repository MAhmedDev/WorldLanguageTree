import type { Atlas } from "../data/model.ts";

/** The very last card: the whole world, with every thread of contact lit. */
export function isFinale(atlas: Atlas, s: { chapter: number; beat: number } | null): boolean {
  const chapters = atlas.story?.chapters;
  return !!s && !!chapters && s.chapter === chapters.length - 1 && s.beat >= chapters[s.chapter].beats.length;
}
