import { describe, expect, it, vi } from "vitest";
import { AR, EN } from "../src/architect/overheating/strings";
import { buildReport } from "../src/architect/overheating/report";
import { defaultSettings } from "../src/architect/overheating/settings";
import { adaptiveLines, CSV_CHUNK_HOURS, dayLabel, exposureLines, hourlyCsv, hourlyCsvChunked, siteLines, summaryCsv, tm59bLine } from "../src/architect/overheating/format";
import { MAY1, tm52 } from "../src/architect/overheating/criteria";
import { runningMeanHourly } from "../src/architect/overheating/adaptive";
import { siteApplicability } from "../src/architect/overheating/criteria";

const N = 8760;
const fill = (v: number) => new Float32Array(N).fill(v);

/** Baghdad-like synthetic year: daily mean 12 °C in January rising to 36 °C mid-July. */
function baghdadLike(): Float32Array {
  const t = new Float32Array(N);
  for (let h = 0; h < N; h++) {
    const d = Math.floor(h / 24);
    t[h] = 24 - 12 * Math.cos((2 * Math.PI * (d - 15)) / 365) + 7 * Math.sin((2 * Math.PI * ((h % 24) - 9)) / 24);
  }
  return t;
}

describe("overheating strings", () => {
  it("EN and AR have the same keys, no empty text, same list lengths", () => {
    expect(Object.keys(AR).sort()).toEqual(Object.keys(EN).sort());
    for (const [k, v] of Object.entries(AR)) if (typeof v === "string") expect(v.length, k).toBeGreaterThan(0);
    expect(AR.months).toHaveLength(12);
    expect(AR.method).toHaveLength(EN.method.length);
    expect(AR.needs).toHaveLength(EN.needs.length);
    // every placeholder of the English text exists in the Arabic text
    for (const [k, v] of Object.entries(EN)) if (typeof v === "string") for (const m of v.match(/\{\w+\}/g) ?? []) expect((AR as unknown as Record<string, string>)[k], k).toContain(m);
  });
});

describe("site applicability wording", () => {
  it("states the days above 30 °C with dates and the 10-30 °C rule", () => {
    const s = siteApplicability(runningMeanHourly(baghdadLike()));
    expect(s.daysAbove).toBeGreaterThan(30);
    const text = siteLines(s, "climate", "Baghdad ERA5 2026.2", EN).map((l) => l.text).join("\n");
    expect(text).toContain("Baghdad ERA5 2026.2");
    expect(text).toMatch(/On \d+ of 153 days between 1 May and 30 September \(\d+ \w+ to \d+ \w+\) the running mean is above 30 °C/);
    expect(text).toContain("10 to 30 °C");
    expect(siteLines(siteApplicability(fill(20)), "result", "", EN).some((l) => l.kind === "ok")).toBe(true);
    expect(dayLabel(0, EN)).toBe("1 Jan");
    expect(dayLabel(151, EN)).toBe("1 Jun");
    expect(dayLabel(364, AR)).toBe("31 كانون الأول");
  });
});

