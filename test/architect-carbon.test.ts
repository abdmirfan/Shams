import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { builtinMaterials, CONSTRUCTIONS, getConstruction, prop } from "../src/materials/library";
import type { Construction } from "../src/materials/types";
import { boqCarbon, constructionCarbon, lifeCycleTotal, quantityIn, transportPerTonne, type PropFn } from "../src/architect/carbon/compute";
import { dieselFactor, gridFactor, IRAQ_GRID_2024, operationalCarbon, type OperationalOptions } from "../src/architect/carbon/operational";
import { CARBON_MAP } from "../src/architect/carbon/mapping";
import { CLF, clfFactor, clfMatches, type ClfFile } from "../src/architect/carbon/clf";
import {
  datasetUrl, MemoryStore, OekobaudatClient, OEKOBAUDAT_ATTRIBUTION, oekobaudatFactor, parseDataset, parseSearch, searchUrl, type FetchLike,
} from "../src/architect/carbon/oekobaudat";
import { datasetIndex, resolveFactor } from "../src/architect/carbon/resolve";
import { defaultSettings, normalizeSettings } from "../src/architect/carbon/settings";
import type { CarbonFactor, Module } from "../src/architect/carbon/types";
// @ts-expect-error plain JS tool module
import { convertClf, parseDeclaredUnit } from "../tools/carbon/clf-convert.mjs";
// @ts-expect-error plain JS tool module
import { readCsv } from "../tools/carbon/xlsx.mjs";

const root = join(__dirname, "..");
const fx = (f: string) => JSON.parse(readFileSync(join(root, "tools/carbon/fixtures", f), "utf8"));
const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.abs(b) * rel + 1e-12);

const perKg = (v: number, extra: Partial<Record<Module, number>> = {}): CarbonFactor => ({
  unit: { kind: "kg", amount: 1, raw: "1 kg" }, values: { "A1-A3": v, ...extra },
  source: { kind: "user", label: "test", version: "test", region: "test", attribution: "test" },
});

// ------------------------------------------------------------------ operational
describe("operational carbon (hand calculations)", () => {
  const base: OperationalOptions = {
    annualKwh: 10000, generatorShare: 0.3, litresPerKwh: 0.3, dieselDensity: 0.84, includeLosses: false,
    includeUpstream: false, generatorSector: "residential", gridOverride: null, studyYears: 50,
  };
  it("grid factor is Ember/OWID 2024 Iraq 683.1 g/kWh, with losses 683.1/(1-0.22)", () => {
    expect(IRAQ_GRID_2024.value).toBe(683.1);
    close(gridFactor(base), 0.6831);
    close(gridFactor({ ...base, includeLosses: true }), 0.6831 / 0.78);
    close(gridFactor({ ...base, gridOverride: 500 }), 0.5);
  });
  it("diesel: 0.84 kg/L × 43.0 MJ/kg × 74 100 kg/TJ = 2.676492 kgCO2/L", () => {
    const d = dieselFactor(base);
    close(d.mjPerLitre, 36.12);
    close(d.co2PerLitre, 2.676492);
    // residential CH4 10, N2O 0.6 kg/TJ × GWP100 29.8 / 273 = 461.8 kgCO2e/TJ × 3.612e-5 TJ/L
    close(d.ch4n2oPerLitre, 0.016680216);
    close(d.perKwh, (2.676492 + 0.016680216) * 0.3);
    // energy industries: CH4 3 → (89.4 + 163.8) × 3.612e-5
    close(dieselFactor({ ...base, generatorSector: "energy" }).ch4n2oPerLitre, 253.2 * 3.612e-5);
    // DESNZ 2026 WTT 17.5 kgCO2e/GJ × 0.03612 GJ/L
    close(dieselFactor({ ...base, includeUpstream: true }).upstreamPerLitre, 0.6321);
  });
  it("mix, per year and over the study period", () => {
    const r = operationalCarbon(base);
    const gen = (2.676492 + 0.016680216) * 0.3;
    close(r.perYear.grid, 6831);
    close(r.perYear.generator, 10000 * gen);
    close(r.perYear.mix, 10000 * (0.7 * 0.6831 + 0.3 * gen));
    close(r.overStudy.mix, r.perYear.mix * 50);
    close(r.litresPerYear, 900);
  });
});

