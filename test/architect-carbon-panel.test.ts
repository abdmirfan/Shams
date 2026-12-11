import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { AR, EN } from "../src/architect/carbon/strings";
import { iso, opRows, resultRows, sourceLines } from "../src/architect/carbon/format";
import { boqCarbon } from "../src/architect/carbon/compute";
import { operationalCarbon } from "../src/architect/carbon/operational";
import { CARBON_CREDITS } from "../src/architect/carbon/credits";
import { userFactor } from "../src/architect/carbon/resolve";
import { MemoryStore, OekobaudatClient, type FetchLike } from "../src/architect/carbon/oekobaudat";
import { getConstruction, prop } from "../src/materials/library";
// @ts-expect-error plain JS tool module
import { readXlsx } from "../tools/carbon/xlsx.mjs";
// @ts-expect-error plain JS tool module
import { convertClf } from "../tools/carbon/clf-convert.mjs";

const root = join(__dirname, "..");

describe("carbon strings", () => {
  it("EN and AR have the same keys (nested too) and no empty text", () => {
    const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(keys(AR).sort()).toEqual(keys(EN).sort());
    const walk = (o: object) => Object.values(o).forEach((v) => (typeof v === "string" ? expect(v.length).toBeGreaterThan(0) : walk(v)));
    walk(AR);
    expect(AR.title).toBe("الكربون المتجسد والتشغيلي");
  });
});

describe("formatting: bidi isolation and sources", () => {
  const user = userFactor({ source: "user", value: 0.25, unit: "kg", amount: 1, note: "Local EPD no. 7, p. 3", region: "Iraq" });
  const r = boqCarbon([{ construction: "wall-brick-240", area: 10 }], getConstruction, prop, (id) => (id === "brick-solid" ? user : null), [], 5);
  it("numbers with units are isolated (⁦…⁩) in both languages", () => {
    const rows = resultRows(r, (id) => id, AR);
    expect(rows).toHaveLength(3); // line, total, per floor m²
    expect(rows[0].area).toBe(iso("10 m²"));
    for (const c of rows[0].cells) expect(c === "–" || (c.startsWith("⁦") && c.endsWith("⁩"))).toBe(true);
    // brick 0.24 × 0.85 × 1460 = 297.84 kg/m² × 0.25 × 10 m² = 744.6; the other layers have no value: a lower bound
    expect(rows[0].cells[0]).toBe(iso("≥ 745"));
    expect(rows[0].cells.slice(1)).toEqual(["–", "–", "–", "–", "–"]);
    const op = opRows(operationalCarbon({ annualKwh: 1000, generatorShare: 0.5, litresPerKwh: 0.3, dieselDensity: 0.84, includeLosses: false, includeUpstream: false, generatorSector: "residential", gridOverride: null, studyYears: 50 }), 0.5, AR);
    // Only the number is isolated: the Arabic unit words stay in the Arabic run.
    expect(op[0].perYear).toBe(`${iso("683")} كغم مكافئ CO2`);
    expect(op[2].label).toContain(iso("50 %"));
  });
  it("every value used shows its source, version, region and attribution", () => {
    const lines = sourceLines(r, (id) => id, EN);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("brick-solid");
    expect(lines[0]).toContain("Local EPD no. 7, p. 3");
    expect(lines[0]).toContain("region: \u2068Iraq\u2069"); // user text: first-strong isolate
  });
});

describe("attribution", () => {
  it("credits name every source with its licence", () => {
    const text = CARBON_CREDITS.map((c) => `${c.text} ${c.licence}`).join("\n");
    expect(text).toMatch(/Carbon Leadership Forum.*CC BY-SA 4\.0/);
    expect(text).toMatch(/ÖKOBAUDAT.*BMWSB.*BBSR/);
    expect(text).toMatch(/Ember \(2026\) and other sources – with major processing by Our World in Data.*CC BY 4\.0/);
    expect(text).toMatch(/IPCC \(2006\)/);
    expect(text).toMatch(/Open Government Licence v3\.0/);
  });
});

