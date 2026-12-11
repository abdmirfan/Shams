import { describe, expect, it } from "vitest";
import { AnalysisPanels, railId } from "../src/ui/analyses/panels";
import type { AnalysisModule, AnalysisPanel } from "../src/ui/analyses";
import { migrate } from "../src/project/format";

function fake(id: string, log: string[]): AnalysisModule {
  return {
    id, tab: "urban", title: () => id.toUpperCase(),
    create: () => {
      log.push(`create ${id}`);
      let settings: unknown = { n: 0 };
      const p: AnalysisPanel = {
        render: (el) => { el.textContent = id; },
        setActive: (on) => log.push(`${id} ${on ? "on" : "off"}`),
        dispose: () => log.push(`dispose ${id}`),
        isRunning: () => false,
        exportData: () => ({ kind: id } as never),
        onModelChange: () => log.push(`stale ${id}`),
        getSettings: () => settings,
        applySettings: (s) => { settings = s ?? { n: 0 }; log.push(`apply ${id} ${JSON.stringify(s)}`); },
      };
      return p;
    },
  };
}

describe("analysis panels (registry host)", () => {
  it("makes panels on first use, switches them and keeps their settings", () => {
    const log: string[] = [];
    const a = new AnalysisPanels({} as never, [fake("pv", log), fake("svf", log)]);
    expect(a.settings()).toBeUndefined();
    // Settings from a project wait for the panel to be made.
    a.apply({ pv: { n: 5 }, svf: { n: 7 }, old: { kept: true } });
    expect(log).toEqual([]);
    a.show(railId("pv"));
    expect(log).toEqual(["create pv", "apply pv {\"n\":5}", "pv on"]);
    expect(a.exportData()).toEqual({ kind: "pv" });
    a.show("sunHours");
    expect(log.at(-1)).toBe("pv off");
    expect(a.exportData()).toBeNull();
    a.modelChanged();
    expect(log.at(-1)).toBe("stale pv");
    // Settings of panels never opened (svf) and of modules this version lacks (old) are kept.
    expect(a.settings()).toEqual({ pv: { n: 5 }, svf: { n: 7 }, old: { kept: true } });
    const el = { textContent: "" } as HTMLElement;
    a.render(railId("svf"), el);
    expect(el.textContent).toBe("svf");
    // A new project: made panels get undefined (their defaults), pending ones are dropped.
    a.apply(undefined);
    expect(log.filter((l) => l.startsWith("apply")).slice(-2)).toEqual(["apply pv undefined", "apply svf undefined"]);
    expect(a.settings()).toEqual({ pv: { n: 0 }, svf: { n: 0 } });
    expect(a.module("sun")).toBeUndefined();
    expect(a.module(railId("svf"))?.title()).toBe("SVF");
    a.dispose();
    expect(log.slice(-2)).toEqual(["dispose pv", "dispose svf"]);
  });

  it("project files keep the analyses settings, and drop bad keys", () => {
    const base = { schemaVersion: 4, name: "x", created: "", modified: "", site: { id: "baghdad", lat: 33.3, lon: 44.4, tz: 3, elevation: 34 }, north: 0, moment: { month: 6, day: 21, minutes: 720 }, timeOptions: {}, display: "shaded", showSunPath: true, showShadows: true, camera: { position: [0, 0, 0], target: [0, 0, 0], fov: 50 } };
    const s = migrate({ ...base, analyses: { pv: { tilt: 30 }, "bad key!": 1, svf: [1, 2] } });
    expect(s.analyses).toEqual({ pv: { tilt: 30 }, svf: [1, 2] });
    expect(migrate({ ...base, analyses: [1] }).analyses).toBeUndefined();
  });
});