// ------------------------------------------------------------------ embodied
describe("embodied carbon per m² (hand calculations)", () => {
  const wall = getConstruction("wall-brick-240")!;
  it("library densities used by the hand calc", () => {
    expect([prop("plaster-cement", "density"), prop("brick-solid", "density"), prop("mortar-cement", "density"), prop("plaster-juss", "density")]).toEqual([1800, 1460, 1800, 980]);
  });
  it("Σ thickness × density × factor, mortar joints by area fraction", () => {
    const r = constructionCarbon(wall, prop, () => perKg(0.2));
    // render 0.02×1800 = 36; brick 0.24×0.85×1460 = 297.84; joints 0.24×0.15×1800 = 64.8; juss 0.02×980 = 19.6
    close(r.massPerM2, 36 + 297.84 + 64.8 + 19.6);
    close(r.perM2["A1-A3"], 0.2 * 418.24);
    expect(r.parts.map((p) => p.material)).toEqual(["plaster-cement", "brick-solid", "mortar-cement", "plaster-juss"]);
    expect(r.incomplete).toEqual([]);
    expect(r.perM2.C3).toBe(0);
  });
  it("factor per m³, per m² and per m²·RSI", () => {
    close(quantityIn({ kind: "m3", amount: 1, raw: "" }, { fraction: 0.85, thickness: 0.24, mass: null })!, 0.204);
    close(quantityIn({ kind: "kg", amount: 1000, raw: "" }, { fraction: 1, thickness: 0.1, mass: 230 })!, 0.23);
    expect(quantityIn({ kind: "m2", amount: 1, raw: "" }, { fraction: 0.5, thickness: 9, mass: null })).toBe(0.5);
    // 50 mm EPS, λ 0.035 → R 1.428571 → 1.428571 units of "1 m² @ RSI-1"
    close(quantityIn({ kind: "m2RSI", amount: 1, raw: "" }, { fraction: 1, thickness: 0.05, mass: 1, conductivity: 0.035 })!, 0.05 / 0.035);
    expect(quantityIn({ kind: "kg", amount: 1, raw: "" }, { fraction: 1, thickness: 0.1, mass: null })).toBeNull();
  });
  it("missing factors are reported, not zeroed; C/D only where given; D outside the total", () => {
    const r = constructionCarbon(wall, prop, (id) => (id === "brick-solid" ? perKg(0.2, { C4: 0.01, D: -0.05 }) : null));
    expect(r.incomplete).toEqual(expect.arrayContaining(["A1-A3", "C4", "D"]));
    expect(r.parts.find((p) => p.material === "plaster-juss")!.issues).toContain("noFactor");
    close(r.perM2.C4, 297.84 * 0.01);
    close(lifeCycleTotal(r.perM2), 297.84 * 0.21);
  });
  it("A4 from transport legs: mass/1000 × Σ(factor × km); legs without a factor are skipped", () => {
    const legs = [{ mode: "road" as const, km: 100, factor: 0.1, factorSource: "test" }, { mode: "sea" as const, km: 1000, factor: null, factorSource: "" }];
    expect(transportPerTonne(legs)).toBe(10);
    const r = constructionCarbon(wall, prop, () => perKg(0.2), legs);
    close(r.perM2.A4, (418.24 / 1000) * 10);
    expect(transportPerTonne([])).toBeNull();
  });
  it("air gaps carry nothing; bill of quantities and per floor m²", () => {
    const door = getConstruction("door-steel")!;
    expect(constructionCarbon(door, prop, () => perKg(1)).parts.map((p) => p.material)).toEqual(["steel", "steel"]);
    close(constructionCarbon(door, prop, () => perKg(1)).perM2["A1-A3"], 2 * 0.0015 * 7800);
    const b = boqCarbon([{ construction: "wall-brick-240", area: 10 }, { construction: "nope", area: 5 }], getConstruction, prop, () => perKg(0.2), [], 4);
    close(b.total["A1-A3"], 836.48);
    close(b.perFloorM2!["A1-A3"], 209.12);
    expect(b.unknownConstructions).toEqual(["nope"]);
  });
  it("every library construction computes in well under 100 ms (no worker needed)", () => {
    const t = performance.now();
    for (let i = 0; i < 20; i++) boqCarbon(CONSTRUCTIONS.map((c) => ({ construction: c.id, area: 100 })), getConstruction, prop as PropFn, () => perKg(0.1));
    const ms = (performance.now() - t) / 20;
    expect(ms).toBeLessThan(20);
  });
});

