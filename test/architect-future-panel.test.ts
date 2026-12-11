import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { DeltaFile } from "../src/architect/future/cmip6";
import { ensembleDeltas, ensembleModels, morphLabel, LICENCE_URL, TCR_SOURCES } from "../src/architect/future/cmip6";
import { morphEpw } from "../src/architect/future/morph";
import { computeFuture, futureFileName, hasCity } from "../src/architect/future/compute";
import { defaultSettings, normalizeSettings } from "../src/architect/future/settings";
import { deltaVersionOf, futureEpwText, makeRecipe, MORPH_METHOD } from "../src/architect/future/recipe";
import { chartSvg, describe as describeRun, monthRows, summaryRows } from "../src/architect/future/format";
import { CMIP6_CREDITS } from "../src/architect/future/credits";
import { AR, EN } from "../src/architect/future/strings";
import { runFutureJob } from "../src/architect/future/run";
import { FutureClient, FutureWorkerError } from "../src/architect/future/client";
import { parseEpw } from "../src/climate/epw";

const root = join(__dirname, "..");
const root_ = root;
const BASE = readFileSync(join(root, "data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw"), "utf8");
const F = JSON.parse(readFileSync(join(root, "data/future/cmip6-deltas.json"), "utf8")) as DeltaFile;
const S = defaultSettings();

/** The script's canonical JSON (sorted keys, no spaces) of the file without "sha256" and "created". */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

describe("future settings", () => {
  it("defaults and normalisation", () => {
    expect(S).toEqual({ v: 1, scenario: "ssp245", horizon: "2050", ensemble: "screened" });
    expect(normalizeSettings(null)).toEqual(S);
    expect(normalizeSettings({ scenario: "x", horizon: 2050, ensemble: "all" })).toEqual({ ...S, ensemble: "all" });
    expect(normalizeSettings({ scenario: "ssp585", horizon: "2080" })).toMatchObject({ scenario: "ssp585", horizon: "2080" });
  });
  it("strings: same keys in EN and AR", () => {
    expect(Object.keys(AR).sort()).toEqual(Object.keys(EN).sort());
    expect(AR.notes).toHaveLength(EN.notes.length);
    expect(AR.months).toHaveLength(12);
  });
});