describe("room wording and CSV", () => {
  const climate = baghdadLike();
  const room = new Float32Array(N);
  for (let h = 0; h < N; h++) room[h] = climate[h] * 0.6 + 12;
  const occ = new Uint8Array(N).map((_, h) => (h % 24 >= 8 && h % 24 < 18 ? 1 : 0));
  const input = { zones: [{ zone: "o1", name: "Office, north", operativeC: room, occupied: occ }, { zone: "b1", name: "Bedroom", operativeC: room, role: "bedroom" as const }], source: "synthetic", freeRunning: true };
  const rep = buildReport(input, defaultSettings(), climate);
  it("TM52 is not applicable in a Baghdad-like summer and no pass is shown", () => {
    const z = rep.zones[0];
    expect(z.adaptive.applicability).toBe("notApplicable");
    const lines = adaptiveLines(z, EN);
    expect(lines[0].text).toMatch(/^Not applicable: on \d+\.\d % of the occupied hours/);
    expect(lines.map((l) => l.text).join(" ")).not.toMatch(/TM52: not overheating/);
    expect(adaptiveLines(z, AR)[0].text).toContain("لا ينطبق");
  });
  it("exposure and TM59 (b) lines", () => {
    const ex = exposureLines(rep.zones[1], EN).map((l) => l.text);
    expect(ex[1]).toContain("assumed");
    expect(ex.some((t) => /^Above 26 °C: \d+ h/.test(t))).toBe(true);
    expect(tm59bLine(rep.zones[1], EN)!.text).toMatch(/TM59 \(b\): \d+ of 3285 night hours/);
    expect(tm59bLine(rep.zones[0], EN)).toBeNull();
  });
  it("summary and hourly CSV", () => {
    const csv = summaryCsv(rep, ["Pre-design check"]).trim().split("\n");
    expect(csv[0]).toBe("# Pre-design check");
    expect(csv[1].split(",")).toContain("hours_above_32c");
    expect(csv[2].startsWith('"Office, north",nonDomestic,')).toBe(true);
    expect(csv).toHaveLength(4);
    const hourly = hourlyCsv(input, runningMeanHourly(climate), rep, []).trim().split("\n");
    expect(hourly).toHaveLength(N + 1);
    expect(hourly[0]).toBe('hour_of_year,running_mean_c,tmax_catII_c,"Office, north operative_c","Office, north occupied",Bedroom operative_c,Bedroom occupied');
    const july = hourly[1 + 200 * 24].split(",");
    expect(july[2]).toBe(""); // Tmax undefined above 30 °C
    expect(hourly[1 + MAY1].split(",")[2]).not.toBe("");
  });
  it("the hourly CSV is built in slices that each stay far below 100 ms (60 rooms), and equals the one-shot CSV", async () => {
    const zones = Array.from({ length: 60 }, (_, i) => ({ zone: `z${i}`, name: `Room ${i}`, operativeC: room, occupied: occ }));
    const big = { zones, source: "synthetic", freeRunning: true };
    const brep = buildReport(big, defaultSettings(), climate);
    const trm = runningMeanHourly(climate);
    const slices: number[] = [];
    let t = performance.now();
    const csv = await hourlyCsvChunked(big, trm, brep, ["x"], async () => { slices.push(performance.now() - t); t = performance.now(); });
    slices.push(performance.now() - t);
    expect(slices).toHaveLength(Math.ceil(8760 / CSV_CHUNK_HOURS));
    console.log(`hourly CSV, 60 rooms: slices ${slices.map((x) => x.toFixed(0)).join(" ")}; max ${Math.max(...slices).toFixed(1)} ms, total ${slices.reduce((a, b) => a + b, 0).toFixed(1)} ms`);
    expect(Math.max(...slices)).toBeLessThan(50); // ≥ 2× margin for a machine twice as slow
    expect(csv).toBe(hourlyCsv(big, trm, brep, ["x"]));
  });
  it("a hot-day partial pass reads as information only; the 20 % rule and S1 rule are Noor's; Arabic list commas and °م", () => {
    expect(EN.method.join(" ")).toMatch(/Noor's own rules, not part of TM52/);
    const t = new Float32Array(N).fill(25);
    for (let h = 151 * 24; h < 156 * 24; h++) t[h] = 32;
    const z = { ...rep.zones[0], role: "nonDomestic" as const, adaptive: tm52(new Float32Array(N).fill(24), null, t) };
    const lines = adaptiveLines(z, EN).map((l) => l.text).join(" | ");
    expect(lines).toMatch(/No pass is given: 120 of the 120 hours left out are on the hottest days/);
    expect(lines).not.toMatch(/not overheating/);
    expect(adaptiveLines(z, EN, false).map((l) => l.text).join(" ")).toMatch(/not the right test/);
    const ar = siteLines(rep.site, "climate", "x", AR)[1].text;
    expect(ar).toContain("، ");
    expect(ar).not.toContain("°C");
  });
});

/** Just enough DOM for ui/dom's h() and the panel. */
class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  className = "";
  value = "";
  constructor(public tag: string) {}
  get firstChild() { return this.children[0] ?? null; }
  append(...c: (FakeEl | string)[]) { this.children.push(...c); }
  removeChild(c: FakeEl | string) { this.children.splice(this.children.indexOf(c), 1); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener() {}
  set textContent(v: string) { this.children = [v]; }
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  all(): FakeEl[] { return [this, ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.all()))]; }
}

describe("overheating panel", () => {
  it("lists what it needs without a result, then shows rooms from an injected source", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t) });
    const { OverheatingPanel } = await import("../src/architect/overheating/panel");
    let input: unknown = null;
    const climate = baghdadLike();
    const panel = new OverheatingPanel({ climate: async () => ({ dryBulb: climate, label: "Baghdad ERA5 2026.2" }), source: () => input as never, save: async () => "x.csv" });
    const root = new FakeEl("div");
    const settle = () => new Promise((r) => setTimeout(r, 0));
    panel.renderPanel(root as never);
    await settle();
    expect(root.all().some((e) => e.attrs["data-role"] === "waiting")).toBe(true);
    expect(root.textContent).toContain("What this check needs");
    expect(root.textContent).toContain("running mean is above 30 °C");
    const t = new Float32Array(N).fill(27);
    input = { zones: [{ zone: "r1", name: "Studio", operativeC: t }], source: "EnergyPlus 24.2.0, free-running", freeRunning: true };
    await panel.compute();
    expect(root.textContent).toContain("Studio");
    expect(root.textContent).toContain("CIBSE TM52 (2013), section 6.1.2");
    expect(root.textContent).toContain("Save summary (CSV)");
    expect(panel.last!.rep.zones[0].exposure.rows[0].hours).toBe(N);
    input = { zones: [{ zone: "bad", operativeC: new Float32Array(5) }], source: "x", freeRunning: true };
    await panel.compute();
    expect(root.textContent).toContain("cannot be used");
    expect(panel.getSettings().thresholds).toEqual([26, 28, 30, 32]);
    panel.applySettings({ thresholds: [25], hours: "all" });
    expect(panel.getSettings()).toMatchObject({ thresholds: [25], hours: "all" });
    panel.dispose();
    vi.unstubAllGlobals();
  });
  it("registers under reports", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { OVERHEATING_MODULE } = await import("../src/architect/overheating/module");
    expect(OVERHEATING_MODULE).toMatchObject({ id: "overheatingCheck", tab: "reports" });
    expect(OVERHEATING_MODULE.title()).toBe("Overheating check");
    vi.unstubAllGlobals();
  });
});