/** Just enough DOM for ui/dom's h() and the panel (no DOM library in this project's tests). */
class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  className = "";
  constructor(public tag: string) {}
  get firstChild() { return this.children[0] ?? null; }
  append(...c: (FakeEl | string)[]) { this.children.push(...c); }
  removeChild(c: FakeEl | string) { this.children.splice(this.children.indexOf(c), 1); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener() {}
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  all(): FakeEl[] { return [this, ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.all()))]; }
}

describe("carbon panel", () => {
  it("registers in tab 'reports' and renders results, sources and credits in EN and AR", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t), documentElement: {} });
    const { CARBON_MODULE } = await import("../src/architect/carbon/module");
    expect(CARBON_MODULE.id).toBe("carbon");
    expect(CARBON_MODULE.tab).toBe("reports");
    const { ANALYSES } = await import("../src/ui/analyses/index");
    expect(ANALYSES).toContain(CARBON_MODULE);

    const { CarbonPanel } = await import("../src/architect/carbon/panel");
    const { setLang } = await import("../src/i18n");
    const offline: FetchLike = async () => { throw new Error("offline"); };
    const panel = new CarbonPanel({ oekobaudat: new OekobaudatClient({ fetch: offline, store: new MemoryStore() }), simulatedEnergy: async () => ({ annualKwh: 20000, label: "test simulation" }) });
    panel.applySettings({
      boq: [{ construction: "wall-brick-240", area: 100 }], floorArea: 50,
      choices: { "brick-solid": { source: "user", value: 0.25, unit: "kg", note: "Local EPD no. 7", region: "Iraq" }, "plaster-juss": { source: "none" } },
      operational: { annualKwh: 1000, generatorShare: 0.25 },
    });
    expect(panel.isRunning()).toBe(false);
    const el = new FakeEl("div");
    panel.renderPanel(el as never);
    await new Promise((r) => setTimeout(r, 0));
    const text = () => el.textContent;
    const role = (r: string) => el.all().find((e) => e.attrs["data-role"] === r)?.textContent ?? "";
    expect(role("carbon-sources")).toContain("Local EPD no. 7");
    expect(role("carbon-sources")).toContain("region: \u2068Iraq\u2069");
    expect(role("carbon-credits")).toContain("CC BY-SA 4.0");
    expect(role("grid-source")).toContain("683.1");
    expect(text()).toContain("test simulation"); // the engines hook wins over the typed kWh
    expect(text()).toMatch(/No carbon value yet for: .*Juss/);
    expect(text()).toContain("Olsson et al. 2025");
    expect(panel.compute().perFloorM2!["A1-A3"]).toBeCloseTo((297.84 * 0.25 * 100) / 50, 6);
    setLang("ar");
    expect(text()).toContain("الكربون المتجسد والتشغيلي");
    expect(role("carbon-sources")).toContain("المنطقة: \u2068Iraq\u2069");
    // S6: English source text in Arabic lines is isolated; the results table scrolls inside the panel.
    expect(role("generator-source")).toMatch(/\u2066IPCC \(2006\)[^\u2069]*\u2069/);
    const wrap = el.all().find((e) => e.attrs["data-role"] === "carbon-table-wrap")!;
    expect(wrap.attrs.style).toMatch(/overflow-x:auto/);
    setLang("en");
    expect(panel.getSettings().choices["brick-solid"]).toMatchObject({ source: "user", value: 0.25 });
    panel.dispose();
    vi.unstubAllGlobals();
  });

  it("out of the box: no value shows as – (never 0.000), own value starts empty, no ÖKOBAUDAT search without the app", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t), documentElement: {} });
    const { CarbonPanel } = await import("../src/architect/carbon/panel");
    const panel = new CarbonPanel({ oekobaudat: new OekobaudatClient({ fetch: null, store: new MemoryStore() }) });
    panel.applySettings({ operational: { annualKwh: 1000, includeUpstream: false }, choices: { "plaster-juss": { source: "user", value: null, unit: "kg", note: "", region: "" }, "brick-solid": { source: "oekobaudat", uuid: "b822aa09-3cb6-49a3-98f6-a3ebf325a70b", version: "20.26.070" } } });
    const el = new FakeEl("div");
    panel.renderPanel(el as never);
    await new Promise((r) => setTimeout(r, 0));
    const role = (r: string) => el.all().find((e) => e.attrs["data-role"] === r)?.textContent ?? "";
    expect(el.all().find((e) => e.tag === "table")!.textContent).not.toMatch(/0\.000/);
    // The brick wall has no value (brick waits for ÖKOBAUDAT, juss is an empty own value): all –.
    const rowOf = (start: string) => el.all().filter((e) => e.tag === "tr").find((tr) => tr.textContent.startsWith(start))!.textContent;
    expect(rowOf("Brick wall 240 mm")).toMatch(/m²\u2069––––––––$/);
    // The roof gets CLF defaults for some layers only: its A1-A3 and the total are marked ≥ (incomplete).
    expect(rowOf("Total")).toMatch(/^Total\u2066≥ [\d,]+\u2069–––––\u2066≥ [\d,]+\u2069–$/);
    expect(el.textContent).toMatch(/Incomplete: values marked ≥/);
    expect(el.textContent).toContain("A4 not counted (no transport leg with a distance and a factor).");
    expect(el.textContent).toContain("My own value is not complete (enter a value above zero, name its source)");
    expect(role("oeko-unavailable")).toContain("only in the desktop app");
    expect(role("op-scope")).toContain("Not like-for-like");
    expect(role("generator-source")).toContain("L/kWh\u2069, assumption)");
    expect(panel.compute().total["A1-A3"]).toBeGreaterThan(0);
    panel.dispose();
    vi.unstubAllGlobals();
  });
  it("errors from the app's service read as what they are", async () => {
    const { errorText } = await import("../src/architect/carbon/panel");
    const { OekobaudatError } = await import("../src/architect/carbon/oekobaudat");
    expect(errorText(new OekobaudatError("ÖKOBAUDAT answered HTTP 503 (service unavailable)", 503), EN)).toBe("ÖKOBAUDAT answered with an error: ÖKOBAUDAT answered HTTP 503 (service unavailable)");
    expect(errorText(new OekobaudatError("x", undefined, "network"), EN)).toBe("ÖKOBAUDAT could not be reached: x");
    expect(errorText(new OekobaudatError("no GWP", undefined, "data"), EN)).toBe("The ÖKOBAUDAT answer cannot be used: no GWP");
  });
});

