import { describe, expect, it } from "vitest";
import { groupByTab, MODULE_ICONS } from "../src/ui/ribbon";
import { RIBBON_ICONS } from "../src/ui/ribbon-icons";
import { ALL_ANALYSES } from "../src/ui/analyses/index";
import { en } from "../src/i18n/en";
import { ar } from "../src/i18n/ar";

describe("ribbon", () => {
  it("groups tools by tab in tab order, drops empty tabs, keeps order within a tab", () => {
    const g = groupByTab([
      { id: "export", tab: "reports", label: "", icon: "export" },
      { id: "model", tab: "model", label: "", icon: "layers" },
      { id: "sun", tab: "sun", label: "", icon: "sunpath" },
      { id: "site", tab: "model", label: "", icon: "pin" },
    ]);
    expect(g.map((x) => x.tab)).toEqual(["model", "sun", "reports"]);
    expect(g[0].items.map((i) => i.id)).toEqual(["model", "site"]);
  });
  it("every registered analysis has its own drawn icon", () => {
    for (const m of ALL_ANALYSES) expect(RIBBON_ICONS[MODULE_ICONS[m.id]], m.id).toBeTruthy();
  });
  it("every tab has an English and Arabic name", () => {
    for (const k of Object.keys(en.ribbon)) expect((ar.ribbon as Record<string, string>)[k]).toBeTruthy();
  });
});

describe("ribbon placement (UI-5)", () => {
  it("Massing is on Model & Site; Condensation, Thermal bridges and Carbon are not under Reports & Export", async () => {
    const { ANALYSES } = await import("../src/ui/analyses/index");
    const tab = (id: string) => ANALYSES.find((m) => m.id === id)?.tab;
    expect(tab("massing")).toBe("model");
    for (const id of ["condensationCheck", "thermalBridges", "carbon"]) expect(tab(id), id).toBe("energy");
    expect(ANALYSES.filter((m) => m.tab === "reports").map((m) => m.id).sort()).toEqual(["codePacks", "siteBooklet"]);
  });
});

describe("climate label in Arabic (UI-10)", () => {
  it("drops the English city from an ERA5 label in Arabic only", async () => {
    const { climateLabelFor } = await import("../src/climate/epw");
    expect(climateLabelFor("Baghdad ERA5 2026.2d", "ar")).toBe("ERA5 2026.2d");
    expect(climateLabelFor("Baghdad ERA5 2026.2d", "en")).toBe("Baghdad ERA5 2026.2d");
    expect(climateLabelFor("My site EPW file", "ar")).toBe("My site EPW file");
  });
  it("Arabic has a second plural form for 11 and more objects", () => {
    for (const k of ["selectedLots", "contextLots", "analysisLots"] as const) expect(ar.assign[k]).not.toBe(ar.assign[k.replace("Lots", "Many") as "selectedMany"]);
    expect(ar.glass.foundLots).toContain("عنصراً");
  });
});