// ------------------------------------------------------------------ mapping
describe("mapping covers the whole library", () => {
  it("every built-in material is mapped or explicitly 'no data'", () => {
    for (const m of builtinMaterials()) {
      const c = CARBON_MAP[m.id];
      expect(c, m.id).toBeDefined();
      expect(c.noData != null || c.clf.length + c.oekobaudat.length > 0, m.id).toBe(true);
      if (c.noData) expect(c.noData.ar.length * c.noData.en.length, m.id).toBeGreaterThan(0);
    }
  });
  it("every material used in a construction has search terms (no construction layer is 'no data' except local soil)", () => {
    const used = new Set(CONSTRUCTIONS.flatMap((c: Construction) => c.layers.flatMap((l) => [l.material, l.bridge?.material]).filter(Boolean) as string[]));
    used.delete("air-gap");
    for (const id of used) {
      if (id === "soil-fill") { expect(CARBON_MAP[id].noData).toBeDefined(); continue; }
      expect(CARBON_MAP[id].oekobaudat.length, id).toBeGreaterThan(0);
    }
  });
  it("Iraqi materials carry a regional note (brick, cement, juss, terrazzo)", () => {
    for (const id of ["brick-solid", "brick-perforated", "brick-farshi", "mortar-cement", "plaster-cement", "concrete-plain", "plaster-juss", "terrazzo"]) {
      expect(CARBON_MAP[id].iraq?.en, id).toBeTruthy();
      expect(CARBON_MAP[id].iraq?.ar, id).toBeTruthy();
    }
    expect(CARBON_MAP["brick-solid"].iraq!.en).toMatch(/Olsson et al\. 2025/);
  });
});

// ------------------------------------------------------------------ CLF data
describe("CLF bundled data file", () => {
  it("is separately licensed CC BY-SA 4.0 with its own LICENSE and README", () => {
    expect(CLF.licence.url).toBe("https://creativecommons.org/licenses/by-sa/4.0/");
    expect(CLF.attribution).toMatch(/CC BY-SA 4\.0/);
    expect(CLF.changes).toMatch(/Changes by Noor/);
    expect(readFileSync(join(root, "data/carbon/clf-baselines/LICENSE"), "utf8")).toMatch(/CC BY-SA 4\.0/);
    expect(readFileSync(join(root, "data/carbon/clf-baselines/README.md"), "utf8")).toMatch(/clf-convert\.mjs/);
  });
  it("every entry is traceable to a sheet row; status says why it is empty", () => {
    if (CLF.status === "not-converted") {
      expect(CLF.entries).toEqual([]);
      expect(CLF.statusNote).toMatch(/could not be downloaded/);
    } else {
      expect(CLF.version).toBeTruthy();
      for (const e of CLF.entries) {
        expect(e.source.row).toBeGreaterThan(0);
        expect(Number.isFinite(e.gwpA1A3)).toBe(true);
        if (e.gwpPerKg != null) close(e.gwpPerKg, e.gwpA1A3 / e.kgPerUnit!);
      }
    }
  });
});