describe("future result", () => {
  const t0 = performance.now();
  const r = computeFuture(BASE, F, "baghdad", S);
  const ms = performance.now() - t0;
  it("the compute is heavy enough to need the worker; the panel never runs it on the UI thread", () => {
    computeFuture(BASE, F, "baghdad", S); // warm
    const t = performance.now();
    computeFuture(BASE, F, "baghdad", S);
    console.log(`future compute: first ${ms.toFixed(0)} ms, warm ${(performance.now() - t).toFixed(0)} ms (Node; runs in a Web Worker in the app)`);
    const panelSrc = readFileSync(join(root, "src/architect/future/panel.ts"), "utf8");
    expect(panelSrc).not.toMatch(/computeFuture\s*\(/);
    expect(panelSrc).toContain("FutureClient");
  });
  it("runFutureJob (the worker's job) gives the same result and reports unknown city / no base", async () => {
    const o = await runFutureJob({ baseText: BASE, siteId: "baghdad", settings: S }, F);
    expect(o.status === "ok" && o.result.text).toBe(r.text);
    expect((await runFutureJob({ baseText: BASE, siteId: "atlantis", settings: S }, F)).status).toBe("unknownCity");
    expect((await runFutureJob({ baseText: null, siteId: "baghdad", settings: S }, F)).status).toBe("noBase");
    expect((await new FutureClient().run({ baseText: null, siteId: "atlantis", settings: S })).status).toBe("unknownCity");
  });
  it("summary agrees with an independent computation from the morphed file", () => {
    const { deltas, models } = ensembleDeltas(F, "baghdad", "ssp245", "2050", "screened");
    const text = morphEpw(BASE, deltas, morphLabel(F, "ssp245", "2050", models, "screened")).text;
    expect(text).toBe(r.text);
    const b = parseEpw(BASE).dryBulb, f = parseEpw(text).dryBulb;
    let sb = 0, sf = 0, b35 = 0, f35 = 0, b40 = 0, f40 = 0;
    for (let i = 0; i < 8760; i++) { sb += b[i]; sf += f[i]; if (b[i] > 35) b35++; if (f[i] > 35) f35++; if (b[i] > 40) b40++; if (f[i] > 40) f40++; }
    expect(r.annual.dTmean).toBeCloseTo((sf - sb) / 8760, 9);
    expect(r.annual.h35).toEqual([b35, f35, f35 - b35]);
    expect(r.annual.h40).toEqual([b40, f40, f40 - b40]);
    expect(r.annual.dTmean).toBeGreaterThan(0.5);
    expect(r.annual.h35[2]).toBeGreaterThan(0);
    expect(r.annual.dHottest).toBeCloseTo(Math.max(...r.futureT) - Math.max(...r.baseT), 9);
    expect(r.annual.solarRatio).toBeGreaterThan(0.8);
    expect(r.annual.windRatio).toBeGreaterThan(0.8);
    expect(r.dT).toHaveLength(12);
    expect(r.models.length).toBe(12);
    expect(r.models).toContain("FGOALS-g3");
  });
  it("formats rows, summary and chart", () => {
    expect(monthRows(r, EN)).toHaveLength(12);
    expect(summaryRows(r, AR)).toHaveLength(8);
    const en = summaryRows(r, EN);
    expect(en[0].note).toBe(`\u206612\u2069 models: \u2066${r.spread.dTmean.min > 0 ? "+" : ""}${r.spread.dTmean.min.toFixed(1)} K\u2069 to \u2066+${r.spread.dTmean.max.toFixed(1)} K\u2069`);
    expect(en[4].value).toContain("percentage points");
    expect(en[6].value).toMatch(/^\u2066× \d\.\d\d \([+−]?\d+ %\)\u2069$/);
    expect(summaryRows(r, AR)[4].value).toContain("نقطة مئوية");
    expect(chartSvg(r, EN)).toMatch(/^<svg[\s\S]*<\/svg>$/);
    expect(chartSvg(r, EN)).not.toContain("NaN");
    // Arabic ticks: the app's month numerals, no ambiguous three-letter cuts of the Levantine names
    expect(chartSvg(r, AR)).toContain(">12</text>");
    expect(chartSvg(r, AR)).not.toContain(">كان<");
    expect(new Set(AR.monthTicks).size).toBe(12);
    expect(new Set(EN.monthTicks).size).toBe(12);
  });
  it("file name", () => {
    expect(r.fileName).toBe("IRQ_Baghdad_ERA5-Shams_2026.2_SSP245-2050.epw");
    expect(futureFileName(parseEpw(BASE), { ...S, scenario: "ssp585", horizon: "2080" })).toBe("IRQ_Baghdad_ERA5-Shams_2026.2_SSP585-2080.epw");
  });
});

describe("unknown city and attribution", () => {
  it("reports an unknown site", () => {
    expect(hasCity(F, "baghdad")).toBe(true);
    expect(hasCity(F, "atlantis")).toBe(false);
    expect(() => computeFuture(BASE, F, "atlantis", S)).toThrow(/no future-climate signals for atlantis/);
    expect(EN.unknownCity).toContain("no nearby city");
  });
  it("attribution is in the EPW header COMMENTS 1: one field, licence URL, institutions, changes, pointer to the full list", () => {
    for (const ens of ["screened", "all"] as const) {
      const r = computeFuture(BASE, F, "baghdad", { ...S, ensemble: ens });
      const lines = r.text.split(/\r?\n/);
      const c1 = lines.find((l) => l.startsWith("COMMENTS 1"))!;
      const c2 = lines.find((l) => l.startsWith("COMMENTS 2"))!;
      expect(c1.split(",")).toHaveLength(2); // the comment stays one EPW field
      expect(c2.split(",")).toHaveLength(2);
      expect(c1).toContain("Contains CMIP6 model output (Eyring et al. 2016 doi:10.5194/gmd-9-1937-2016;");
      expect(c1).toContain(`licensed CC BY 4.0 ${LICENCE_URL.ccBy}`);
      expect(c1).toContain("Changed by Noor: monthly change factors 2041-2070 vs 2011-2025");
      expect(c1).toContain("Noor Methods/credits (CMIP6-CREDITS.txt)");
      expect(c1).toContain("ACCESS-CM2 (CSIRO-ARCCSS)");
      for (const m of r.models) expect(c1).toContain(m);
      expect(c1.includes(`GISS-E2-1-G: CC0 1.0 ${LICENCE_URL.cc0}`)).toBe(r.models.includes("GISS-E2-1-G"));
      expect(c2).toContain("Future file: the base typical year above; morphed by Noor (CMIP6-SSP245-2050); a projection; not a forecast.");
      expect(c1.length).toBeLessThan(ens === "all" ? 2400 : 1900);
    }
  });
});

describe("recipe", () => {
  const rec = makeRecipe({ ...S, scenario: "ssp585", horizon: "2080" }, "baghdad", "2026.2", F);
  it("is deterministic, records the models and matches the panel's file", () => {
    expect(rec.method).toBe(MORPH_METHOD);
    expect(rec.models).toEqual(ensembleModels(F, "screened"));
    expect(rec.deltaVersion).toBe(`sha256:${F.sha256}`);
    const a = futureEpwText(rec, BASE, F), b = futureEpwText(rec, BASE, F);
    expect(a.text).toBe(b.text);
    expect(a.models).toEqual(rec.models);
    expect(computeFuture(BASE, F, "baghdad", { ...S, scenario: "ssp585", horizon: "2080" }).text).toBe(a.text);
  });
  it("throws RangeError on a mismatched version, method, site, model list, scenario, horizon or model set", () => {
    expect(() => futureEpwText({ ...rec, deltaVersion: "sha256:00" }, BASE, F)).toThrow(/delta file/);
    expect(() => futureEpwText({ ...rec, method: "belcher2005-v1" }, BASE, F)).toThrow(/method/);
    expect(() => futureEpwText({ ...rec, site: "atlantis" }, BASE, F)).toThrow(/atlantis/);
    expect(() => futureEpwText({ ...rec, models: rec.models.slice(1) }, BASE, F)).toThrow(/models/);
    expect(() => futureEpwText({ ...rec, scenario: "ssp370" as never }, BASE, F)).toThrow(RangeError);
    expect(() => futureEpwText({ ...rec, horizon: "2060" as never }, BASE, F)).toThrow(RangeError);
    expect(() => futureEpwText({ ...rec, ensemble: "hot" as never }, BASE, F)).toThrow(RangeError);
    // a changed delta file (same day, other content) is caught by the hash
    const G = JSON.parse(JSON.stringify(F)) as DeltaFile;
    G.models["MIROC6"].deltas.ssp585["2080"].tas[0][0] += 0.1;
    const { sha256: _old, created: _c, ...body } = G as unknown as Record<string, unknown>;
    G.sha256 = createHash("sha256").update(canonical(body), "utf8").digest("hex");
    expect(() => futureEpwText(rec, BASE, G)).toThrow(/delta file/);
  });
});

describe("model spread", () => {
  it("min <= ensemble <= max for the annual and hottest-month change; matches each model's own deltas", () => {
    for (const [sc, hz] of [["ssp245", "2050"], ["ssp585", "2080"]] as const) {
      const r = computeFuture(BASE, F, "baghdad", { ...S, scenario: sc, horizon: hz });
      const { dTmean, dHottest } = r.spread;
      expect(dTmean.min).toBeLessThanOrEqual(r.annual.dTmean + 0.01);
      expect(dTmean.max).toBeGreaterThanOrEqual(r.annual.dTmean - 0.01);
      expect(dHottest.min).toBeLessThanOrEqual(r.annual.dHottest + 0.05);
      expect(dHottest.max).toBeGreaterThanOrEqual(r.annual.dHottest - 0.05);
      expect(dTmean.above + dTmean.below).toBeLessThanOrEqual(r.models.length);
      expect(dTmean.max - dTmean.min).toBeGreaterThan(0.3);
      const { perModel } = ensembleDeltas(F, "baghdad", sc, hz, "screened");
      const ann = perModel.map((d) => d.tas.reduce((p, x) => p + x, 0) / 12);
      expect(Math.abs(Math.min(...ann) - dTmean.min)).toBeLessThan(0.05); // hour- vs month-weighted
    }
  });
});

describe("delta file version, credits and attribution", () => {
  it("stored content hash matches the canonical JSON; recipe uses it", () => {
    const { sha256, created, ...body } = F as unknown as Record<string, unknown>;
    expect(created).toBeTruthy();
    expect(createHash("sha256").update(canonical(body), "utf8").digest("hex")).toBe(sha256);
    expect(deltaVersionOf(F)).toBe(`sha256:${F.sha256}`);
    expect(() => deltaVersionOf({ ...F, sha256: undefined })).toThrow(RangeError);
  });
  it("CV pinned to a commit; every licensed model has institutions and CMIP + ScenarioMIP data citations", () => {
    expect(F.cv?.commit).toMatch(/^[0-9a-f]{40}$/);
    for (const u of F.cv!.files) expect(u).toContain(F.cv!.commit);
    for (const [name, m] of Object.entries(F.models)) {
      if (!m.licence_ok) continue;
      expect(m.institutions?.length, name).toBeGreaterThan(0);
      const acts = new Set((m.citations ?? []).map((c) => c.activity));
      expect([...acts].sort(), name).toEqual(["CMIP", "ScenarioMIP"]);
      for (const c of m.citations!) {
        expect(c.doi, name).toMatch(/^10\.22033\/ESGF\/CMIP6\.\d+$/);
        expect(c.text, name).toMatch(/model output/); // the Citation Service's own title (GFDL-CM4 CMIP: "model output" only)
        expect(c.text, name).toContain(c.institution);
      }
      expect(TCR_SOURCES[name], name).toBeDefined();
    }
  });
  it("panel credits (UI thread) belong to this delta file and equal CMIP6-CREDITS.txt", () => {
    expect(CMIP6_CREDITS.deltaSha256).toBe(F.sha256);
    expect(CMIP6_CREDITS.text).toBe(readFileSync(join(root, "data/future/CMIP6-CREDITS.txt"), "utf8"));
    const t = CMIP6_CREDITS.text;
    for (const s of [LICENCE_URL.ccBy, LICENCE_URL.cc0, "World Climate Research Programme", "Earth System Grid Federation", "10.5194/gmd-9-1937-2016", "10.5194/gmd-9-3461-2016", F.cv!.commit]) expect(t).toContain(s);
    for (const name of ensembleModels(F, "all")) {
      expect(t).toContain(`- ${name} [`);
      for (const c of F.models[name].citations!) expect(t).toContain(c.doi);
    }
    expect(Object.keys(CMIP6_CREDITS.models).sort()).toEqual(ensembleModels(F, "all"));
  });
});

describe("Arabic wording", () => {
  it("year and number ranges are isolated left-to-right runs", () => {
    for (const t of [AR.horizons["2050"], AR.horizons["2080"], AR.legendBase, AR.ensembles.screened, AR.descScreened, AR.notes[2], AR.notes[3]])
      expect(t).toMatch(/\u2066[\d.]+–[\d.]+( K)?\u2069/);
  });
  it("the run description is worded in Arabic, with isolated numbers", () => {
    const r = computeFuture(BASE, F, "baghdad", S);
    const ar = describeRun(r, AR);
    expect(ar).toContain("متوسط");
    expect(ar).toContain("\u20662041–2070\u2069");
    expect(ar).not.toMatch(/mean of|screened/);
    expect(describeRun(r, EN)).toContain("screened by transient climate response (TCR)");
    expect(EN.ensembles.screened).toContain("transient climate response (TCR)");
  });
});

/** Just enough DOM for ui/dom's h() and the panel (no DOM library in this project's tests). */
class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  className = "";
  innerHTML = "";
  constructor(public tag: string) {}
  get firstChild() { return this.children[0] ?? null; }
  append(...c: (FakeEl | string)[]) { this.children.push(...c); }
  removeChild(c: FakeEl | string) { this.children.splice(this.children.indexOf(c), 1); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener() {}
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
}

describe("panel", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const stub = () => {
    const docEl = { lang: "en", dir: "ltr" };
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t), documentElement: docEl });
  };
  it("shows the CMIP6 credit before any run; a language switch redraws without a new job", async () => {
    stub();
    const { FuturePanel } = await import("../src/architect/future/panel");
    const { setLang } = await import("../src/i18n");
    const jobs: unknown[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const panel = new FuturePanel({
      baseText: async () => BASE,
      site: () => ({ id: "baghdad", name: "Baghdad" }),
      compute: async (job) => { jobs.push(job); await gate; return runFutureJob(job, F); },
    });
    const root = new FakeEl("div");
    panel.renderPanel(root as never);
    expect(root.textContent).toContain(LICENCE_URL.ccBy); // before the job finished
    expect(root.textContent).toContain("World Climate Research Programme");
    release();
    await settle(); await settle();
    expect(jobs).toHaveLength(1);
    expect(root.textContent).toContain("\u206612\u2069 models: ");
    setLang("ar");
    await settle();
    expect(jobs).toHaveLength(1);
    expect(root.textContent).toContain("نموذجاً");
    expect(root.textContent).toContain("نقطة مئوية");
    setLang("en");
    panel.dispose();
    vi.unstubAllGlobals();
  });
  it("a worker failure is shown, not run on the UI thread", async () => {
    stub();
    const { FuturePanel } = await import("../src/architect/future/panel");
    const panel = new FuturePanel({
      baseText: async () => BASE,
      site: () => ({ id: "baghdad", name: "Baghdad" }),
      compute: async () => { throw new FutureWorkerError("test"); },
    });
    const root = new FakeEl("div");
    panel.renderPanel(root as never);
    await settle(); await settle();
    expect(root.textContent).toContain(EN.workerFailed);
    panel.dispose();
    vi.unstubAllGlobals();
    expect(readFileSync(join(root_, "src/architect/future/client.ts"), "utf8")).not.toMatch(/broken = true/);
  });
  it("S7: after a cancelled 'Use for this project' the buttons are enabled again", async () => {
    class El extends FakeEl {
      on: Record<string, (e: unknown) => void> = {};
      disabled?: boolean;
      addEventListener(k: string, f: (e: unknown) => void) { this.on[k] = f; }
      all(): El[] { return [this, ...this.children.flatMap((c) => (typeof c === "string" ? [] : (c as El).all()))]; }
      querySelectorAll(tag: string) { return this.all().filter((e) => e !== this && e.tag === tag); }
    }
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new El(t), documentElement: { lang: "en", dir: "ltr" } });
    const { FuturePanel } = await import("../src/architect/future/panel");
    const { CancelledError } = await import("../src/architect/future/client");
    let reject: (e: unknown) => void = () => {};
    const panel = new FuturePanel({
      baseText: async () => BASE,
      site: () => ({ id: "baghdad", name: "Baghdad" }),
      compute: (job) => runFutureJob(job, F),
      projectFuture: () => null,
      useFuture: () => new Promise((_, rj) => { reject = rj; }),
    });
    const root = new El("div");
    panel.renderPanel(root as never);
    await settle(); await settle();
    const useBtn = () => root.all().find((e) => e.tag === "button" && e.textContent === EN.useForProject)!;
    useBtn().on.click({});
    expect(useBtn().disabled).toBe(true);
    reject(new CancelledError());
    await settle();
    expect(useBtn().disabled).not.toBe(true);
    expect(root.textContent).not.toContain("cancelled");
    panel.dispose();
    vi.unstubAllGlobals();
  });
});
