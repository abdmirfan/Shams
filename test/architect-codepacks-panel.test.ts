import { describe, expect, it, vi } from "vitest";

class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  className = "";
  constructor(public tag: string) {}
  get firstChild() { return this.children[0] ?? null; }
  get parentElement() { return null; }
  append(...c: (FakeEl | string)[]) { this.children.push(...c); }
  removeChild(c: FakeEl | string) { this.children.splice(this.children.indexOf(c), 1); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  addEventListener(k: string, f: (e: unknown) => void) { (this.listeners[k] ??= []).push(f); }
  /** Simulates a user choosing a value in a <select>. */
  choose(v: string) { this.attrs.value = v; for (const f of this.listeners.change ?? []) f({ target: { value: v } }); }
  set textContent(v: string) { this.children = [v]; }
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  all(): FakeEl[] { return [this, ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.all()))]; }
}

const setup = () => {
  const store: Record<string, string> = {};
  vi.stubGlobal("localStorage", { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } });
  vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t), documentElement: {} });
};
const tick = () => new Promise((r) => setTimeout(r, 0));
// 25 °C all year with light winter rain (0.01 mm/h Nov-Feb): zone 1B. An all-zero rain column would be "no data".
const hot = () => ({ dryBulb: new Float32Array(8760).fill(25), rain: Float32Array.from({ length: 8760 }, (_, h) => (h < 1416 || h >= 7296 ? 0.01 : 0)), lat: 33.3, label: "Baghdad ERA5 2026.2d" });

