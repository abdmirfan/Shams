import { describe, expect, it } from "vitest";
import { methodsContent } from "../src/ui/methods-content";
import { TREE_EDITS_AR, TREE_EDITS_EN, treeTextHidden, withoutTreeText } from "../src/ui/methods-trees";
import { en as EN } from "../src/i18n/en";
import { ar as AR } from "../src/i18n/ar";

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
