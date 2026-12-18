// The in-app guide "Preparing your model": both languages complete, and the
// lists it quotes come from the importer's own code, so they cannot drift.
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ACCEPTED_EXTENSIONS, guideContent, GUIDE_SECTION_IDS, type Block } from "../src/ui/guide-content";
import { diagramSvg } from "../src/ui/guide-diagrams";
import { GLASS_NAME, GLASS_OPACITY, GLASS_WORDS, isGlassMaterial } from "../src/import/glass";
import { ACCEPT, FORMATS } from "../src/import/pipeline";
import { CONTEXT_WORDS, defaultRole } from "../src/import/types";

const texts = (b: Block): string[] => {
  switch (b.k) {
    case "p": case "note": case "h4": return [b.t];
    case "ul": case "ol": return b.items;
    case "svg": return [b.cap];
    case "methods": return [b.t];
    case "table": return [...b.head, ...b.rows.flat()];
  }
};
const all = (lang: "en" | "ar") => guideContent[lang].sections.flatMap((s) => [s.title, ...s.blocks.flatMap(texts)]);

describe("guide content", () => {
  it("has every section, in both languages, with text", () => {
    for (const lang of ["en", "ar"] as const) {
      const g = guideContent[lang];
      expect(g.sections.map((s) => s.id)).toEqual(GUIDE_SECTION_IDS);
      for (const s of g.sections) {
        expect(s.title.trim().length).toBeGreaterThan(3);
        expect(s.blocks.length).toBeGreaterThan(0);
      }
      for (const t of all(lang)) expect(t.trim().length).toBeGreaterThan(0);
      expect(g.title && g.button && g.intro && g.print && g.close && g.contents).toBeTruthy();
    }
  });
  it("has the same structure in English and Arabic", () => {
    const shape = (l: "en" | "ar") => guideContent[l].sections.map((s) => s.blocks.map((b) => b.k + (b.k === "ul" || b.k === "ol" ? b.items.length : b.k === "table" ? `${b.head.length}x${b.rows.length}` : b.k === "svg" ? b.id : "")));
    expect(shape("ar")).toEqual(shape("en"));
  });
  it("Arabic text is Arabic (not a copy of the English)", () => {
    const en = new Set(all("en"));
    const ar = all("ar");
    const copied = ar.filter((t) => en.has(t) && /[A-Za-z]{4}/.test(t) && !/^(\[\[[^\]]+\]\]\s*)+$/.test(t));
    // Only pure code-like cells (e.g. "-" or format names) may repeat.
    expect(copied.filter((t) => t.length > 12)).toEqual([]);
    expect(ar.join(" ")).toMatch(/[؀-ۿ]/);
  });
  it("every diagram exists", () => {
    for (const lang of ["en", "ar"] as const) for (const s of guideContent[lang].sections) for (const b of s.blocks) if (b.k === "svg") expect(diagramSvg(b.id)).toMatch(/^<svg/);
  });
});

describe("guide matches the code", () => {
  it("the format table covers exactly the accepted extensions", () => {
    expect([...ACCEPTED_EXTENSIONS].sort()).toEqual(Object.keys(FORMATS).sort());
    expect(ACCEPT.split(",").map((e) => e.slice(1)).sort()).toEqual([...ACCEPTED_EXTENSIONS].sort());
    for (const lang of ["en", "ar"] as const) {
      const sec = guideContent[lang].sections.find((s) => s.id === "formats")!;
      const table = sec.blocks.find((b) => b.k === "table") as Extract<Block, { k: "table" }>;
      const listed = table.rows.map((r) => r[0]).join(" ");
      for (const ext of ACCEPTED_EXTENSIONS) expect(listed).toContain(`.${ext}`);
    }
  });
  it("quotes the glass words and opacity of the detector", () => {
    for (const lang of ["en", "ar"] as const) {
      const text = all(lang).join("\n");
      for (const w of GLASS_WORDS) expect(text).toContain(`[[${w}]]`);
      expect(text).toContain(String(GLASS_OPACITY));
    }
    // The regex is built from the same list.
    for (const w of GLASS_WORDS) expect(GLASS_NAME.test(`Mat_${w.toUpperCase()}_01`)).toBe(true);
    expect(GLASS_NAME.test("Concrete")).toBe(false);
  });
  it("quotes the context words, which really make a layer context", () => {
    for (const lang of ["en", "ar"] as const) for (const w of CONTEXT_WORDS) expect(all(lang).join("\n")).toContain(`[[${w}]]`);
    for (const w of CONTEXT_WORDS) expect(defaultRole(`x ${w} y`)).toBe("context");
    expect(defaultRole("Building_A")).toBe("analysis");
    expect(defaultRole("IfcSite")).toBe("context"); // the Revit hint in the guide
  });
});

import { guideToggleLabel, otherGuideLang, resolveGuideLang } from "../src/ui/guide-lang";
import { DIAGRAM_LABELS } from "../src/ui/guide-diagrams";
describe("guide language toggle", () => {
  it("defaults to the app language and remembers a stored choice", () => {
    expect(resolveGuideLang(null, "en")).toBe("en");
    expect(resolveGuideLang(undefined, "ar")).toBe("ar");
    expect(resolveGuideLang("ar", "en")).toBe("ar");
    expect(resolveGuideLang("en", "ar")).toBe("en");
    expect(resolveGuideLang("fr", "ar")).toBe("ar");
  });
  it("the button names the other language", () => {
    expect(guideToggleLabel("en")).toBe("العربية");
    expect(guideToggleLabel("ar")).toBe("English");
    expect(otherGuideLang("en")).toBe("ar");
    expect(otherGuideLang(otherGuideLang("ar"))).toBe("ar");
  });
  it("context and glass layer names drawn in the diagrams are ones the importer recognises", () => {
    for (const l of ["en", "ar"] as const) {
      expect(defaultRole(DIAGRAM_LABELS[l].ctx)).toBe("context");
      expect(defaultRole(DIAGRAM_LABELS[l].terr)).toBe("context");
      expect(defaultRole(DIAGRAM_LABELS[l].bA)).toBe("analysis");
      expect(GLASS_NAME.test(DIAGRAM_LABELS[l].glass)).toBe(true);
    }
  });
  it("names an opaque window part as not glass, as the guide says", () => {
    const m = (name: string) => isGlassMaterial({ name, color: 0, opacity: 1 });
    expect(m("Window_frames")).toBe(false);
    expect(m("Window glass")).toBe(true);
    expect(m("Fiberglass")).toBe(true);
  });
  it("diagram labels switch language", () => {
    expect(Object.keys(DIAGRAM_LABELS.ar).sort()).toEqual(Object.keys(DIAGRAM_LABELS.en).sort());
    expect(diagramSvg("layers", "en")).toContain("Context");
    expect(diagramSvg("layers", "ar")).toContain("محيط");
    expect(diagramSvg("layers", "ar")).not.toContain("Context");
  });
});