describe("code-pack panel", () => {
  it("follows the AnalysisModule contract (reports tab, settings round-trip, never running)", async () => {
    setup();
    const { CODEPACKS_MODULE } = await import("../src/architect/codepacks/module");
    const { ALL_ANALYSES, ANALYSES } = await import("../src/ui/analyses");
    expect(ALL_ANALYSES).toContain(CODEPACKS_MODULE);
    expect(ANALYSES).not.toContain(CODEPACKS_MODULE); // hidden for now (src/ui/analyses/hidden.ts)
    expect(CODEPACKS_MODULE.id).toBe("codePacks");
    expect(CODEPACKS_MODULE.tab).toBe("reports");
    expect(CODEPACKS_MODULE.title()).toBe("Code packs");
    const host = { site: () => ({ site: { id: "baghdad", lat: 33.3, name: { en: "Baghdad", ar: "بغداد" } }, north: 0, release: null }), markDirty: vi.fn(), services: {} } as never;
    const p = CODEPACKS_MODULE.create(host);
    expect(p.isRunning()).toBe(false);
    p.applySettings!({ pack: "gulf", extras: ["international"], options: { gulf: { level: "golden" } } });
    expect(p.getSettings!()).toMatchObject({ v: 1, pack: "gulf", extras: ["international"], options: { gulf: { level: "golden" } } });
    const { activeSettings } = await import("../src/architect/codepacks/active");
    expect(activeSettings().pack).toBe("gulf");
    p.applySettings!(undefined);
    expect(activeSettings().pack).toBe("noor-defaults");
    p.dispose();
  });

  it("shows the zone, Noor defaults, then a pack's rows with status and scoped verdicts, quickly", async () => {
    setup();
    const { CodePackPanel } = await import("../src/architect/codepacks/panel");
    const edits = vi.fn();
    const panel = new CodePackPanel({ climate: async () => hot(), climateKey: () => "baghdad@", onEdit: edits, today: () => "2026-12-11" });
    const root = new FakeEl("div");
    panel.renderPanel(root as never);
    await tick();
    expect(root.all().find((e) => e.attrs["data-role"] === "zone-line")!.textContent).toContain("1B");
    expect(root.textContent).toContain("No envelope limits are checked");
    expect(root.textContent).not.toMatch(/LEED|EN 17037|TM52|overheating|green-building/); // the Noor defaults text names no hidden tool (UI-2b)
    const t0 = performance.now();
    panel.applySettings({ pack: "eu-uk", extras: ["iraq"], buildingType: "nonDwelling" });
    expect(performance.now() - t0).toBeLessThan(100);
    const row = (id: string) => root.all().find((e) => e.attrs["data-req"] === id)!;
    expect(row("uk.adl2-2021.t4-1.wall").attrs).toMatchObject({ "data-status": "verified", "data-verdict": "exceeds" });
    expect(row("uk.adl2-2021.t4-1.wall").attrs.style ?? "").not.toContain("opacity");
    expect(row("uk.adl2-2021.t4-1.wall").textContent).toContain("para 4.5, Table 4.1");
    expect(row("uk.adl2-2026.t3-1.wall").textContent).toContain("takes effect");
    expect(row("uk.adl2-2026.t3-1.wall").textContent).toContain("would exceed");
    // TM52/TM59 and EN 17037 rows belong to hidden tools (overheating, daylight): not listed (UI-2b).
    expect(row("cibse.tm52.c1.share")).toBeUndefined();
    expect(row("cibse.tm59.b.limit-c")).toBeUndefined();
    expect(row("en17037.a1")).toBeUndefined();
    expect(row("iso13788.phi-si-cr")).toBeDefined(); // condensation is a visible tool: its row stays
    expect(row("iq508.shgc").textContent).toContain("unconfirmed reading");
    expect(row("iq508.shgc").textContent).toContain("source not available");
    expect(row("iq508.shgc").attrs.style).toContain("opacity");
    expect(row("iq501.t4-8-1.roof").attrs).toMatchObject({ "data-status": "verified" });
    expect(root.all().filter((e) => e.attrs["data-pack"] === "iraq" && e.tag === "section")).toHaveLength(1);
    expect(root.textContent).toContain("Not a compliance certificate");
    // B2: after applySettings, the first edit through the UI must reach the store, notify listeners
    // and mark the project dirty (the panel's settings must not alias the store's).
    const { onActivePacks, activeSettings } = await import("../src/architect/codepacks/active");
    const heard = vi.fn();
    const off = onActivePacks(heard);
    const sel = (role: string) => root.all().find((e) => e.attrs["data-role"] === role)!;
    sel("building-type").choose("dwelling");
    expect(edits).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(activeSettings().buildingType).toBe("dwelling");
    // A construction change is an edit (project dirty) and changes the row, but no check depends on it.
    sel("construction-wall").choose("wall-block-200");
    expect(edits).toHaveBeenCalledTimes(2);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(activeSettings().constructions.wall).toBe("wall-block-200");
    expect(row("uk.adl1-2021.t4-1.wall").textContent).toContain("Hollow concrete block");
    off();
    panel.dispose();
  });

  it("Arabic: labels in Arabic, code names and numbers isolated left-to-right", async () => {
    setup();
    const { setLang } = await import("../src/i18n");
    const { CodePackPanel } = await import("../src/architect/codepacks/panel");
    setLang("ar");
    try {
      const panel = new CodePackPanel({ climate: async () => hot(), climateKey: () => "k", today: () => "2026-12-11" });
      const root = new FakeEl("div");
      panel.renderPanel(root as never);
      panel.applySettings({ pack: "gulf", options: { gulf: { jurisdiction: "dubai" } } });
      await tick();
      expect(root.textContent).toContain("حِزم الكودات");
      const r = root.all().find((e) => e.attrs["data-req"] === "dubai.safat2.501-01.t1.wall.silver")!;
      expect(r.textContent).toContain("جدار خارجي");
      expect(r.textContent).toContain("⁦Dubai Green Building System (Al Sa'fat)⁩");
      expect(r.textContent).toContain("⁦≤ 0.57 W/m²K⁩");
      expect(root.all().find((e) => e.attrs["data-role"] === "zone-line")!.textContent).toContain("⁦1B⁩");
      panel.dispose();
    } finally { setLang("en"); }
  });

  it("a climate failure is reported, not thrown", async () => {
    setup();
    const { CodePackPanel } = await import("../src/architect/codepacks/panel");
    const panel = new CodePackPanel({ climate: async () => { throw new Error("no file"); }, today: () => "2026-12-11" });
    const root = new FakeEl("div");
    panel.renderPanel(root as never);
    await tick();
    expect(root.textContent).toContain("Climate zone not available: no file");
  });
});
