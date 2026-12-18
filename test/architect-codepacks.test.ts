import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseEpw, MONTH_START } from "../src/climate/epw";
import { validatePack, statusCounts } from "../src/architect/codepacks/format";
import { buildRegistry, registry, SHIPPED, cmpVersion } from "../src/architect/codepacks/registry";
import { ashrae169Zone, thermalZone, zoneMatches } from "../src/architect/codepacks/zones";
import { defaultCodePackSettings, normalizeCodePackSettings, activePacks } from "../src/architect/codepacks/active";
import { packLimit, codeRefs, CHECK_DEFAULTS } from "../src/architect/codepacks/bind";
import { evaluatePack, evaluateRow, DEFAULT_CONSTRUCTIONS, noorValue } from "../src/architect/codepacks/envelope";
import { DEFAULT_CONSTRUCTION_SETS } from "../src/energy/assemble";
import type { CodePack, Requirement } from "../src/architect/codepacks/types";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const pack = (id: string) => registry().packs.find((p) => p.id === id)!;

describe("pack format", () => {
  it("every shipped pack validates and the registry offers all seven", () => {
    for (const f of SHIPPED) expect(validatePack(f)).toMatchObject({ ok: true });
    const r = registry();
    expect(r.rejected).toEqual([]);
    expect(r.packs.map((p) => p.id)).toEqual(["noor-defaults", "iraq", "us", "eu-uk", "gulf", "china", "international"]);
  });

  it("every shipped value has source, clause and a status; rows with a value carry limit, page and reviewer", () => {
    const ids = new Set<string>();
    for (const p of registry().packs) for (const r of p.requirements) {
      expect(ids.has(`${p.id}/${r.id}`)).toBe(false);
      ids.add(`${p.id}/${r.id}`);
      expect(r.source.url).toMatch(/^https:\/\//);
      expect(r.clause.length).toBeGreaterThan(0);
      expect(r.code.length && r.edition.length).toBeTruthy();
      expect(["verified", "transcribed-pending", "needs-purchase", "not-transcribed", "source-unavailable"]).toContain(r.status);
      if (r.status === "verified" || r.status === "transcribed-pending") {
        expect(r.verifiedBy!.length).toBeGreaterThan(20);
        expect(r.source.page).toBeTruthy();
        if (r.comparison !== "info") expect(typeof r.limit).toBe("number");
      } else {
        expect(r.limit).toBeNull();
        expect(r.verifiedBy).toBeNull();
      }
    }
  });

  it("ships no limit for China or the paid standards; Iraq only code 501 Table 4-8/1 (accuracy over coverage)", () => {
    expect(pack("china").requirements.every((r) => r.status === "not-transcribed" && r.limit === null)).toBe(true);
    const iq = pack("iraq").requirements;
    expect(iq.filter((r) => r.limit !== null).every((r) => r.code.includes("501") && r.clause === "Table 4-8/1" && r.status === "verified" && /page image/.test(r.verifiedBy!))).toBe(true);
    expect(iq.some((r) => /1\/2-6/.test(r.clause))).toBe(false); // Table 2-6/1 is heat gain from people, not U-values
    expect(iq.filter((r) => r.code.includes("508")).every((r) => r.status === "source-unavailable" && r.limit === null)).toBe(true);
    const lim = (id: string) => iq.find((r) => r.id === id)!.limit;
    expect([lim("iq501.t4-8-1.roof"), lim("iq501.t4-8-1.wall"), lim("iq501.t4-8-1.window-wwr-le20"), lim("iq501.t4-8-1.window-wwr-gt20"), lim("iq501.t4-8-1.facade"), lim("iq501.t4-8-1.ground-floor"), lim("iq501.t4-8-1.internal-floor"), lim("iq501.t4-8-1.exposed-floor")]).toEqual([0.5, 0.8, 5.2, 3.5, 1.5, 1, 1, 0.5]);
    const paid = registry().packs.flatMap((p) => p.requirements).filter((r) => /ASHRAE|CIBSE|EN 17037|ISO 13788|EN 16798|IES LM-83/.test(r.code));
    expect(paid.length).toBeGreaterThan(8);
    expect(paid.every((r) => r.status === "needs-purchase" && r.limit === null)).toBe(true);
  });

  it("a row is 'verified' only with a recorded PDF check; pending rows say they are not checked", () => {
    const all = registry().packs.flatMap((p) => p.requirements);
    const valued = all.filter((r) => r.status === "verified" || r.status === "transcribed-pending");
    expect(valued).toHaveLength(92); // 51 from the first data + 8 from Iraqi code 501 + 33 Al Sa'fat 2nd edition (2023); promotion moves rows between the two statuses
    for (const r of valued) {
      if (r.status === "verified") expect(r.verifiedBy).toMatch(/\d{4}-\d{2}-\d{2}: checked against .+ \(sha256 [0-9a-f]{16}…\), page \S+, with tools\/codepacks\/verify-pdf\.mjs/);
      else expect(r.verifiedBy).toMatch(/Not yet checked against the PDF itself|awaiting owner confirmation/);
    }
  });

  // Drift guard: these numbers were transcribed (pending a PDF check, see above). The test only
  // catches an accidental edit of the data; it is not evidence that they match the official texts.
  it("drift guard: transcribed values have not changed by accident", () => {
    const lim = (p: string, id: string) => pack(p).requirements.find((r) => r.id === id)!.limit;
    expect(lim("eu-uk", "uk.adl1-2021.t4-1.wall")).toBe(0.26);
    expect(lim("eu-uk", "uk.adl1-2021.t4-1.roof")).toBe(0.16);
    expect(lim("eu-uk", "uk.adl2-2021.t4-1.roof-flat")).toBe(0.18);
    expect(lim("eu-uk", "uk.adl2-2021.t4-1.roof-pitched")).toBe(0.16);
    expect(lim("eu-uk", "uk.adl2-2026.t3-1.window")).toBe(1.6);
    expect(lim("gulf", "dubai.safat2.501-01.t1.wall.silver")).toBe(0.57);
    expect(lim("gulf", "dubai.safat2.501-01.t1.wall.golden")).toBe(0.42);
    expect(lim("gulf", "dubai.safat2.501-01.t1.roof.silver")).toBe(0.3);
    expect(lim("gulf", "dubai.safat3.501-01.t2.lt.silver")).toBe(0.4); // 2nd edition raised LT from 0.25
    expect(lim("gulf", "dubai.safat3.501-01.t3.u.golden")).toBe(1.7);
    expect(lim("gulf", "dubai.safat3.501-01.t4.u.silver")).toBe(1.7);
    expect(lim("gulf", "dubai.safat3.501-01.t4.u.golden")).toBe(1.5);
    expect(lim("gulf", "dubai.safat3.501-01.t5.sc")).toBe(0.76);
    expect(lim("gulf", "dubai.safat3.501-02.villa")).toBe(0.4);
    expect(lim("international", "edge3.energy")).toBe(20);
    expect(lim("international", "edge3.energy-advanced")).toBe(40);
    const c = statusCounts(pack("eu-uk").requirements);
    expect(c.verified + c["transcribed-pending"]).toBe(32);
    expect(c).toMatchObject({ "needs-purchase": 8, "not-transcribed": 1 });
  });

  it("rejects a pack with any bad row, and lists why", () => {
    const base = clone(pack("eu-uk")) as CodePack;
    const bad = (f: (p: CodePack) => void) => { const p = clone(base); f(p); return validatePack(p); };
    expect(bad((p) => { (p.requirements[0] as Requirement).status = "guessed" as never; })).toMatchObject({ ok: false });
    expect(bad((p) => { const r = p.requirements.find((x) => x.status === "needs-purchase")!; r.limit = 0.5; })).toMatchObject({ ok: false });
    expect(bad((p) => { p.requirements[0].verifiedBy = null; })).toMatchObject({ ok: false });
    expect(bad((p) => { p.requirements[1].id = p.requirements[0].id; })).toMatchObject({ ok: false });
    expect(bad((p) => { p.requirements[0].source.url = "ftp://x"; })).toMatchObject({ ok: false });
    expect(bad((p) => { p.requirements[0].applicability = { option: { id: "level", values: ["gold"] } } as never; })).toMatchObject({ ok: false });
    expect(bad((p) => { p.requirements[0].applicability = { options: [{ id: "level", values: ["gold"] }] }; })).toMatchObject({ ok: false });
    expect(bad((p) => { p.requirements[0].source.page = undefined as never; })).toMatchObject({ ok: false });
    expect(bad((p) => { p.requirements[0].applicability = { wwr: { min: 0.6, max: 0.4 } }; })).toMatchObject({ ok: false });
    expect(bad((p) => { const r = p.requirements.find((x) => x.check === "envelope.u")!; r.status = "transcribed-pending"; r.candidate = 0.3; })).toMatchObject({ ok: false }); // eu-uk has no pending rows left
    expect(bad((p) => { p.requirements[0].applicability = { effectiveFrom: "2028-01-01", effectiveUntil: "2027-01-01" }; })).toMatchObject({ ok: false });
    const r = bad((p) => { p.formatVersion = 2 as never; });
    expect(r.ok ? [] : r.errors.join()).toContain("formatVersion");
  });

  it("the registry keeps the newest version of a pack and skips broken files", () => {
    const a = clone(pack("international")), b = { ...clone(pack("international")), packVersion: "2027.1" }, broken = { ...clone(pack("gulf")), id: "Bad Id" };
    const r = buildRegistry([a, b, broken]);
    expect(r.packs.map((p) => `${p.id}@${p.packVersion}`)).toEqual(["international@2027.1"]);
    expect(r.rejected).toHaveLength(1);
    expect(cmpVersion("2026.12", "2026.9")).toBeGreaterThan(0);
  });
});

describe("ASHRAE 169 climate zone", () => {
  /** 8760 hours from a daily-mean function (each day flat). */
  const year = (f: (day: number) => number) => Float32Array.from({ length: 8760 }, (_, h) => f(Math.floor(h / 24)));
  const monthOf = (day: number) => MONTH_START.findIndex((s) => s > day * 24) - 1;

  it("thermal criteria of IECC 2021 Table C301.3", () => {
    expect([thermalZone(6001, 0), thermalZone(6000, 0), thermalZone(5001, 0), thermalZone(5000, 0), thermalZone(3501, 0), thermalZone(3500, 2000)]).toEqual([0, 1, 1, 2, 2, 3]);
    expect([thermalZone(100, 2001), thermalZone(100, 3001), thermalZone(100, 4001), thermalZone(100, 5001), thermalZone(100, 7001)]).toEqual([4, 5, 6, 7, 8]);
  });

  it("hot example: 25 °C all year → CDD10 = 15 × 365 = 5475; an all-zero rain column is no data, so no letter", () => {
    const z = ashrae169Zone(year(() => 25), new Float32Array(8760), 33);
    expect(z.cdd10).toBeCloseTo(5475, 6);
    expect(z.hdd18).toBe(0);
    expect(z.moisture).toBeNull();
    expect(z.zone).toBe("1");
  });

  it("hot dry example with real (light, winter) rain → 1B", () => {
    const rain = Float32Array.from({ length: 8760 }, (_, h) => { const m = monthOf(Math.floor(h / 24)); return m <= 1 || m >= 10 ? 0.01 : 0; });
    const z = ashrae169Zone(year(() => 25), rain, 33);
    expect(z.precipMm).toBeGreaterThan(0);
    expect(z.zone).toBe("1B");
  });

  it("a rain column that is mostly unreadable is no data", () => {
    const rain = Float32Array.from({ length: 8760 }, (_, h) => (h % 5 === 0 ? 1 : NaN));
    expect(ashrae169Zone(year(() => 25), rain, 33).moisture).toBeNull();
  });

  it("cold example: −15 °C Nov-Mar (151 days), 15 °C Apr-Oct (214 days) → HDD18 = 151×33 + 214×3 = 5625, zone 7", () => {
    const z = ashrae169Zone(year((d) => (monthOf(d) >= 3 && monthOf(d) <= 9 ? 15 : -15)), new Float32Array(8760).fill(0.1), 45.75);
    expect(z.hdd18).toBeCloseTo(5625, 6);
    expect(z.cdd10).toBeCloseTo(1070, 6);
    expect(z.zone).toBe("7");
  });

  it("marine example: 10 °C Oct-Mar, 15 °C Apr-Sep, wet winter → HDD18 = 182×8 + 183×3 = 2005, zone 4C", () => {
    const rain = Float32Array.from({ length: 8760 }, (_, h) => { const m = monthOf(Math.floor(h / 24)); return (m >= 3 && m <= 8 ? 5 : 30) / ((MONTH_START[m + 1] - MONTH_START[m])); });
    const z = ashrae169Zone(year((d) => (monthOf(d) >= 3 && monthOf(d) <= 8 ? 15 : 10)), rain, 51);
    expect(z.hdd18).toBeCloseTo(2005, 6);
    expect(z.zone).toBe("4C");
  });

  it("no precipitation in the file: the letter is not determined", () => {
    const z = ashrae169Zone(year(() => 25), null, 33);
    expect(z.moisture).toBeNull();
    expect(z.zone).toBe("1");
    expect(zoneMatches(["1A", "2B"], z)).toBe(true);
    expect(zoneMatches(["2B"], z)).toBe(false);
  });

  const epw = (city: string) => parseEpw(readFileSync(join(__dirname, "..", "data", "epw", "2026.2", `IRQ_${city}_ERA5-Shams_2026.2.epw`), "utf8"));
  // Expected values computed independently (Python, mean of 24 hourly values per day) from the same files.
  it("Baghdad ERA5 2026.2: CDD10 5745, HDD18 447, P 185 mm mostly in winter → 1B", () => {
    const e = epw("Baghdad");
    const z = ashrae169Zone(e.dryBulb, e.rainDepth, e.location.lat);
    expect(z.cdd10).toBeCloseTo(5744.8, 0);
    expect(z.hdd18).toBeCloseTo(447.1, 0);
    expect(z.precipMm).toBeCloseTo(184.9, 0);
    expect(z.zone).toBe("1B");
  });

  it("Baghdad ERA5 2026.2d (the default release): CDD10 5726, HDD18 451 → 1B", () => {
    const e = parseEpw(readFileSync(join(__dirname, "..", "data", "epw", "2026.2d", "IRQ_Baghdad_ERA5-Shams_2026.2d.epw"), "utf8"));
    const z = ashrae169Zone(e.dryBulb, e.rainDepth, e.location.lat);
    expect(z.cdd10).toBeCloseTo(5725.9, 0);
    expect(z.hdd18).toBeCloseTo(451.3, 0);
    expect(z.precipMm).toBeCloseTo(184.9, 0);
    expect(z.zone).toBe("1B");
  });

  it("Duhok ERA5 2026.2: CDD10 4056 → 2B", () => {
    const e = epw("Duhok");
    const z = ashrae169Zone(e.dryBulb, e.rainDepth, e.location.lat);
    expect(z.cdd10).toBeCloseTo(4056.1, 0);
    expect(z.zone).toBe("2B");
  });
});

describe("binding of existing checks", () => {
  it("with Noor defaults or non-verified rows, every bound value stays Noor's", () => {
    for (const id of ["noor-defaults", "eu-uk", "us", "iraq"]) {
      const s = { ...defaultCodePackSettings(), pack: id };
      for (const [k, d] of Object.entries(CHECK_DEFAULTS)) expect(packLimit(k, d.value, s)).toEqual({ value: d.value, from: "default" });
    }
  });

  it("a verified, applicable, in-force row replaces the default and names code, edition and clause", () => {
    const p = clone(pack("eu-uk")) as CodePack;
    const r = p.requirements.find((x) => x.check === "tm59.b.maxHours")!;
    Object.assign(r, { status: "verified", limit: 30, verifiedBy: "test 2026-12-11" });
    const s = { ...defaultCodePackSettings(), pack: "eu-uk", buildingType: "dwelling" as const };
    expect(packLimit("tm59.b.maxHours", 32, s, [p])).toMatchObject({ value: 30, from: "pack", ref: { code: "CIBSE TM59", edition: "2017", clause: "criterion (b)" } });
    // Not for a non-dwelling (TM59 is for homes), nor before the row is in force.
    expect(packLimit("tm59.b.maxHours", 32, { ...s, buildingType: "nonDwelling" }, [p]).from).toBe("default");
    r.applicability = { ...r.applicability, effectiveFrom: "2030-01-01" };
    expect(packLimit("tm59.b.maxHours", 32, s, [p], "2026-12-11").from).toBe("default");
    const refs = codeRefs(["tm59.b.maxHours"], s, [p], "2031-01-01");
    expect(refs[0]).toMatchObject({ used: "pack", value: 30 });
  });

  it("only 'verified' rows bind; zone-scoped rows bind only in a known matching zone; WWR rows never bind", () => {
    const p = clone(pack("eu-uk")) as CodePack;
    const r = p.requirements.find((x) => x.check === "tm59.b.maxHours")!;
    const s = { ...defaultCodePackSettings(), pack: "eu-uk", buildingType: "dwelling" as const };
    Object.assign(r, { status: "transcribed-pending", limit: 30, verifiedBy: "test 2026-12-11" });
    expect(packLimit("tm59.b.maxHours", 32, s, [p], "2026-12-11", null).from).toBe("default");
    r.status = "verified";
    r.applicability = { ...r.applicability, zones: { system: "ashrae169", list: ["2B"] } };
    const z = (zone: string) => ({ ...ashrae169Zone(Float32Array.from({ length: 8760 }, () => 25), null, 33), zone, thermal: Number(zone[0]), moisture: (zone[1] ?? null) as "A" | "B" | "C" | null });
    expect(packLimit("tm59.b.maxHours", 32, s, [p], "2026-12-11", null).from).toBe("default");
    expect(packLimit("tm59.b.maxHours", 32, s, [p], "2026-12-11", z("1B")).from).toBe("default");
    expect(packLimit("tm59.b.maxHours", 32, s, [p], "2026-12-11", z("2B")).from).toBe("pack");
    expect(packLimit("tm59.b.maxHours", 32, s, [p], "2026-12-11", z("2")).from).toBe("default"); // letter unknown
    r.applicability = { ...r.applicability, zones: undefined, wwr: { min: 0, max: 0.4 } };
    expect(packLimit("tm59.b.maxHours", 32, s, [p], "2026-12-11", null).from).toBe("default");
  });

  it("the active store notifies only when something a check depends on changes", async () => {
    const { setActiveSettings, onActivePacks } = await import("../src/architect/codepacks/active");
    const { packWatcher } = await import("../src/architect/codepacks/wire");
    const base = { ...defaultCodePackSettings(), pack: "eu-uk" };
    setActiveSettings(base);
    const f = vi.fn();
    const off = onActivePacks(f);
    setActiveSettings({ ...base, constructions: { wall: "wall-block-200" } });
    expect(f).not.toHaveBeenCalled();
    const run = vi.fn();
    const w = packWatcher(["tm52.c1.share"], run);
    setActiveSettings({ ...base, pack: "us" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled(); // hidden: marked stale instead
    expect(w.shown(true)).toBe(true);
    expect(w.shown(true)).toBe(false);
    setActiveSettings({ ...base, pack: "eu-uk" });
    expect(run).toHaveBeenCalledTimes(1); // visible: runs at once
    w.off(); off();
    setActiveSettings(defaultCodePackSettings());
  });

  it("codeRefs lists the non-verified rows so the panel can say why Noor's value is used", () => {
    const s = { ...defaultCodePackSettings(), pack: "us", extras: ["eu-uk"], buildingType: "nonDwelling" as const };
    const [leed, tm52] = codeRefs(["leed.sda.avg2", "tm52.c1.share"], s, activePacks(s));
    expect(leed).toMatchObject({ used: "default", value: 0.55 });
    expect(leed.rows[0]).toMatchObject({ pack: "us", status: "not-transcribed", limit: null, candidate: 0.55 });
    expect(tm52.rows[0]).toMatchObject({ pack: "eu-uk", status: "needs-purchase", code: "CIBSE TM52" });
  });

  it("settings normalise: unknown packs, options and elements are dropped", () => {
    const s = normalizeCodePackSettings({ pack: "gulf", extras: ["international", "gulf", "nope", "noor-defaults"], buildingType: "x", options: { gulf: { level: "golden", bad: "y" }, international: { level: "platinum" } }, constructions: { wall: "wall-brick-360", sky: "x" } });
    expect(s).toEqual({ v: 1, pack: "gulf", extras: ["international"], buildingType: "nonDwelling", options: { gulf: { level: "golden" } }, constructions: { wall: "wall-brick-360" } });
    expect(normalizeCodePackSettings(null).pack).toBe("noor-defaults");
  });
});

describe("envelope check", () => {
  it("default constructions are the energy engine's default set", () => {
    const d = DEFAULT_CONSTRUCTION_SETS[0];
    expect(DEFAULT_CONSTRUCTIONS).toEqual({ wall: d.exteriorWall, roof: d.roof, exposedFloor: d.exposedFloor, groundFloor: d.groundFloor, window: d.window, rooflight: d.skylight, door: d.door });
  });

  it("UK non-dwelling 2021: a typical Iraqi brick wall exceeds 0.26, ground floor and windows get no verdict", () => {
    const s = { ...defaultCodePackSettings(), pack: "eu-uk" };
    const rep = evaluatePack(pack("eu-uk"), { settings: s, zone: null, today: "2026-12-11" }, {});
    const row = (id: string) => rep.rows.find((r) => r.req.id === id)!;
    expect(row("uk.adl2-2021.t4-1.wall")).toMatchObject({ verdict: "exceeds", inForce: "inForce" });
    expect(row("uk.adl2-2021.t4-1.wall").noor!.value).toBeGreaterThan(1);
    expect(row("uk.adl2-2021.t4-1.ground-floor")).toMatchObject({ verdict: null, why: "groundFloor" });
    expect(row("uk.adl2-2021.t4-1.window")).toMatchObject({ verdict: null, why: "wholeWindow" });
    expect(row("uk.adl2-2026.t3-1.wall").inForce).toBe("notYet");
    expect(row("cibse.tm52.c1.share")).toBeUndefined(); // its tool (overheating check) is hidden: no row
    expect(rep.rows.some((r) => r.req.id.startsWith("uk.adl1"))).toBe(false); // dwelling rows hidden
    expect(rep.hidden).toBeGreaterThan(0);
  });

  it("Dubai Silver/Golden options choose the row; WWR-dependent glazing rows wait for the WWR", () => {
    const g = pack("gulf");
    const ctx = (level: string, jurisdiction = "dubai") => ({ settings: { ...defaultCodePackSettings(), pack: "gulf", options: { gulf: { level, jurisdiction } } }, zone: null, today: "2026-12-11" });
    const silver = evaluatePack(g, ctx("silver"), { wall: "wall-brick-240" });
    expect(silver.rows.some((r) => r.req.id.endsWith(".golden"))).toBe(false);
    expect(silver.rows.find((r) => r.req.id === "dubai.safat3.501-01.t2.lt.silver")).toMatchObject({ verdict: null, why: "needsWwr" });
    expect(silver.rows.find((r) => r.req.id === "dubai.safat2.501-01.t2.lt.silver")).toMatchObject({ verdict: null }); // Version 2.0 superseded by the 2023 edition
    const gold = evaluatePack(g, ctx("golden"), {});
    expect(gold.rows.some((r) => r.req.id === "dubai.safat3.501-01.t1.wall.golden")).toBe(true);
  });

  it("Iraq code 501: verified (double-read) verdicts for wall and roof; windows wait for the WWR; facade and internal floor have no Noor value", () => {
    const rep = evaluatePack(pack("iraq"), { settings: { ...defaultCodePackSettings(), pack: "iraq" }, zone: null, today: "2026-12-11" }, {});
    const row = (id: string) => rep.rows.find((r) => r.req.id === id)!;
    expect(row("iq501.t4-8-1.wall")).toMatchObject({ provisional: false });
    expect(["meets", "exceeds"]).toContain(row("iq501.t4-8-1.wall").verdict);
    expect(row("iq501.t4-8-1.window-wwr-le20")).toMatchObject({ verdict: null, why: "wholeWindow" });
    expect(row("iq501.t4-8-1.facade")).toMatchObject({ verdict: null, why: "noValue" });
    expect(row("iq501.t4-8-1.internal-floor")).toMatchObject({ verdict: null, why: "noValue" });
    expect(row("iq501.t4-8-1.ground-floor")).toMatchObject({ verdict: null, why: "groundFloor" });
    expect(row("iq508.shgc")).toMatchObject({ verdict: null, why: "status" });
  });

  it("WWR bounds: Iraq's ≤ 20 % and > 20 % window rows never both apply (20, 19.99, 20.01 %)", async () => {
    const { wwrIn, applies } = await import("../src/architect/codepacks/applies");
    const iq = pack("iraq");
    const le = iq.requirements.find((r) => r.id === "iq501.t4-8-1.window-wwr-le20")!;
    const gt = iq.requirements.find((r) => r.id === "iq501.t4-8-1.window-wwr-gt20")!;
    const at = (wwr: number) => [le, gt].filter((r) => applies(iq, r, { settings: { ...defaultCodePackSettings(), pack: "iraq" }, zone: null, today: "2026-12-11", wwr })).map((r) => r.id);
    expect(at(20)).toEqual([le.id]);
    expect(at(19.99)).toEqual([le.id]);
    expect(at(20.01)).toEqual([gt.id]);
    expect(at(0)).toEqual([le.id]);
    expect(at(100)).toEqual([gt.id]);
    expect([wwrIn({ max: 40, maxExclusive: true }, 40), wwrIn({ max: 40 }, 40), wwrIn({ min: 40, max: 60 }, 40)]).toEqual([false, true, true]);
    // Unknown WWR: both rows are listed and wait for it.
    const rep = evaluatePack(iq, { settings: { ...defaultCodePackSettings(), pack: "iraq" }, zone: null, today: "2026-12-11" }, {});
    expect(rep.rows.filter((r) => r.req.id.includes("window-wwr")).map((r) => r.req.id)).toEqual([le.id, gt.id]);
  });

  it("the format rejects malformed exclusive WWR bounds", () => {
    const p = clone(pack("iraq")) as CodePack;
    const w = (x: object) => { const q = clone(p); q.requirements[0].applicability = { wwr: x as never }; return validatePack(q).ok; };
    expect(w({ min: 20, minExclusive: true })).toBe(true);
    expect(w({ max: 20, minExclusive: true })).toBe(false);
    expect(w({ min: 20, max: 20, maxExclusive: true })).toBe(false);
    expect(w({ min: 20, minExclusive: "yes" })).toBe(false);
  });

  it("Dubai rows apply only when the project is in Dubai (jurisdiction option)", () => {
    const g = pack("gulf");
    const ctx = (jurisdiction?: string) => ({ settings: { ...defaultCodePackSettings(), pack: "gulf", options: { gulf: { level: "silver", ...(jurisdiction ? { jurisdiction } : {}) } } }, zone: null, today: "2026-12-11" });
    const dubai = (rep: ReturnType<typeof evaluatePack>) => rep.rows.filter((r) => r.req.id.startsWith("dubai.")).length;
    expect(dubai(evaluatePack(g, ctx(), {}))).toBe(0);
    expect(dubai(evaluatePack(g, ctx("abuDhabi"), {}))).toBe(0);
    expect(dubai(evaluatePack(g, ctx("dubai"), {}))).toBeGreaterThan(0);
  });

  it("transcribed rows give a provisional verdict; superseded rows give none; not-yet rows keep one (shown as 'would')", () => {
    const s = { ...defaultCodePackSettings(), pack: "eu-uk" };
    const row = (today: string, id: string) => evaluatePack(pack("eu-uk"), { settings: s, zone: null, today }, {}).rows.find((r) => r.req.id === id)!;
    expect(row("2026-12-11", "uk.adl2-2021.t4-1.wall")).toMatchObject({ verdict: "exceeds", provisional: false }); // verified against the PDF on 2026-12-11
    expect(row("2026-12-11", "uk.adl2-2026.t3-1.wall")).toMatchObject({ inForce: "notYet", verdict: "exceeds" });
    const later = row("2028-01-01", "uk.adl2-2021.t4-1.wall");
    expect(later).toMatchObject({ inForce: "superseded", verdict: null, why: "superseded" });
  });

  it("an insulated roof meets a limit its plain slab exceeds (comparison at 3 decimals)", () => {
    const r = pack("gulf").requirements.find((x) => x.id === "dubai.safat3.501-01.t1.roof.silver")!;
    const ctx = { settings: { ...defaultCodePackSettings(), pack: "gulf" }, zone: null, today: "2026-12-11" };
    const plain = evaluateRow(pack("gulf"), r, ctx, { roof: "roof-slab" });
    const ins = evaluateRow(pack("gulf"), r, ctx, { roof: "roof-slab-insulated" });
    expect(plain.verdict).toBe("exceeds");
    expect(ins.noor!.value).toBeLessThan(plain.noor!.value);
    expect(noorValue(r, { roof: "nope" })!.of).toBe("roof-slab"); // unknown id falls back to the default
  });
});

describe("existing checks take limits as parameters (wiring)", () => {
  it("LEED, TM59 (b), TM52 and the ISO 13788 mould criterion use the numbers they are given", async () => {
    const { leedDaylight, LEED_DEFAULT_LIMITS } = await import("../src/architect/compliance/leed");
    const { tm59b, tm52 } = await import("../src/architect/overheating/criteria");
    const { glaser } = await import("../src/architect/condensation/glaser");
    const a = { spaces: [{ id: "a", name: "A", area: 10, regularlyOccupied: true, sda: 0.5, ase: 0.12 }], gridSize: 0.5, workPlaneHeight: 0.762, occupancy: { start: 8, end: 18 }, blindsRuleApplied: true, source: "t" };
    expect(leedDaylight(a).points).toBe(1);
    expect(leedDaylight(a, "newConstruction", { ...LEED_DEFAULT_LIMITS, avg2: 0.5 }).points).toBe(2);
    expect(leedDaylight(a, "newConstruction", { ...LEED_DEFAULT_LIMITS, ase: 0.15 }).aseOver).toEqual([]);
    const top = new Float32Array(8760).fill(27);
    expect(tm59b(top).pass).toBe(false);
    expect(tm59b(top, { limitC: 28, maxHours: 32 }).pass).toBe(true);
    const trm = new Float32Array(8760).fill(20);
    const hot = new Float32Array(8760).fill(28.5); // Tmax(20, II) = 0.33×20 + 18.8 + 3 = 28.4: ΔT rounds to 0
    expect(tm52(hot, null, trm, "II").c1!.pass).toBe(true);
    // One hour at ΔT = 2 K: passes all three default criteria, fails a tighter criterion 3 limit.
    const spike = hot.slice(); spike[4000] = 30.4;
    expect(tm52(spike, null, trm, "II").verdict).toBe("pass");
    const tight = tm52(spike, null, trm, "II", { c1Share: 0.03, c2Max: 6, c3Max: 1.5 });
    expect(tight.c3!.pass).toBe(false);
    expect(tight.failed).toBe(1); // TM52 fails a room on two of three criteria
    expect(tm52(spike, null, trm, "II", { c1Share: 0.03, c2Max: 1.5, c3Max: 1.5 }).verdict).toBe("fail");
    const climate = { te: Array(12).fill(0), rhe: Array(12).fill(80), pe: Array(12).fill(490) };
    const layers = [{ name: "w", R: 0.5, sd: 1 }];
    const f8 = glaser(layers, climate, { humidityClass: 3 }, 0.13).surface!.fMinMould;
    const f7 = glaser(layers, climate, { humidityClass: 3, phiSiCr: 0.7 }, 0.13).surface!.fMinMould;
    expect(f7).toBeGreaterThan(f8);
  });

  it("Code references say which value is used and from where", async () => {
    const { setActiveSettings } = await import("../src/architect/codepacks/active");
    const { refLines } = await import("../src/architect/codepacks/refs");
    const { EN } = await import("../src/architect/codepacks/strings");
    setActiveSettings({ ...defaultCodePackSettings(), pack: "eu-uk", buildingType: "dwelling" });
    const l = refLines(["tm59.b.maxHours"], EN).join("\n");
    expect(l).toContain("Noor's default");
    expect(l).toContain("CIBSE TM59");
    expect(l).toContain("needs purchased standard");
    setActiveSettings(defaultCodePackSettings());
    expect(refLines(["tm59.b.maxHours"], EN)[0]).toBe(EN.noPackChosen);
  });
});
