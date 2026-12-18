import { describe, expect, it } from "vitest";
import { methodsContent } from "../src/ui/methods-content";
import { TREE_EDITS_AR, TREE_EDITS_EN, treeTextHidden, withoutTreeText } from "../src/ui/methods-trees";
import { en as EN } from "../src/i18n/en";
import { ar as AR } from "../src/i18n/ar";
import { HIDDEN_TEXT_GROUPS, hiddenTextEdits } from "../src/ui/methods-hidden";
import { GIVONI_LIMITS } from "../src/climate/givoni";

describe("Methods text about hidden trees (UI-2c)", () => {
  it("trees are hidden, so the edits apply", () => expect(treeTextHidden()).toBe(true));

  for (const [name, content, edits] of [["en", methodsContent.en, TREE_EDITS_EN], ["ar", methodsContent.ar, TREE_EDITS_AR]] as const) {
    it(`${name}: every edited text still exists in the content (an edit cannot rot silently)`, () => {
      const all = JSON.stringify(content);
      for (const [from] of edits) expect(all.includes(JSON.stringify(from).slice(1, -1)), from).toBe(true);
    });
    it(`${name}: the edited sections no longer describe trees as a feature`, () => {
      const out = withoutTreeText(content, edits);
      const text = (id: string) => JSON.stringify(out.sections.find((s) => s.id === id));
      const bad = name === "en" ? /tree crown|Tree crowns|and trees|trees applied|no tree\b/ : /تيجان الأشجار|والأشجار|مع الأشجار|ولا شجرة/;
      for (const id of ["sunHours", "radiation", "groundTemp", "outdoorComfort", "solarAccess"]) expect(text(id), id).not.toMatch(bad);
    });
  }

  it("a removed paragraph leaves no empty item behind", () => {
    const out = withoutTreeText({ a: ["x one two", "drop me", "y"] }, [["drop me", ""], ["one", "1"]]);
    expect(out.a).toEqual(["x 1 two", "y"]);
  });

  it("panel intros do not promise trees", () => {
    for (const L of [EN, AR]) {
      expect(L.groundTemp.intro).not.toMatch(/trees|الأشجار/);
      expect(L.outdoorComfort.intro).not.toMatch(/trees|الأشجار/);
    }
  });
});

describe("Methods text about other hidden tools (review ACC-10)", () => {
  for (const [name, content, lang] of [["en", methodsContent.en, "en"], ["ar", methodsContent.ar, "ar"]] as const) {
    it(`${name}: every edited text still exists, and the visible sections no longer offer daylight or energy runs`, () => {
      const all = JSON.stringify(content);
      for (const g of HIDDEN_TEXT_GROUPS) for (const [from] of g[lang]) expect(all.includes(JSON.stringify(from).slice(1, -1)), from).toBe(true);
      // Daylight and the energy studies are hidden now, so their edits apply.
      expect(hiddenTextEdits(lang).length).toBe(HIDDEN_TEXT_GROUPS.reduce((n, g) => n + g[lang].length, 0));
      const out = withoutTreeText(content, hiddenTextEdits(lang));
      const text = (id: string) => JSON.stringify(out.sections.find((s) => s.id === id));
      const bad = lang === "en" ? /daylight study|Energy simulations|Three analyses|use the materials: daylight/ : /دراسة الإضاءة الطبيعية|حسابات الطاقة|ثلاث دراسات/;
      for (const id of ["model", "materials"]) expect(text(id), id).not.toMatch(bad);
      // What stays true: ground temperature and outdoor comfort use the materials.
      expect(text("materials")).toMatch(lang === "en" ? /Two analyses use the materials: ground temperature .* and outdoor comfort/ : /تستعمل دراستان المواد: حرارة الأرض .*والراحة الخارجية/);
    });
  }
});

describe("Givoni comfort zone limits on the Methods page (review ACC-8)", () => {
  it("states the drawn zone from the code's limits, and which limits are Noor's assumptions", () => {
    const L = GIVONI_LIMITS;
    for (const [content, assume] of [[methodsContent.en, "Noor's own assumptions"], [methodsContent.ar, "افتراضات نور"]] as const) {
      const limits = content.sections.find((s) => s.id === "psychro")!.limits.join(" ");
      expect(limits).toContain(`[[${L.comfortTmin}–${L.comfortTmax} °C]]`);
      expect(limits).toContain(`[[${L.comfortWbreak} g/kg]]`);
      expect(limits).toContain(`[[${L.comfortTmax - L.slope * (L.comfortWmax - L.comfortWbreak)} °C]]`); // 27 °C at 17 g/kg
      expect(limits).toContain(`[[${L.slope} K]]`);
      expect(limits).toContain(`[[${L.massTmax} °C]]`);
      expect(limits).toContain(assume);
    }
    expect(L.comfortTmax - L.slope * (L.comfortWmax - L.comfortWbreak)).toBe(27);
  });
});
