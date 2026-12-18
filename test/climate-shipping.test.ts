import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain ESM tool without types
import * as S from "../tools/climate/shipping.mjs";

let B: typeof import("../src/climate/builtin");
beforeAll(async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  B = await import("../src/climate/builtin");
});

const manifest = JSON.parse(readFileSync("data/epw/releases.json", "utf8"));

/** A fake repo with data/epw/<release>/ files and a manifest. */
function fakeRepo(files: string[], m: unknown) {
  const root = mkdtempSync(join(tmpdir(), "noor-ship-"));
  for (const f of files) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), "x");
  }
  mkdirSync(join(root, "data/epw"), { recursive: true });
  writeFileSync(join(root, "data/epw/releases.json"), JSON.stringify(m));
  return root;
}

describe("climate files that ship (data/epw/releases.json)", () => {
  it("the committed manifest is valid and nothing internal is under data/epw", () => {
    const { errors, files } = S.validateManifest(manifest);
    expect(errors).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
    expect(S.scanForbidden()).toEqual([]);
    expect(S.preBuildErrors()).toEqual([]);
    // default for new projects is explicit and listed (which one is the manifest's choice, not the test's)
    expect(manifest.releases.map((r: { release: string }) => r.release)).toContain(manifest.default);
  });

  it("the app bundles exactly the listed files, no 2026.2c, TMYx or comparison file", () => {
    const listed = S.validateManifest(manifest).files as { site: string; release: string; file: string }[];
    const sites = [...new Set(listed.map((f) => f.site))];
    for (const site of sites) {
      const want = listed.filter((f) => f.site === site).map((f) => f.release).sort(B.compareReleases);
      expect(B.builtinReleases(site)).toEqual(want);
    }
    for (const f of listed) {
      expect(f.file).toMatch(S.FILE_RE);
      expect(f.file).not.toMatch(/_ERA5-Shams_\d{4}\.\d+c\.epw$/);
      expect(f.file).not.toMatch(/tmyx|onebuilding|_airport/i);
    }
  });

  it("the default release of new projects is the manifest default, not the newest", () => {
    expect(B.DEFAULT_CLIMATE_RELEASE).toBe(manifest.default);
    expect(B.builtinRelease("baghdad")).toBe(manifest.default);
  });

  it("builtin.ts does not glob data/epw", () => {
    const src = readFileSync("src/climate/builtin.ts", "utf8");
    expect(src).not.toMatch(/import\.meta\.glob/);
    for (const f of readdirSync("src", { recursive: true }) as string[]) {
      if (!/\.ts$/.test(f)) continue;
      expect(readFileSync(join("src", f), "utf8"), f).not.toMatch(/import\.meta\.glob\([^)]*data\/epw/);
    }
  });

  it("rejects a station-corrected, third-party, comparison or unlisted default entry", () => {
    const ok = "data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw";
    const bad = (rel: string, file: string, dflt = "2026.2") =>
      S.validateManifest({ default: dflt, releases: [{ release: "2026.2", files: ["IRQ_Baghdad_ERA5-Shams_2026.2.epw"] }, { release: rel, files: [file] }] },
        fakeRepo([ok, `data/epw/${rel}/${file}`], {})).errors as string[];
    expect(bad("2026.2c", "IRQ_Baghdad_ERA5-Shams_2026.2c.epw").join()).toMatch(/station-corrected/);
    expect(bad("2026.2b", "IRQ_BG_Baghdad.Intl.AP.406500_TMYx.2011-2025.epw").join()).toMatch(/TMYx/);
    expect(bad("2026.2b", "IRQ_Baghdad_ERA5-Shams_2026.2b_airport.epw").join()).toMatch(/comparison-point/);
    expect(bad("2026.2b", "IRQ_Baghdad_ERA5-Shams_2026.2.epw").join()).toMatch(/name must be/);
    expect(bad("2026.2b", "IRQ_Baghdad_ERA5-Shams_2026.2b.epw", "2026.2c").join()).toMatch(/default/);
    expect(bad("2026.2b", "IRQ_Baghdad_ERA5-Shams_2026.2b.epw")).toEqual([]);
    // a listed file that is missing
    const root = fakeRepo([ok], {});
    expect(S.validateManifest({ default: "2026.2", releases: [{ release: "2026.2", files: ["IRQ_Basra_ERA5-Shams_2026.2.epw"] }] }, root).errors.join()).toMatch(/missing/);
  });

  it("switching the default to 2026.2b is one line once its files are listed", () => {
    const m = { default: "2026.2", releases: [
      { release: "2026.2", files: ["IRQ_Baghdad_ERA5-Shams_2026.2.epw"] },
      { release: "2026.2b", files: ["IRQ_Baghdad_ERA5-Shams_2026.2b.epw"] }] };
    const root = fakeRepo(["data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw"], m);
    expect(S.validateManifest(m, root).errors).toEqual([]);
    expect(S.virtualModuleSource(root)).toMatch(/DEFAULT_RELEASE = "2026\.2";/);
    writeFileSync(join(root, "data/epw/releases.json"), JSON.stringify({ ...m, default: "2026.2b" }));
    expect(S.virtualModuleSource(root)).toMatch(/DEFAULT_RELEASE = "2026\.2b";/);
  });

  it("the pre-build check refuses internal files anywhere under data/epw", () => {
    const m = { default: "2026.2", releases: [{ release: "2026.2", files: ["IRQ_Baghdad_ERA5-Shams_2026.2.epw"] }] };
    const base = ["data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw"];
    expect(S.preBuildErrors(fakeRepo(base, m))).toEqual([]);
    expect(S.preBuildErrors(fakeRepo([...base, "data/epw/2026.2c/IRQ_Baghdad_ERA5-Shams_2026.2c.epw"], m)).join()).toMatch(/2026\.2c.*station-corrected/);
    expect(S.preBuildErrors(fakeRepo([...base, "data/epw/ref/IRQ_BG_Baghdad.Intl.AP.406500_TMYx.2011-2025.epw"], m)).join()).toMatch(/TMYx/);
    expect(S.preBuildErrors(fakeRepo([...base, "data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2_airport.epw"], m)).join()).toMatch(/comparison/);
    // an unlisted but harmless folder (e.g. 2026.2b before it is listed) does not ship and is allowed
    expect(S.preBuildErrors(fakeRepo([...base, "data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw"], m))).toEqual([]);
    // the virtual module only imports listed files
    const src = S.virtualModuleSource(fakeRepo([...base, "data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw"], m));
    expect(src).toContain("2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw?url");
    expect(src).not.toContain("2026.2b");
  });

  it("the post-build check finds any EPW in the build that is not listed", () => {
    const files = [{ file: "IRQ_Baghdad_ERA5-Shams_2026.2.epw" }];
    const dist = mkdtempSync(join(tmpdir(), "noor-dist-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "assets", "IRQ_Baghdad_ERA5-Shams_2026.2-Bx1_9aQz.epw"), "x");
    expect(S.checkDist(dist, files)).toEqual([]);
    writeFileSync(join(dist, "assets", "IRQ_Baghdad_ERA5-Shams_2026.2c-Cx1_9aQz.epw"), "x");
    writeFileSync(join(dist, "assets", "IRQ_Basra_ERA5-Shams_2026.2-Dd2_8bQz.epw"), "x");
    const errs = S.checkDist(dist, files).join("\n");
    expect(errs).toMatch(/2026\.2c.*station-corrected/);
    expect(errs).toMatch(/Basra.*not listed/);
  });

  // Re-review R5: switching the default is one line in the manifest. Every listed release must
  // bring its own Methods text (EN and AR) and build report, so Methods never describes another release.
  describe("Methods weather text follows the default release", () => {
    let W: typeof import("../src/ui/methods-weather");
    beforeAll(async () => {
      W = await import("../src/ui/methods-weather");
    });
    const OLD_2026_2 = {"en": "The built-in climate files are ERA5 2026.2. All 18 governorate capitals of Iraq are built the same way, with the same ERA5 pipeline. Baghdad, for example, is hourly data from ERA5, the European reanalysis (Copernicus Climate Change Service), for 2011-07 to 2026-06, taken at the ERA5 grid point nearest the city (the grid is 0.25°, about 25 to 30 km). A typical year is selected month by month with the method of ISO 15927-4, and direct normal irradiance is derived from the ERA5 direct radiation. The twelve months are joined with a straight-line blend over the 6 hours either side of each join (in 2026.2 temperature, dew point, humidity, pressure and longwave radiation are each blended on their own, so at a few join hours the humidity does not quite match the temperature and dew point; later releases blend temperature, dew point, pressure and longwave between each month's own continuation and recompute the humidity, so the three always agree). The CC-BY change notice in each file's header lists exactly these steps. The result is a standard EPW file. The typical months are Jan 2015, Feb 2015, Mar 2016, Apr 2017, May 2015, Jun 2017, Jul 2011, Aug 2012, Sep 2019, Oct 2017, Nov 2022 and Dec 2012. Release 2026.2 is plain ERA5: no elevation adjustment and no station correction (see below).", "ar": "ملفات المناخ المدمجة هي ERA5 2026.2. وتُبنى مراكز المحافظات العراقية الثماني عشرة كلها بالمسار نفسه من ERA5. فمثلاً بغداد: بيانات ساعية من ERA5، إعادة التحليل الأوروبية (خدمة كوبرنيكوس لتغيّر المناخ)، للفترة [[2011-07]] إلى [[2026-06]]، مأخوذة عند أقرب نقطة من شبكة ERA5 إلى المدينة (الشبكة [[0.25°]]، أي نحو [[25]] إلى [[30 km]]). تُختار سنة نموذجية شهراً بشهر بطريقة ISO 15927-4، ويُشتق الإشعاع المباشر العمودي من الإشعاع المباشر في ERA5. وتُوصل الأشهر الاثنا عشر بمزج خطي على مدى [[6]] ساعات قبل كل وصلة وبعدها (في الإصدار [[2026.2]] تُمزج درجة الحرارة ونقطة الندى والرطوبة والضغط والإشعاع طويل الموجة كلٌّ على حدة، فلا تطابق الرطوبة تماماً درجة الحرارة ونقطة الندى في بضع ساعات عند الوصلات؛ أما الإصدارات اللاحقة فتمزج درجة الحرارة ونقطة الندى والضغط والإشعاع طويل الموجة بين امتداد كل شهر نفسه ثم تعيد حساب الرطوبة، فتتطابق الثلاثة دائماً). ويذكر إشعار التعديلات (CC-BY) في ترويسة كل ملف هذه الخطوات بالضبط. والناتج ملف EPW قياسي. الأشهر النموذجية هي: كانون الثاني [[2015]]، شباط [[2015]]، آذار [[2016]]، نيسان [[2017]]، أيار [[2015]]، حزيران [[2017]]، تموز [[2011]]، آب [[2012]]، أيلول [[2019]]، تشرين الأول [[2017]]، تشرين الثاني [[2022]]، كانون الأول [[2012]]. والإصدار [[2026.2]] هو ERA5 كما هو: بلا تصحيح للارتفاع وبلا تصحيح بالمحطات (انظر أدناه)."};

    it("every listed release has a Methods text in both languages and a build report with window and typical months", () => {
      const info = S.releaseInfo(manifest);
      for (const r of manifest.releases as { release: string }[]) {
        expect(W.RELEASE_TEXT[r.release]?.en, r.release).toBeTruthy();
        expect(W.RELEASE_TEXT[r.release]?.ar, r.release).toBeTruthy();
        expect(info[r.release].period, r.release).toMatch(/^\d{4}-\d{2} to \d{4}-\d{2}$/);
        expect(Object.keys(info[r.release].typicalMonths ?? {}), r.release).toHaveLength(12);
      }
    });

    it("the Methods page describes the manifest default, with that release's own window and months", () => {
      const def = manifest.default as string;
      const info = S.releaseInfo(manifest)[def];
      expect(W.METHODS_RELEASE).toBe(def);
      for (const l of ["en", "ar"] as const) {
        const m = W.weatherMethod(l);
        expect(m).toContain(`ERA5 ${def}.`);
        expect(m).toContain(W.RELEASE_TEXT[def][l].summary);
        for (const y of Object.values(info.typicalMonths as Record<string, number>)) expect(m).toContain(String(y));
        for (const d of info.period.split(" to ")) expect(m).toContain(d);
      }
    });

    it("release 2026.2 reads exactly as before (its text is unchanged by the switch to generated text)", () => {
      expect(W.weatherMethod("en", "2026.2")).toBe(OLD_2026_2.en);
      expect(W.weatherMethod("ar", "2026.2")).toBe(OLD_2026_2.ar);
    });

    it("2026.2b already has its text, so making it the default needs only the manifest line", () => {
      for (const l of ["en", "ar"] as const) {
        const m = W.weatherMethod(l, "2026.2b");
        expect(m).toContain("2026.2b");
        expect(m).not.toContain(W.RELEASE_TEXT["2026.2"][l].summary);
        expect(W.weatherElevationLimit(l, "2026.2b")).toMatch(/6\.5 K/);
      }
      expect(() => W.weatherMethod("en", "2099.1")).toThrow(/no text for climate release 2099\.1/);
    });

    it("the radiation statements describe the default release, with its own numbers (audit ACC-3)", () => {
      const def = manifest.default as string;
      const a = S.releaseInfo(manifest)[def].annual!;
      const k = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      for (const l of ["en", "ar"] as const) {
        const rows = W.radiationFileRows(l).flat().join(" ");
        expect(rows).toContain(k(a.ghi));
        expect(rows).toContain(k(a.dhi));
        expect(rows).toContain(def);
      }
      const d = W.weatherDirectLimit("en");
      if (W.RELEASE_BASE[def]) {
        // A corrected release must not say that ERA5's beam is kept (the 2026.2d contradiction).
        expect(d).not.toMatch(/keeps ERA5's value/);
        expect(d).toContain(k(a.dni));
        expect(d).not.toMatch(/\{\w+\}/);
        expect(W.weatherDirectLimit("ar")).not.toMatch(/\{\w+\}/);
      }
      expect(W.weatherComparisonNote("en")).toContain(def);
      // 2026.2d: direct −18 %, diffuse +44 % from ERA5's own split; about −15 % / +47 % against TMYx.
      if (def === "2026.2d") {
        expect(d).toContain("(−18 %)");
        expect(d).toContain("(+44 %)");
        expect(W.weatherComparisonNote("en")).toMatch(/direct radiation is about −15 % and its diffuse about \+47 %/);
      }
      expect(W.weatherDirectLimit("en", "2026.2")).toMatch(/keeps ERA5's value/);
    });

    it("releaseInfo reads the processing line and the Baghdad report of each release", () => {
      const root = fakeRepo(["data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw"], {});
      writeFileSync(join(root, "data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b_report.json"),
        JSON.stringify({ period: "2011-07 to 2026-06", typical_months: { 1: 2015 }, annual: { ghi_kWh_m2: 2035.6, dni_kWh_m2: 2539.5, dhi_kWh_m2: 498.8 } }));
      const info = S.releaseInfo({ default: "2026.2b", releases: [{ release: "2026.2b", processing: "elevation-adjusted", files: [] }, { release: "2027.1", files: [] }] }, root);
      expect(info["2026.2b"]).toEqual({ processing: "elevation-adjusted", period: "2011-07 to 2026-06", typicalMonths: { 1: 2015 }, annual: { ghi: 2035.6, dni: 2539.5, dhi: 498.8 } });
      expect(info["2027.1"]).toEqual({ processing: null, period: null, typicalMonths: null, annual: null });
    });
  });
});
