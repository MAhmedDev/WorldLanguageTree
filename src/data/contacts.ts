/**
 * Threads of contact: what one language gave another (words, a script, texts). They add no claims of
 * their own. Each one points at a verified paragraph and quotes it word for word, and the quote must
 * name the other language, so a thread can only say what the fact-checker has already confirmed.
 *
 * These are never family links. A general name in the quote ("Arabic", "Chinese") stands for the stage
 * of that language in use at the thread's year, and the year is when the paragraph dates the contact, or
 * else when the later of the two languages begins: the thread is drawn from then on.
 */
import * as v from "valibot";
import type { AtlasNode } from "./model.ts";

export const Contact = v.object({
  from: v.string(),
  to: v.string(),
  year: v.pipe(v.number(), v.integer()),
  kind: v.picklist(["words", "script", "texts", "influence"]),
  /** claim id of a verified story paragraph, e.g. "swahili#story:0" */
  claim: v.pipe(v.string(), v.regex(/^[a-z0-9-]+#story:\d+$/)),
  quote: v.pipe(v.string(), v.minLength(20)),
  /** how the quote names the partner of the language it was taken from */
  named: v.string()
});
export type Contact = v.InferOutput<typeof Contact>;

export const contactId = (c: Contact) => `${c.from}>${c.to}:${c.kind}`;

/** Every reason a thread may not be drawn; empty when it is sound. */
export function contactIssues(c: Contact, nodes: Map<string, AtlasNode>): string[] {
  const out: string[] = [];
  const [owner, part] = c.claim.split("#story:");
  const a = nodes.get(c.from);
  const b = nodes.get(c.to);
  if (!a || !b) return [`unknown language ${a ? c.to : c.from}`];
  if (c.from === c.to) out.push("joins a language to itself");
  if (owner !== c.from && owner !== c.to) out.push(`${c.claim} is about neither language`);
  const descends = (n: AtlasNode, from: string) => {
    const seen = new Set<AtlasNode>();
    for (let p = n.parent; p && !seen.has(p); p = p.parent) {
      if (p.l.id === from) return true;
      seen.add(p);
    }
    return false;
  };
  if (descends(a, c.to) || descends(b, c.from)) out.push("joins a language to its own ancestor");
  const text = nodes.get(owner)?.l.story[Number(part)]?.text;
  if (!text?.includes(c.quote)) out.push(`the quote is not in ${c.claim}`);
  if (!c.quote.includes(c.named)) out.push(`the quote does not name ${c.named}`);
  if (nodes.get(owner)?.claims.get(c.claim)?.status !== "verified") out.push(`${c.claim} is not verified`);
  for (const n of [a, b]) {
    if (!n.l.homeland) out.push(`${n.l.id} has no sourced homeland to draw from`);
    if (c.year < n.from || (n.to !== null && c.year > n.to)) out.push(`${n.l.id} is not in use in ${c.year}`);
  }
  return out;
}

export function parseContacts(raw: unknown): Contact[] {
  return v.parse(v.array(Contact), raw);
}