describe("CLF converter (synthetic table, not CLF data)", () => {
  const sheets = readCsv(readFileSync(join(root, "tools/carbon/fixtures/clf-synthetic.csv"), "utf8"));
  const doc = convertClf(sheets, { version: "vTEST", revision: "2026-01-01", file: "clf-synthetic.csv", sha256: "x" }) as ClfFile & { input: { headerRow: number } };
  it("finds the header row and keeps every numeric row with its spreadsheet row number", () => {
    expect(doc.input.headerRow).toBe(3);
    expect(doc.entries.map((e) => [e.productType, e.gwpA1A3, e.source.row])).toEqual([
      ["Clay brick", 1234.5, 4], ["Concrete masonry unit", 300, 5], ["Expanded polystyrene", 2.5, 6], ["Gypsum board", 250, 7],
    ]);
    expect(doc.entries[1].category).toBe("Masonry"); // merged category cell carried down
  });
  it("converts units: tonne → per kg, m³ with density → per kg, RSI unit kept, unknown unit null", () => {
    const [brick, cmu, eps, gyp] = doc.entries;
    expect(brick.unit).toMatchObject({ kind: "kg", amount: 1000 });
    close(brick.gwpPerKg!, 1.2345);
    expect(cmu.kgPerUnit).toBe(2000);
    close(cmu.gwpPerKg!, 0.15);
    expect(eps.unit).toMatchObject({ kind: "m2RSI", amount: 1 });
    expect(gyp.unit).toBeNull();
    expect(clfFactor(gyp, doc)).toBeNull();
    expect(clfMatches(["clay brick"], doc)).toHaveLength(1);
    expect(clfFactor(brick, doc)!.source.label).toContain("row 4");
    expect(doc.attribution).toMatch(/CC BY-SA 4\.0/);
  });
  it("parses the declared units CLF uses", () => {
    expect(parseDeclaredUnit("1 m³")).toMatchObject({ kind: "m3", amount: 1 });
    expect(parseDeclaredUnit("1,000 sq ft")).toMatchObject({ kind: "m2", amount: 92.90304 });
    expect(parseDeclaredUnit("1 m2 RSI-1")).toMatchObject({ kind: "m2RSI" });
    expect(parseDeclaredUnit("1 tonne")).toMatchObject({ kind: "kg", amount: 1000 });
    expect(parseDeclaredUnit("1 board foot")).toBeNull();
  });
  it("auto choice uses a single matching CLF row and shows its source and region", () => {
    const r = resolveFactor("brick-solid", undefined, { clf: doc, oekobaudat: new Map() });
    expect(r.status).toBe("ok");
    if (r.status === "ok") { expect(r.factor.source.kind).toBe("clf"); expect(r.factor.source.region).toBe("North America"); }
    expect(resolveFactor("soil-fill", undefined, { clf: doc, oekobaudat: new Map() })).toEqual({ status: "none", reason: "noData" });
    expect(resolveFactor("brick-solid", undefined, { oekobaudat: new Map() }).status).toBe(CLF.entries.length ? "ok" : "none");
  });
});

