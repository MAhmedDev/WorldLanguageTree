import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateDataset } from "../src/data/validate.ts";
import { buildAtlas } from "../src/data/model.ts";
import { contactIssues, parseContacts } from "../src/data/contacts.ts";
import type { VerificationFile } from "../src/data/schema.ts";
import { loadDataset } from "../scripts/lib.ts";

const input = loadDataset();
const contacts = parseContacts(JSON.parse(readFileSync("data/contacts.json", "utf8")));
const result = validateDataset(input, { allowUnverified: true });
const atlas = buildAtlas({
  families: result.families,
  verifications: input.verifications.map(x => ({ key: x.key, data: x.raw as VerificationFile })),
  contacts
});

describe("threads of contact", () => {
  it("each rests on a verified sentence that names the other language", () => {
    expect(contacts.flatMap(c => contactIssues(c, atlas.nodes).map(i => `${c.from} > ${c.to}: ${i}`))).toEqual([]);
    expect(atlas.contacts.length).toBe(contacts.length);
  });

  it("refuses a thread whose quote, partner or date does not hold", () => {
    const c = contacts.find(x => x.to === "swahili" && x.from === "classical-arabic")!;
    expect(contactIssues({ ...c, quote: "Swahili invented Arabic long ago" }, atlas.nodes).join()).toContain("not in");
    expect(contactIssues({ ...c, named: "Latin" }, atlas.nodes).join()).toContain("does not name");
    expect(contactIssues({ ...c, year: 100 }, atlas.nodes).join()).toContain("not in use");
    expect(contactIssues({ ...c, from: "demotic-egyptian", to: "coptic" }, atlas.nodes).join()).toContain("own ancestor");
  });

  it("never makes two languages relatives", () => {
    const without = buildAtlas({ families: result.families });
    for (const [id, n] of atlas.nodes) expect(n.rootId).toBe(without.nodes.get(id)!.rootId);
  });
});
