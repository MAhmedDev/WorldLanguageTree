/**
 * pnpm check:data [--allow-unverified] [--report]
 * Validates every data file and its verification status. Exits 1 on errors.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { validateDataset } from "../src/data/validate.ts";
import { buildAtlas } from "../src/data/model.ts";
import { contactIssues, parseContacts } from "../src/data/contacts.ts";
import type { VerificationFile } from "../src/data/schema.ts";
import { loadDataset, ROOT, VERIFY_DIR } from "./lib.ts";

const args = new Set(process.argv.slice(2));
const input = loadDataset();
if (!input.glottolog) console.warn("! Glottolog cache missing: run `pnpm glotto fetch` to check glottocodes.");
const result = validateDataset(input, { allowUnverified: args.has("--allow-unverified") });

// threads of contact must rest on verified sentences
const contacts = parseContacts(JSON.parse(readFileSync(join(ROOT, "data/contacts.json"), "utf8")));
const { nodes } = buildAtlas({ families: result.families, verifications: input.verifications.map(v => ({ key: v.key, data: v.raw as VerificationFile })) });
for (const c of contacts)
  for (const message of contactIssues(c, nodes)) {
    const level = args.has("--allow-unverified") && message.endsWith("is not verified") ? "warning" : "error";
    result.issues.push({ level, where: `contacts/${c.from}>${c.to}`, message });
  }

const errors = result.issues.filter(i => i.level === "error");
const warnings = result.issues.filter(i => i.level === "warning");
const showWarnings = args.has("--warnings");
for (const i of errors) console.log(`✗ ${i.where}: ${i.message}`);
if (showWarnings) for (const i of warnings) console.log(`! ${i.where}: ${i.message}`);

const count = (s: string) => result.claims.filter(c => c.status === s).length;
const languoids = result.families.reduce((n, f) => n + f.data.languoids.length, 0);
const works = result.families.reduce((n, f) => n + f.data.languoids.reduce((m, l) => m + l.works.length, 0), 0);
// evidence that goes beyond the pages a claim already cites
const page = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/$/, "");
const sourceUrls = new Map([...result.families, ...result.journeys, ...result.stories].map(f => [f.key, new Map(f.data.sources.map(s => [s.id, page(s.url)]))]));
const evidence = new Map(input.verifications.map(v => [v.key, (v.raw as { claims?: Record<string, { evidence?: string[] }> }).claims ?? {}]));
const furtherSource = result.claims.filter(c => {
  const cited = new Set(c.claim.sources.map(s => sourceUrls.get(c.key)?.get(s)));
  return c.status === "verified" && evidence.get(c.key)?.[c.claim.id]?.evidence?.some(e => !cited.has(page(e)));
}).length;
console.log(
  `\n${result.families.length} family files, ${languoids} languoids, ${works} works, ${result.journeys.length} journeys, ${result.stories.length} story` +
    `\ncontacts: ${contacts.length} threads, each quoting a verified claim` +
    `\nclaims: ${result.claims.length} total · ${count("verified")} verified · ${count("unverified")} unverified · ${count("stale")} stale · ${count("rejected")} rejected` +
    `\nevidence: ${furtherSource} verified claims were also confirmed against a page they do not cite` +
    `\n${errors.length} errors, ${warnings.length} warnings${showWarnings ? "" : " (--warnings to list)"}`
);

if (args.has("--report")) {
  const lines = ["# Verification report", "", `Generated ${new Date().toISOString().slice(0, 10)} by \`pnpm check:data --report\`.`, ""];
  lines.push("| File | Claims | Verified | Unverified | Stale | Rejected |", "|---|---|---|---|---|---|");
  const keys = [...new Set(result.claims.map(c => c.key))];
  for (const k of keys) {
    const cs = result.claims.filter(c => c.key === k);
    const n = (s: string) => cs.filter(c => c.status === s).length;
    lines.push(`| ${k} | ${cs.length} | ${n("verified")} | ${n("unverified")} | ${n("stale")} | ${n("rejected")} |`);
  }
  lines.push("", "Corrections and notes from verifiers live in `verification/<kind>/<file>.json` (`note` fields).", "");
  mkdirSync(VERIFY_DIR, { recursive: true });
  writeFileSync(join(VERIFY_DIR, "REPORT.md"), lines.join("\n"));
  console.log("wrote verification/REPORT.md");
}
process.exit(errors.length ? 1 : 0);
