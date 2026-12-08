import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { epwForPeriod, gendaymtxArgs, parseGendaymtx, skyFromGendaymtx } from "../src/analysis/radiance";
import { cumulativeSky, type SkyPeriod } from "../src/analysis/sky";
import { parseEpw } from "../src/climate/epw";

const EPW_TEXT = readFileSync(new URL("../data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", import.meta.url), "utf8");
const EPW = parseEpw(EPW_TEXT);
const YEAR = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 };
const fixture = (n: string) => readFileSync(new URL(`./fixtures/radiance/${n}`, import.meta.url), "utf8");
const sum = (a: ArrayLike<number>) => Array.from(a).reduce((s, v) => s + v, 0);

describe("gendaymtx output (desktop Radiance wrapper)", () => {
  it("parses gendaymtx -A output into the same sky as cumulativeSky", () => {
    const d = parseGendaymtx(fixture("gendaymtx_baghdad_2026.2_m1_direct.txt"));
    const s = parseGendaymtx(fixture("gendaymtx_baghdad_2026.2_m1_diffuse.txt"));
    expect(d.rows).toBe(146);
    expect(d.averaged).toBe(8760);
    const g = skyFromGendaymtx(d, s, 1, YEAR, 0.2);
    const o = cumulativeSky(EPW, YEAR, { density: 1 });
    expect(Math.abs(sum(g.direct) / sum(o.direct) - 1)).toBeLessThan(0.002);
    expect(Math.abs(sum(g.diffuse) / sum(o.diffuse) - 1)).toBeLessThan(0.002);
    // gendaymtx's ASCII output has 3 significant figures ("14.7" for 14.749), so single
    // values are good to about 0.35 %; sums over many patches average that out.
    expect(Math.abs(g.groundRadiance / o.groundRadiance - 1)).toBeLessThan(0.005);
    // Same numbers as the per-patch CSV fixture (made from the full-precision binary runs).
    const csv = fixture("gendaymtx_baghdad_2026.2_m1.csv").split(/\r?\n/).filter((l) => /^\d/.test(l)).map((l) => l.split(",").map(Number));
    for (let i = 0; i < 145; i++) {
      for (const [mine, ref] of [[g.direct[i], csv[i + 1][5]], [g.diffuse[i], csv[i + 1][6]]]) {
        expect(Math.abs(mine - ref)).toBeLessThanOrEqual(0.006 * ref + 1e-9);
      }
    }
  });

  it("rejects output it cannot use", () => {
    expect(() => parseGendaymtx("hello")).toThrow();
    expect(() => parseGendaymtx("#?RADIANCE\nNROWS=2\nNCOLS=8760\nFORMAT=ascii\n\n1 1 1\n")).toThrow(/cumulative/);
    expect(() => parseGendaymtx("#?RADIANCE\nNROWS=3\nNCOLS=1\nFORMAT=ascii\n\n1 1 1\n2 2 2\n")).toThrow(/rows/);
  });

  it("cuts the EPW to the period and names it in DATA PERIODS", () => {
    const p: SkyPeriod = { startMonth: 11, startDay: 15, endMonth: 2, endDay: 10, startHour: 9, endHour: 15 };
    const lines = epwForPeriod(EPW_TEXT, p).trim().split("\n");
    expect(lines.length).toBe(8 + 88 * 7);
    expect(lines[7]).toMatch(/,\s*11\/15,2\/10$/);
    expect(lines[8].split(",").slice(1, 4).map(Number)).toEqual([11, 15, 10]); // EPW hour 10 = record 9:00-10:00
    expect(gendaymtxArgs("diffuse", 2, 0.3, "w.epw")).toEqual(["-m", "2", "-O1", "-A", "-s", "-g", "0.3", "0.3", "0.3", "w.epw"]);
  });

  // Runs only where a gendaymtx is built (tools/radiance/build-gendaymtx-linux.sh):
  // NOOR_GENDAYMTX=/path/to/gendaymtx npx vitest run test/radiance-cli.test.ts
  const bin = process.env.NOOR_GENDAYMTX;
  it.skipIf(!bin)("live gendaymtx on cut periods matches cumulativeSky (month, wrapping period with hours)", () => {
    const dir = mkdtempSync(join(tmpdir(), "noor-gdm-"));
    for (const period of [{ startMonth: 12, startDay: 1, endMonth: 12, endDay: 31 }, { startMonth: 11, startDay: 15, endMonth: 2, endDay: 10, startHour: 9, endHour: 15 }]) {
      const file = join(dir, "w.epw");
      writeFileSync(file, epwForPeriod(EPW_TEXT, period));
      const run = (part: "direct" | "diffuse") => parseGendaymtx(execFileSync(bin!, gendaymtxArgs(part, 2, 0.2, file), { encoding: "utf8", maxBuffer: 1e8 }));
      const g = skyFromGendaymtx(run("direct"), run("diffuse"), 2, period, 0.2);
      const o = cumulativeSky(EPW, period, { density: 2 });
      expect(g.hours).toBe(o.hours);
      expect(Math.abs(sum(g.direct) / sum(o.direct) - 1)).toBeLessThan(0.002);
      expect(Math.abs(sum(g.diffuse) / sum(o.diffuse) - 1)).toBeLessThan(0.002);
      expect(Math.abs(g.groundRadiance / o.groundRadiance - 1)).toBeLessThan(0.005);
    }
  });
});