describe("xlsx reader of the converters", () => {
  it("reads shared strings, numbers and row numbers from a minimal workbook", () => {
    const wb = `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Baselines" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const rels = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
    const ss = `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Category</t></si><si><t>Product Type</t></si><si><t>Baseline GWP</t></si><si><t>Declared Unit</t></si><si><t>Masonry</t></si><si><t>Fixture brick</t></si><si><t>1 metric ton</t></si></sst>`;
    const sh = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="s"><v>2</v></c><c r="D2" t="s"><v>3</v></c></row>
      <row r="9"><c r="A9" t="s"><v>4</v></c><c r="B9" t="s"><v>5</v></c><c r="C9"><v>321.5</v></c><c r="D9" t="s"><v>6</v></c></row></sheetData></worksheet>`;
    const bytes = zipSync({ "xl/workbook.xml": strToU8(wb), "xl/_rels/workbook.xml.rels": strToU8(rels), "xl/sharedStrings.xml": strToU8(ss), "xl/worksheets/sheet1.xml": strToU8(sh) });
    const sheets = readXlsx(bytes);
    expect(sheets[0].name).toBe("Baselines");
    expect(sheets[0].rows[1]).toEqual({ row: 9, cells: ["Masonry", "Fixture brick", "321.5", "1 metric ton"] });
    const doc = convertClf(sheets, { version: "vTEST", revision: "x", file: "t.xlsx", sha256: "x" });
    expect(doc.entries[0]).toMatchObject({ gwpA1A3: 321.5, source: { table: "Baselines", row: 9 }, gwpPerKg: 0.3215 });
  });
  it("the shipped CLF file matches what the converter writes (same top-level fields)", () => {
    const shipped = JSON.parse(readFileSync(join(root, "data/carbon/clf-baselines/clf-baselines.json"), "utf8"));
    for (const k of ["dataset", "publisher", "version", "revision", "status", "sourcePage", "licence", "attribution", "changes", "entries"]) expect(shipped).toHaveProperty(k);
  });
});