// ------------------------------------------------------------------ ÖKOBAUDAT
describe("ÖKOBAUDAT client (fixtures; untested live)", () => {
  it("builds the documented soda4LCA URLs", () => {
    expect(searchUrl("Mauerziegel")).toBe("https://www.oekobaudat.de/OEKOBAU.DAT/resource/processes?search=true&name=Mauerziegel&format=JSON&pageSize=25&startIndex=0");
    expect(datasetUrl("0b4c397d-c7a1-4ceb-9718-184334f6364e", "00.02.000")).toBe("https://www.oekobaudat.de/OEKOBAU.DAT/resource/processes/0b4c397d-c7a1-4ceb-9718-184334f6364e?format=JSON&view=extended&version=00.02.000");
  });
  it("parses search results and flags generic datasets", () => {
    const r = parseSearch(fx("oekobaudat-search.json"));
    expect(r.total).toBe(3);
    expect(r.hits.map((h) => [h.name, h.generic])).toEqual([["Mauerziegel (Fixture)", true], ["Cement-based insulation foam: MasterProtect NFF 2070 IN", false]]);
  });
  it("reads GWP-total per module of an EN 15804+A2 dataset (not GWP-fossil), unit m³ with mass 1500 kg", () => {
    const d = parseDataset(fx("oekobaudat-a2-generic.json"), "2026-12-11T00:00:00.000Z", "u");
    expect(d.indicator).toMatch(/GWP-total/);
    expect(d.values).toEqual([{ module: "A1-A3", value: 210.5 }, { module: "C3", value: 1.25 }, { module: "C4", value: 4 }, { module: "D", value: -6.5 }]);
    expect(d.unit).toEqual({ kind: "m3", amount: 1, raw: "1 m3" });
    expect(d.kgPerUnit).toBe(1500);
    expect(d.name).toBe("Clay brick (fixture)");
  });
  it("reads an EN 15804+A1 dataset (GWP method 77e416eb…), scenarios and gross density as published", () => {
    const d = parseDataset(fx("oekobaudat-a1-epd.json"), "t", "u");
    expect(d.version).toBe("00.02.000");
    expect(d.grossDensity).toBe(76.02);
    expect(d.kgPerUnit).toBe(76.02);
    expect(d.scenarios).toEqual(["S1", "S2"]);
    const f1 = oekobaudatFactor(d)!, f2 = oekobaudatFactor(d, "S2")!;
    expect(f1.values).toEqual({ "A1-A3": 45.59, A4: 0.478, C3: 0.164, D: -32.39 });
    expect(f2.values.D).toBe(-2.718);
    expect(f1.source.attribution).toBe(OEKOBAUDAT_ATTRIBUTION);
    expect(f1.source.version).toContain("0b4c397d-c7a1-4ceb-9718-184334f6364e");
  });
  it("fetches through the injected fetch, stamps and caches locally, serves the cache offline", async () => {
    const calls: string[] = [];
    const fetchStub: FetchLike = async (url) => {
      calls.push(url);
      const body = url.includes("/processes?") ? fx("oekobaudat-search.json") : fx("oekobaudat-a2-generic.json");
      return { ok: true, status: 200, json: async () => body };
    };
    const store = new MemoryStore();
    const c = new OekobaudatClient({ fetch: fetchStub, store, now: () => new Date("2026-12-11T10:00:00Z") });
    const s = await c.search("Mauerziegel");
    expect(s.hits.map((h) => h.uuid)).toEqual(["11111111-2222-4333-8444-555555555555"]);
    const ds = await c.dataset(s.hits[0].uuid);
    expect(ds.fetched).toBe("2026-12-11T10:00:00.000Z");
    expect(await store.keys("oekobaudat:")).toEqual(["oekobaudat:11111111-2222-4333-8444-555555555555@00.01.000"]);
    await c.dataset(s.hits[0].uuid); // cached: no new request
    expect(calls).toHaveLength(2);
    const offline = new OekobaudatClient({ fetch: async () => { throw new Error("offline"); }, store });
    expect((await offline.cached("11111111-2222-4333-8444-555555555555"))!.version).toBe("00.01.000");
    const idx = datasetIndex(await offline.all());
    const r = resolveFactor("brick-solid", { source: "oekobaudat", uuid: ds.uuid, version: ds.version }, { oekobaudat: idx });
    expect(r.status === "ok" && r.factor.source.region).toBe("DE");
    expect(resolveFactor("brick-solid", { source: "oekobaudat", uuid: ds.uuid, version: "9" }, { oekobaudat: idx }).status).toBe("needsFetch");
  });
  it("HTTP errors are reported", async () => {
    const c = new OekobaudatClient({ fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
    await expect(c.search("x")).rejects.toThrow(/HTTP 503/);
  });
});

// ------------------------------------------------------------------ settings
describe("carbon settings", () => {
  it("defaults and normalisation", () => {
    const d = defaultSettings();
    expect(normalizeSettings(null)).toEqual(d);
    expect(d.operational.litresPerKwh).toBe(0.3);
    const s = normalizeSettings({
      boq: [{ construction: "wall-brick-240", area: "12" }, { construction: "x", area: 1 }, { construction: "roof-slab", area: -1 }],
      floorArea: 0, choices: { a: { source: "user", value: 0.2, unit: "kg", note: "EPD 123", region: "IQ" }, b: { source: "oekobaudat", uuid: "bad" }, c: { source: "clf", id: "clay-brick" } },
      transport: [{ mode: "road", km: 50, factor: 0.1 }, { mode: "air", km: 1 }],
      operational: { generatorShare: 2, litresPerKwh: "0.28", studyYears: 60, includeLosses: true, generatorSector: "x" },
    }, (id) => id !== "x");
    expect(s.boq).toEqual([{ construction: "wall-brick-240", area: 12 }]);
    expect(s.floorArea).toBeNull();
    expect(Object.keys(s.choices)).toEqual(["a", "c"]);
    expect(s.choices.a).toEqual({ source: "user", value: 0.2, unit: "kg", amount: 1, note: "EPD 123", region: "IQ" });
    expect(s.transport).toEqual([{ mode: "road", km: 50, factor: 0.1, factorSource: "" }]);
    expect(s.operational).toMatchObject({ generatorShare: 0, litresPerKwh: 0.28, studyYears: 60, includeLosses: true, generatorSector: "residential" });
  });
});
