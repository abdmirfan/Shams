import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { builtinMaterials, CONSTRUCTIONS, getConstruction, prop } from "../src/materials/library";
import type { Construction } from "../src/materials/types";
import { boqCarbon, constructionCarbon, lifeCycleTotal, quantityIn, transportPerTonne, type PropFn } from "../src/architect/carbon/compute";
import { dieselFactor, gridFactor, IRAQ_GRID_2024, IRAQ_TD_LOSSES, IRAQ_TOTAL_LOSSES_2025, operationalCarbon, type OperationalOptions } from "../src/architect/carbon/operational";
import { coverageNotes, fsi, iso, resultRows, summedLabel } from "../src/architect/carbon/format";
import { EN as KEN } from "../src/architect/carbon/strings";
import { carbonRequestFor } from "../src/ui/analyses/carbonhost";
import { CARBON_MAP } from "../src/architect/carbon/mapping";
import { CLF, clfFactor, clfMatches, type ClfFile } from "../src/architect/carbon/clf";
import {
  datasetUrl, GWP_TOTAL_EF30_METHOD, MemoryStore, OekobaudatClient, OekobaudatError, OEKOBAUDAT_ATTRIBUTION, oekobaudatFactor, parseDataset, parseSearch, searchUrl, type FetchLike,
} from "../src/architect/carbon/oekobaudat";
import { datasetIndex, resolveFactor, userFactor } from "../src/architect/carbon/resolve";
import { defaultSettings, normalizeSettings } from "../src/architect/carbon/settings";
import type { CarbonFactor, Module } from "../src/architect/carbon/types";
// @ts-expect-error plain JS tool module
import { convertClf, findColumns, parseDeclaredUnit } from "../tools/carbon/clf-convert.mjs";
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
    // No source gives C1-C4 or D, and no transport factor: not declared (null), never 0.
    for (const m of ["A4", "C1", "C2", "C3", "C4", "D"] as Module[]) expect(r.perM2[m], m).toBeNull();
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
    expect(r.missing["A1-A3"]).toEqual(["plaster-cement", "mortar-cement", "plaster-juss"]);
    expect(r.missing.C4).toEqual(["plaster-cement", "mortar-cement", "plaster-juss"]);
    expect(r.perM2.C3).toBeNull();
    expect(r.parts.find((p) => p.material === "plaster-juss")!.issues).toContain("noFactor");
    close(r.perM2.C4!, 297.84 * 0.01);
    close(lifeCycleTotal(r.perM2)!, 297.84 * 0.21);
    expect(lifeCycleTotal(constructionCarbon(wall, prop, () => null).perM2)).toBeNull();
  });
  it("A4 from transport legs: mass/1000 × Σ(factor × km); legs without a factor are skipped", () => {
    const legs = [{ mode: "road" as const, km: 100, factor: 0.1, factorSource: "test" }, { mode: "sea" as const, km: 1000, factor: null, factorSource: "" }];
    expect(transportPerTonne(legs)).toBe(10);
    const r = constructionCarbon(wall, prop, () => perKg(0.2), legs);
    close(r.perM2.A4!, (418.24 / 1000) * 10);
    expect(transportPerTonne([])).toBeNull();
  });
  it("air gaps carry nothing; bill of quantities and per floor m²", () => {
    const door = getConstruction("door-steel")!;
    expect(constructionCarbon(door, prop, () => perKg(1)).parts.map((p) => p.material)).toEqual(["steel", "steel"]);
    close(constructionCarbon(door, prop, () => perKg(1)).perM2["A1-A3"], 2 * 0.0015 * 7800);
    const b = boqCarbon([{ construction: "wall-brick-240", area: 10 }, { construction: "nope", area: 5 }], getConstruction, prop, () => perKg(0.2), [], 4);
    close(b.total["A1-A3"]!, 836.48);
    close(b.perFloorM2!["A1-A3"]!, 209.12);
    expect(b.summed).toEqual(["A1-A3"]);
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
    expect(readFileSync(join(root, "data/carbon/clf-baselines/README.md"), "utf8")).toMatch(/clf-pdf-convert\.mjs/);
  });
  it("every entry is traceable to a report table and page (or a sheet row); status says why it is empty", () => {
    if (CLF.status === "not-converted") {
      expect(CLF.entries).toEqual([]);
      expect(CLF.statusNote).toMatch(/could not be downloaded/);
    } else {
      expect(CLF.version).toBeTruthy();
      for (const e of CLF.entries) {
        expect(e.source.table).toBeTruthy();
        expect((e.source.page ?? 0) + (e.source.row ?? 0)).toBeGreaterThan(0);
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
  it("header detection skips GWP target / percentile columns and imperial densities", () => {
    const f = findColumns([{ row: 1, cells: ["Category", "Product Type", "GWP target 2030", "GWP percentile p20", "GWP (kgCO2e)", "Declared unit", "Density (lb/ft3)"] }]);
    expect(f.cols).toMatchObject({ gwp: 4, unit: 5, density: -1 });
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
    expect(d.indicator).toBe("GWP-total (EN 15804+A2, EF 3.0)");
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


// ------------------------------------------------------------------ B1: EF 3.1 / EF 3.0 GWP-total
describe("ÖKOBAUDAT GWP-total by LCIA method UUID, then by name in any language", () => {
  it("reads the live EF 3.1 dataset structure (b822aa09…, 20.26.070; English name just 'Climate change')", () => {
    const d = parseDataset(fx("oekobaudat-ef31-b822aa09.json"), "2026-12-11T00:00:00.000Z", "u");
    expect(d.indicator).toBe("GWP-total (EN 15804+A2, EF 3.1)");
    expect(d.version).toBe("20.26.070");
    expect(d.values).toEqual([
      { module: "A1-A3", value: 284.238532665967 }, { module: "C1", value: 0.187 }, { module: "C2", value: 2.3 }, { module: "C3", value: 148.19 }, { module: "D", value: -46.78 },
    ]);
    expect(d.unit).toEqual({ kind: "m3", amount: 1, raw: "1 m3" });
    expect(d.kgPerUnit).toBe(605); // Mass flow property without referenceUnit, matched by name
    const f = oekobaudatFactor(d)!;
    expect(f.values).toEqual({ "A1-A3": 284.238532665967, C1: 0.187, C2: 2.3, C3: 148.19, D: -46.78 });
  });
  it("EF 3.0 by UUID even with an unexpected name; GWP-fossil is never taken", () => {
    const j = fx("oekobaudat-ef31-b822aa09.json");
    const r = j.LCIAResults.LCIAResult;
    r[0].referenceToLCIAMethodDataSet = { refObjectId: GWP_TOTAL_EF30_METHOD, shortDescription: [{ lang: "en", value: "Something else" }] };
    expect(parseDataset(j, "t", "u").indicator).toBe("GWP-total (EN 15804+A2, EF 3.0)");
    // Fossil first in the list, total second: still the total.
    const j2 = fx("oekobaudat-ef31-b822aa09.json");
    j2.LCIAResults.LCIAResult.reverse();
    expect(parseDataset(j2, "t", "u").values[0].value).toBe(284.238532665967);
  });
  it("unknown method UUID: GWP-total by name in German only, or the bare English 'Climate change'", () => {
    const de = fx("oekobaudat-ef31-b822aa09.json");
    de.LCIAResults.LCIAResult[0].referenceToLCIAMethodDataSet = { refObjectId: "00000000-0000-4000-8000-00000000000a", shortDescription: [{ lang: "de", value: "Globales Erwärmungspotenzial - total (GWP-total)" }] };
    de.LCIAResults.LCIAResult[1].referenceToLCIAMethodDataSet.refObjectId = "00000000-0000-4000-8000-00000000000b";
    expect(parseDataset(de, "t", "u").values[0].value).toBe(284.238532665967);
    const en = fx("oekobaudat-ef31-b822aa09.json");
    en.LCIAResults.LCIAResult[0].referenceToLCIAMethodDataSet = { refObjectId: "x", shortDescription: [{ lang: "en", value: "Climate change" }] };
    en.LCIAResults.LCIAResult[1].referenceToLCIAMethodDataSet = { refObjectId: "y", shortDescription: [{ lang: "en", value: "Climate change-Fossil" }] };
    expect(parseDataset(en, "t", "u").indicator).toMatch(/^GWP-total \(by name: Climate change\)$/);
    const none = fx("oekobaudat-ef31-b822aa09.json");
    none.LCIAResults.LCIAResult = [none.LCIAResults.LCIAResult[1]];
    none.LCIAResults.LCIAResult[0].referenceToLCIAMethodDataSet.refObjectId = "y";
    expect(() => parseDataset(none, "t", "u")).toThrow(/no GWP-total indicator/);
  });
  it("shows the dataset's own licence fields with its values", () => {
    const j = fx("oekobaudat-ef31-b822aa09.json");
    j.administrativeInformation.publicationAndOwnership.licenseType = "Free of charge for all users and uses";
    const f = oekobaudatFactor(parseDataset(j, "t", "u"))!;
    expect(f.source.attribution).toBe(`${OEKOBAUDAT_ATTRIBUTION}; dataset terms: Free of charge for all users and uses`);
  });
});

// ------------------------------------------------------------------ B3: the app's ÖKOBAUDAT service
describe("ÖKOBAUDAT URLs are exactly what the app's service accepts", () => {
  it("search and dataset URLs pass carbonRequestFor and match the Rust url_for forms", () => {
    expect(carbonRequestFor(searchUrl("  Beton C25/30 & Stahl "))).toEqual({ kind: "search", name: "Beton C25/30 & Stahl", pageSize: 25, startIndex: 0 });
    expect(carbonRequestFor(searchUrl("x", { pageSize: 1000 }))).toMatchObject({ pageSize: 100 });
    expect(carbonRequestFor(searchUrl("x", { pageSize: 0 }))).toMatchObject({ pageSize: 1 });
    expect(carbonRequestFor(datasetUrl("b822aa09-3cb6-49a3-98f6-a3ebf325a70b", "20.26.070"))).toEqual({ kind: "dataset", uuid: "b822aa09-3cb6-49a3-98f6-a3ebf325a70b", version: "20.26.070" });
    expect(carbonRequestFor(datasetUrl("b822aa09-3cb6-49a3-98f6-a3ebf325a70b"))).toEqual({ kind: "dataset", uuid: "b822aa09-3cb6-49a3-98f6-a3ebf325a70b", version: null });
  });
  it("refuses what the service would refuse, before any request", async () => {
    expect(() => searchUrl("   ")).toThrow(OekobaudatError);
    expect(() => searchUrl("x".repeat(101))).toThrow(/1-100/);
    expect(() => datasetUrl("../../x")).toThrow(/UUID/);
    expect(() => datasetUrl("b822aa09-3cb6-49a3-98f6-a3ebf325a70b", "1&x=y")).toThrow(/version/);
    const calls: string[] = [];
    const c = new OekobaudatClient({ fetch: async (u) => { calls.push(u); return { ok: true, status: 200, json: async () => ({}) }; } });
    await expect(c.search("")).rejects.toMatchObject({ kind: "request" });
    expect(calls).toEqual([]);
  });
  it("ok:false (non-2xx) is reported as an HTTP error; a service rejection (Rust string) as a network error", async () => {
    const http = new OekobaudatClient({ fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
    await expect(http.dataset("b822aa09-3cb6-49a3-98f6-a3ebf325a70b", "20.26.070")).rejects.toMatchObject({ kind: "http", status: 404, message: "ÖKOBAUDAT answered HTTP 404 (not found)" });
    const net = new OekobaudatClient({ fetch: () => Promise.reject("ÖKOBAUDAT could not be reached: dns error") });
    await expect(net.search("Ziegel")).rejects.toMatchObject({ kind: "network", message: "ÖKOBAUDAT could not be reached: dns error" });
    const none = new OekobaudatClient({ fetch: null });
    expect(none.online).toBe(false);
    await expect(none.search("Ziegel")).rejects.toMatchObject({ kind: "offline" });
  });
  it("the module wires the host's httpFetch and carbonStore, and no window.fetch fallback without them", async () => {
    const { carbonDeps } = await import("../src/architect/carbon/module");
    const store = new MemoryStore();
    const urls: string[] = [];
    const httpFetch: FetchLike = async (u) => { urls.push(u); return { ok: true, status: 200, json: async () => fx("oekobaudat-ef31-b822aa09.json") }; };
    const host = { services: { httpFetch, carbonStore: () => store }, markDirty: () => {} } as never;
    const c = carbonDeps(host).oekobaudat!;
    await c.dataset("b822aa09-3cb6-49a3-98f6-a3ebf325a70b", "20.26.070");
    expect(carbonRequestFor(urls[0])).toMatchObject({ kind: "dataset" });
    expect(await store.keys("oekobaudat:")).toEqual(["oekobaudat:b822aa09-3cb6-49a3-98f6-a3ebf325a70b@20.26.070"]);
    expect(carbonDeps({ services: {}, markDirty: () => {} } as never).oekobaudat!.online).toBe(false);
  });
});

// ------------------------------------------------------------------ B2 / S2: missing is not zero
describe("missing values are never zero", () => {
  const wallBoq = [{ construction: "wall-brick-240", area: 100 }];
  it("no source at all: every module null, nothing summed, the table shows –", () => {
    const r = boqCarbon(wallBoq, getConstruction, prop, () => null);
    for (const m of ["A1-A3", "A4", "C1", "C2", "C3", "C4", "D"] as Module[]) expect(r.total[m], m).toBeNull();
    expect(r.summed).toEqual([]);
    expect(r.incomplete).toEqual(["A1-A3"]);
    const rows = resultRows(r, (x) => x, KEN);
    expect(rows[1]).toMatchObject({ name: "Total", total: "–", d: "–" });
    expect(rows[1].cells).toEqual(["–", "–", "–", "–", "–", "–"]);
  });
  it("a user A1-A3 value only: A4, C1-C4 and D show –, the total adds A1-A3 only and is marked ≥ while materials lack it", () => {
    const user = userFactor({ source: "user", value: 0.2, unit: "kg", amount: 1, note: "EPD", region: "IQ" });
    const r = boqCarbon(wallBoq, getConstruction, prop, (id) => (id === "brick-solid" ? user : null));
    const rows = resultRows(r, (x) => x, KEN);
    expect(r.summed).toEqual(["A1-A3"]);
    expect(rows[0].cells.slice(1)).toEqual(["–", "–", "–", "–", "–"]);
    expect(rows[0].cells[0]).toBe(iso(`≥ ${(297.84 * 0.2 * 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`));
    expect(rows[1].total.startsWith("⁦≥ ")).toBe(true);
    const notes = coverageNotes(r, (x) => x, KEN);
    expect(notes.incomplete).toEqual([`A1-A3: no value for ${["plaster-cement", "mortar-cement", "plaster-juss"].map(fsi).join(", ")}`]);
    expect(notes.notDeclared).toEqual(["A4", "C1", "C2", "C3", "C4", "D"]);
  });
  it("C1 and C2 are carried and summed when the source gives them; the sum's label names the modules", () => {
    const f = perKg(0.2, { C1: 0.01, C2: 0.02, C3: 0.03, C4: 0.04, D: -0.1 });
    const r = boqCarbon([{ construction: "door-steel", area: 1 }], getConstruction, prop, () => f);
    expect(r.summed).toEqual(["A1-A3", "C1", "C2", "C3", "C4"]);
    expect(r.incomplete).toEqual([]);
    close(lifeCycleTotal(r.total, r.summed)!, 2 * 0.0015 * 7800 * 0.3);
    expect(summedLabel(r)).toBe("A1-A3 + C1 + C2 + C3 + C4");
  });
  it("'My own value' is unusable until a value above zero and its source are entered", () => {
    const base = { source: "user" as const, unit: "kg" as const, amount: 1, region: "" };
    const ctx = { oekobaudat: new Map() };
    expect(resolveFactor("brick-solid", { ...base, value: null, note: "" }, ctx)).toEqual({ status: "userIncomplete", needs: ["value", "source"] });
    expect(resolveFactor("brick-solid", { ...base, value: 0, note: "EPD 7" }, ctx)).toEqual({ status: "userIncomplete", needs: ["value"] });
    expect(resolveFactor("brick-solid", { ...base, value: 0.3, note: "  " }, ctx)).toEqual({ status: "userIncomplete", needs: ["source"] });
    expect(resolveFactor("brick-solid", { ...base, value: 0.3, note: "EPD 7" }, ctx).status).toBe("ok");
    // An empty value survives saving and loading as empty, not as 0.
    expect(normalizeSettings({ choices: { a: { ...base, value: null, note: "" } } }).choices.a).toMatchObject({ value: null });
  });
});

// ------------------------------------------------------------------ S3: like-for-like operational
describe("operational scope and losses", () => {
  it("defaults: generator with well-to-tank (lifecycle grid factor), grid losses off; technical losses cited", () => {
    expect(defaultSettings().operational).toMatchObject({ includeUpstream: true, includeLosses: false });
    expect(IRAQ_GRID_2024.source).toMatch(/Lifecycle carbon intensity of electricity/);
    expect(IRAQ_TD_LOSSES).toMatchObject({ value: 0.22, status: "checked" });
    expect(IRAQ_TD_LOSSES.source).toMatch(/Biennial Transparency Report.*1\.4\.3\.3.*technical/);
    expect(IRAQ_TOTAL_LOSSES_2025.value).toBe(0.52);
    // Default generator: 2.693 + 0.632 = 3.325 kgCO2e/L → 0.998 kg/kWh (independently recomputed by the review).
    const d = dieselFactor(defaultSettings().operational);
    expect(d.perLitre).toBeCloseTo(3.3253, 3);
    expect(d.perKwh).toBeCloseTo(0.998, 3);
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

import { DESNZ_2026_TRANSPORT, isDefaultFactor } from "../src/architect/carbon/transport";
import { defaultSettings as carbonDefaults, normalizeSettings as carbonNormalise } from "../src/architect/carbon/settings";

describe("A4 transport defaults (DESNZ 2026, tank-to-wheel + well-to-tank)", () => {
  it("sums the 2026 spreadsheet values per mode", () => {
    expect(DESNZ_2026_TRANSPORT.road.factor).toBe(0.12715);
    expect(DESNZ_2026_TRANSPORT.rail.factor).toBe(0.03274);
    expect(DESNZ_2026_TRANSPORT.sea.factor).toBe(0.01621);
    for (const d of Object.values(DESNZ_2026_TRANSPORT)) expect(d.source).toMatch(/^DESNZ 2026, /);
  });
  it("the default leg is a lorry leg with the DESNZ factor and zero distance (A4 not counted until a distance is typed)", () => {
    const s = carbonDefaults();
    expect(s.transport).toHaveLength(1);
    expect(s.transport[0]).toMatchObject({ mode: "road", km: 0, factor: 0.12715 });
    expect(transportPerTonne(s.transport)).toBeNull(); // no distance yet: A4 not declared, shown as –
    expect(isDefaultFactor(s.transport[0].factor, s.transport[0].factorSource)).toBe(true);
    expect(isDefaultFactor(0.2, s.transport[0].factorSource)).toBe(false);
  });
  it("normalisation keeps the default leg", () => {
    expect(carbonNormalise(JSON.parse(JSON.stringify(carbonDefaults()))).transport).toEqual(carbonDefaults().transport);
  });
});

import { oekobaudatFactor as oekoFactor, parseDataset as oekoParse } from "../src/architect/carbon/oekobaudat";

describe("ÖKOBAUDAT parser against the live structure (laptop fetch 2026-12-11, dataset c54c16f6…, values as strings)", () => {
  // Shape copied from the live response excerpt (project files research/carbon-sources/laptop-extracts.md); test-only, never shipped.
  const anies = (pairs: [string, string][]) => pairs.map(([module, value]) => ({ value, module }));
  const live = {
    processInformation: { dataSetInformation: { UUID: "c54c16f6-4295-4749-bff0-ba7ed4bc9117", name: { baseName: [{ lang: "en", value: "GFRC panels" }] } }, quantitativeReference: { referenceToReferenceFlow: [0] } },
    exchanges: { exchange: [{ dataSetInternalID: 0, referenceFlow: true, meanAmount: 1.0, flowProperties: [{ name: [{ lang: "en", value: "Mass" }], uuid: "93a60a56-a3c8-11da-a746-0800200b9a66", referenceFlowProperty: true, meanValue: 1000.0, referenceUnit: "kg" }] }] },
    LCIAResults: { LCIAResult: [
      { referenceToLCIAMethodDataSet: { refObjectId: "5f635281-343e-44fb-83df-1971b155e6b6", shortDescription: [{ lang: "en", value: "Climate change - fossil" }] }, other: { anies: anies([["A1-A3", "933.522"]]) } },
      { referenceToLCIAMethodDataSet: { refObjectId: "6a37f984-a4b3-458a-a20a-64418c145fa2", shortDescription: [{ lang: "en", value: "Climate change" }] },
        other: { anies: anies([["A1-A3", "847.351"], ["A4", "4.348"], ["A5", "138.562"], ["C1", "0"], ["C2", "3.937"], ["C3", "0"], ["C4", "14.342"], ["D", "25.127"]]) } },
    ] },
    administrativeInformation: {}, version: "00.01.000",
  };
  it("reads GWP-total (EF 3.0 UUID), declared unit 1 t = 1000 kg, string values, declared zeros kept", () => {
    const ds = oekoParse(live, "2026-12-11", "https://example.invalid");
    expect(ds.unit).toMatchObject({ kind: "kg", amount: 1000 });
    expect(ds.kgPerUnit).toBe(1000);
    const f = oekoFactor(ds)!;
    expect(f.values["A1-A3"]).toBeCloseTo(847.351, 6);
    expect(f.values.C1).toBe(0);
    expect(f.values.C2).toBeCloseTo(3.937, 6);
    expect(f.values.D).toBeCloseTo(25.127, 6);
  });
});


// ------------------------------------------------------------------ CLF 2025 report conversion
import { convertPdfDump } from "../tools/carbon/clf-pdf-convert.mjs";
import { CARBON_MAP as MAP2 } from "../src/architect/carbon/mapping";

describe("CLF 2025 report (Tables ES.1-ES.3) converted from the PDF text dump", () => {
  const dump = readFileSync(join(root, "data/carbon/clf-baselines/source/clf-2025-pages.txt"), "utf8");
  const doc = convertPdfDump(dump) as unknown as ClfFile & { input: { sha256: string } };
  const by = (id: string) => doc.entries.find((e) => e.id === id)!;
  it("the bundled file is exactly what the converter makes from the committed dump", () => {
    expect(JSON.parse(JSON.stringify(doc))).toEqual(JSON.parse(readFileSync(join(root, "data/carbon/clf-baselines/clf-baselines.json"), "utf8")));
    expect(doc.input.sha256).toBe("89a0f3056d499b57d3420801372bd5d91069ec888577a2690d2dbf71884919c2");
  });
  it("agrees with values read independently from the PDF on the laptop (laptop-extracts.md, 2026-12-11)", () => {
    const want: Record<string, number> = {
      "steel-rebar-unfabricated": 753, "steel-rebar-fabricated": 854, "steel-hot-rolled-sections-unfabricated": 901, "steel-hot-rolled-sections-fabricated": 1080,
      "steel-steel-plate-unfabricated": 1480, "steel-steel-plate-fabricated": 1730, "steel-hss-unfabricated": 1710, "steel-hss-fabricated": 1990,
      "steel-cold-formed-steel-framing": 2440, "steel-steel-deck": 2330, "openings-flat-glass": 1430, "finishes-gypsum-board-1-2-in": 207, "finishes-gypsum-board-5-8-in": 277,
    };
    for (const [id, v] of Object.entries(want)) expect(by(id)?.gwpA1A3, id).toBe(v);
    const national = ["2500", "3000", "4000", "5000", "6000", "8000"].map((p) => by(`ready-mixed-concrete-usa-national-${p}-psi`).gwpA1A3);
    expect(national).toEqual([240, 262, 308, 365, 385, 446]);
    expect(["3000", "4000", "5000"].map((p) => by(`ready-mixed-concrete-usa-national-${p}-psi-lw`).gwpA1A3)).toEqual([492, 540, 588]);
    expect(doc.entries.some((e) => /usa-national-(9000|10000|12000)/.test(e.id))).toBe(false); // "--" in the table
  });
  it("counts and units: 156 ES.1 rows with a value, 92 ES.2 and 117 ES.3 cells; superscripts give m2/m3/RSI units", () => {
    const n = (t: string) => doc.entries.filter((e) => e.source.table === t).length;
    expect([n("Table ES.1"), n("Table ES.2"), n("Table ES.3")]).toEqual([156, 92, 117]);
    expect(by("insulation-expanded-polystyrene-eps-type-i")).toMatchObject({ declaredUnit: "1 m2 @RSI-1", unit: { kind: "m2RSI", amount: 1 } });
    expect(by("masonry-clay-brick")).toMatchObject({ gwpA1A3: 503, declaredUnit: "1 m3", unit: { kind: "m3", amount: 1 } });
    expect(by("cladding-and-roofing-insulated-metal-panel-imp-6-thick").gwpA1A3).toBe(27400);
    expect(doc.entries.filter((e) => !e.unit).map((e) => e.declaredUnit)).toEqual(["1 m"]); // the I-joist, per metre
  });
  it("every mapping default exists and has a usable unit", () => {
    for (const [mat, m] of Object.entries(MAP2)) if (m.clfDefault) expect(clfFactor(by(m.clfDefault), doc), mat).not.toBeNull();
  });
});
