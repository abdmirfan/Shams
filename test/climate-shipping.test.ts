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
    // default for new projects is explicit and listed; it stays 2026.2 until 2026.2b is committed
    expect(manifest.releases.map((r: { release: string }) => r.release)).toContain(manifest.default);
    expect(manifest.default).toBe("2026.2");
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
});
