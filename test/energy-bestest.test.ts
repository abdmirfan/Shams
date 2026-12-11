// BESTEST (ANSI/ASHRAE Standard 140-2023, Section 7) cases through Noor's pipeline:
// geometry checks always; with NOOR_BESTEST_OUT=<dir> the EnergyPlus inputs are written for
// tools/engines/bestest/run.sh (EnergyPlus 25.2) and compare.py.
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkModel, writeIdf } from "../src/energy/idf";
import { polygonArea, roomVolume } from "../src/energy/model";
import { buildCase, CASES, SITE, thermal } from "../tools/engines/bestest/cases";

describe("BESTEST cases (Standard 140 Section 7)", () => {
  for (const c of CASES) {
    it(`case ${c.id}: ${c.title}`, () => {
      const { model, issues } = buildCase(c);
      expect(issues).toEqual([]);
      expect(checkModel(model)).toEqual([]);
      const room = model.rooms[0];
      expect(roomVolume(room)).toBeCloseTo(129.6, 4);
      const glass = room.faces.flatMap((f) => f.apertures).reduce((s, a) => s + polygonArea(a.polygon), 0);
      expect(glass).toBeCloseTo(12, 4);
      const faces = (t: string) => room.faces.filter((f) => f.type === t).reduce((s, f) => s + polygonArea(f.polygon), 0);
      expect(faces("floor")).toBeCloseTo(48, 4);
      expect(faces("roof")).toBeCloseTo(48, 4);
      expect(faces("wall")).toBeCloseTo(75.6, 4);
      const shadeArea = model.shades.reduce((s, x) => s + polygonArea(x.polygon), 0);
      expect(shadeArea).toBeCloseTo(c.shading === "southOverhang" ? 8 : c.shading === "eastWest" ? 2 * (3 + 2 * 2.7) : 0, 4);
      const out = writeIdf({ model, options: { mode: c.heat ? "ideal-loads" : "free-running" }, thermal, site: SITE, terrain: "Country" });
      // The writer carries what the standard needs: massless floor insulation, 60 % radiant gains, open terrain.
      expect(out.idf).toMatch(/Material:NoMass,\s*floor insulation 100[37]mm,\s*Rough,\s*25\.\d+,/);
      expect(out.idf).toMatch(/ElectricEquipment,(?:[^;]*,){8}\s*0\.6,/);
      expect(out.idf).toMatch(/Building,\s*[^,]+,\s*0,\s*Country,/);
      const dir = process.env.NOOR_BESTEST_OUT;
      if (dir) {
        const d = join(dir, c.id);
        mkdirSync(d, { recursive: true });
        // Sensible loads, as the standard reports them (Noor's results carry total heating/cooling).
        const extra = ["Zone Ideal Loads Zone Sensible Heating Energy", "Zone Ideal Loads Zone Sensible Cooling Energy"]
          .map((v) => `Output:Variable,*,${v},Hourly;\n`).join("");
        writeFileSync(join(d, "in.idf"), out.idf + "\n" + (c.heat ? extra : ""));
        for (const f of out.files) writeFileSync(join(d, f.name), f.text);
      }
    });
  }
});
