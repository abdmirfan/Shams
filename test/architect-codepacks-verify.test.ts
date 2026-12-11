import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs tool module without type declarations
import { layoutText, rowsCiting, findValue, describeRow, sideBySide, promote } from "../tools/codepacks/verify-lib.mjs";
import { registry } from "../src/architect/codepacks/registry";
import { validatePack } from "../src/architect/codepacks/format";
import type { CodePack } from "../src/architect/codepacks/types";

const packs = () => registry().packs.map((p) => ({ pack: JSON.parse(JSON.stringify(p)) as CodePack, file: `data/codepacks/${p.id}/2026.12.json` }));
const item = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 1, x, y] });

describe("verify-pdf helpers", () => {
  it("layoutText: one line per baseline, top to bottom, columns kept", () => {
    const t = layoutText([item("0.26", 200, 700), item("Wall", 50, 700.5), item("Roof", 50, 680), item("0.16", 200, 680), item(" ", 10, 10)]);
    const lines = t.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Wall\s+0\.26$/);
    expect(lines[1].indexOf("0.16")).toBe(lines[0].indexOf("0.26"));
  });

  it("rowsCiting: finds the rows whose source URL names this file, or a --match text", () => {
    const all = packs();
    const anyRow = all.flatMap((p) => p.pack.requirements)[0];
    const file = decodeURIComponent(anyRow.source.url.split("?")[0].split("/").pop()!);
    const hits = rowsCiting(all, `/downloads/${file}`);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h: { row: { source: { url: string } } }) => h.row.source.url.includes(file.split(".")[0].slice(0, 10)) || decodeURIComponent(h.row.source.url).includes(file))).toBe(true);
    expect(rowsCiting(all, "/x/unrelated.pdf")).toEqual([]);
    expect(rowsCiting(all, "/x/any.pdf", "EDGE").length).toBeGreaterThan(0);
  });

  it("findValue: whole-number tokens only, with 0.3 also found as 0.30 and 0,3", () => {
    const text = "Wall 0.26\nRoof 0.30\nFloor 1.26 and 0.265\nGlass 0,3";
    expect(findValue(text, 0.26)).toEqual([1]);
    expect(findValue(text, 0.3)).toEqual([2, 4]);
    expect(findValue(text, 20)).toEqual([]);
  });

  it("describeRow and sideBySide: say NOT FOUND when the value is not on the page", () => {
    const x = { packId: "eu-uk", row: packs().find((p) => p.pack.id === "eu-uk")!.pack.requirements.find((r) => r.id === "uk.adl2-2021.t4-1.wall")! };
    expect(describeRow(x, "Wall 0.26").join("\n")).toContain("on this page: line 1");
    expect(describeRow(x, "Wall 0.35").join("\n")).toContain("NOT FOUND");
    const sbs = sideBySide("a\nb", ["r1", "r2", "r3"], 10).split("\n");
    expect(sbs).toHaveLength(3);
    expect(sbs[0]).toMatch(/^ {2}1 a +│ r1$/);
  });

  it("promote: verified rows with reviewer, file hash and page; the pack still validates", () => {
    const all = packs();
    const opts = { by: "A. Reviewer", date: "2026-12-11", file: "ADL2.pdf", sha256: "ab".repeat(32), page: 21 };
    const changed = promote(all, ["uk.adl2-2021.t4-1.wall"], opts);
    expect(changed).toHaveLength(1);
    const r = changed[0].pack.requirements.find((q: { id: string }) => q.id === "uk.adl2-2021.t4-1.wall")!;
    expect(r.status).toBe("verified");
    expect(r.verifiedBy).toContain("A. Reviewer, 2026-12-11: checked against ADL2.pdf (sha256 abababababababab…), page 21");
    expect(validatePack(changed[0].pack)).toMatchObject({ ok: true });
    // A row with no limit needs --set, which drops the candidate.
    const nt = all.flatMap((p) => p.pack.requirements).find((q) => q.status === "not-transcribed" && q.candidate && q.comparison !== "info")!;
    expect(() => promote(all, [nt.id], opts)).toThrow(/--set/);
    const [p2] = promote(all, [nt.id], { ...opts, set: { [nt.id]: 0.5 } });
    expect(p2.pack.requirements.find((q: { id: string }) => q.id === nt.id)).toMatchObject({ status: "verified", limit: 0.5 });
    expect(validatePack(p2.pack)).toMatchObject({ ok: true });
    expect(() => promote(all, ["nope"], opts)).toThrow(/no row/);
    expect(() => promote(all, [nt.id], { ...opts, by: "" })).toThrow(/--by/);
  });
});
