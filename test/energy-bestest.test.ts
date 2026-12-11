// BESTEST (ANSI/ASHRAE Standard 140-2023, Section 7) cases through Noor's pipeline:
// geometry checks always; with NOOR_BESTEST_OUT=<dir> the EnergyPlus inputs are written for
// tools/engines/bestest/run.sh (EnergyPlus 25.2) and compare.py.
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkModel, writeIdf } from "../src/energy/idf";
import { polygonArea, roomVolume } from "../src/energy/model";
import { ACH, buildCase, CASES, FAN_M3S, SITE, thermal } from "../tools/engines/bestest/cases";
import type { ThermalData } from "../src/energy/idf";

describe("BESTEST cases (Standard 140 Section 7)", () => {
  for (const c of CASES) {
    it(`case ${c.id}: ${c.title}`, () => {
      const { model, issues } = buildCase(c);
      expect(issues).toEqual([]);
      expect(checkModel(model)).toEqual([]);
      const room = model.rooms[0];
      expect(roomVolume(room)).toBeCloseTo(129.6, 4);
      const glassOf = (r: typeof room) => r.faces.flatMap((f) => f.apertures).reduce((s, a) => s + polygonArea(a.polygon), 0);
      const faces = (r: typeof room, t: string) => r.faces.filter((f) => f.type === t).reduce((s, f) => s + polygonArea(f.polygon), 0);
      expect(faces(room, "floor")).toBeCloseTo(48, 4);
      expect(faces(room, "roof")).toBeCloseTo(48, 4);
      expect(faces(room, "wall")).toBeCloseTo(75.6, 4);
      if (c.sunspace) {
        // Back zone without windows; the sunspace (8 x 2 x 2.7 m) has the glass and shares the 21.6 m² common wall.
        expect(model.rooms).toHaveLength(2);
        const sun = model.rooms[1];
        expect(glassOf(room)).toBe(0);
        expect(roomVolume(sun)).toBeCloseTo(43.2, 4);
        expect(glassOf(sun)).toBeCloseTo(12, 4);
        expect(faces(sun, "wall")).toBeCloseTo(54, 4);
        expect(sun.conditioned).toBe(false);
        const common = room.faces.filter((f) => f.boundary.kind === "surface");
        expect(common.reduce((s, f) => s + polygonArea(f.polygon), 0)).toBeCloseTo(21.6, 4);
      } else {
        expect(model.rooms).toHaveLength(1);
        expect(glassOf(room)).toBeCloseTo(12, 4);
      }
      const shadeArea = model.shades.reduce((s, x) => s + polygonArea(x.polygon), 0);
      expect(shadeArea).toBeCloseTo(c.shading === "southOverhang" ? 8 : c.shading === "eastWest" ? 2 * (3 + 2 * 2.7) : 0, 4);
      const out = writeIdf({ model, options: { mode: c.heat ? "ideal-loads" : "free-running" }, thermal, site: SITE, terrain: "Country" });
      // The writer carries what the standard needs: massless floor insulation, 60 % radiant gains, open terrain.
      expect(out.idf).toMatch(/Material:NoMass,\s*floor insulation 100[37]mm,\s*Rough,\s*25\.\d+,/);
      expect(out.idf).toMatch(/ElectricEquipment,(?:[^;]*,){8}\s*0\.6,/);
      expect(out.idf).toMatch(/Building,\s*[^,]+,\s*0,\s*Country,/);
      // 0.5 ACH and the 1700 m³/h fan: EnergyPlus corrects air density for altitude itself (Standard 140 5.2.1.6.1).
      expect(ACH).toBe(0.5);
      expect(FAN_M3S * 3600).toBeCloseTo(1700, 6);
      const infl = [...out.idf.matchAll(/ZoneInfiltration:DesignFlowRate,\s*[^,]+,\s*([^,]+),\s*[^,]+,\s*Flow\/ExteriorArea,\s*,\s*,\s*([\d.e-]+),/g)];
      expect(infl.length).toBe(model.rooms.length);
      const exterior = 2 * (8 + 6) * 2.7 + 2 * 48;
      if (!c.sunspace) expect(Number(infl[0][2]) * exterior * 3600).toBeCloseTo(129.6 * 0.5, 3);
      if (c.nightVent) {
        const fan = out.idf.match(/ZoneVentilation:DesignFlowRate,\s*[^,]*_fan,\s*[^,]+,\s*[^,]+,\s*Flow\/Area,\s*,\s*([\d.e-]+),/);
        expect(Number(fan![1]) * 48 * 3600).toBeCloseTo(1700, 2);
      }
      // The standard's glass goes in as layers, not the simple glazing model.
      expect(out.idf).not.toContain("SimpleGlazingSystem");
      expect(out.idf).toMatch(/WindowMaterial:Glazing,\s*glz_glass-6\d0_pane1,\s*SpectralAverage,/);
      if (c.glazing === "glass-660") {
        // Low-e coating (εIR 0.047) on the back of the outer pane (face 2), argon gap, clear inner pane.
        expect(out.idf).toMatch(/WindowMaterial:Glazing,\s*glz_glass-660_pane1,\s*SpectralAverage,\s*,\s*0\.00318,\s*0\.452,\s*0\.359,\s*0\.397,(?:\s*[\d.]+,){4}\s*0\.84,\s*0\.047,/);
        expect(out.idf).toMatch(/WindowMaterial:Gas,\s*glz_glass-660_gap1,\s*Argon,\s*0\.012;/);
      }
      const dir = process.env.NOOR_BESTEST_OUT;
      if (dir) {
        const d = join(dir, c.id);
        mkdirSync(d, { recursive: true });
        // Sensible loads, as the standard reports them (Noor's results carry total heating/cooling).
        const extra = ["Zone Ideal Loads Zone Sensible Heating Energy", "Zone Ideal Loads Zone Sensible Cooling Energy"]
          .map((v) => `Output:Variable,*,${v},Hourly;\n`).join("");
        writeFileSync(join(d, "in.idf"), out.idf + "\n" + (c.heat ? extra : ""));
        for (const f of out.files) writeFileSync(join(d, f.name), f.text);
        // The same case with the simple glazing model (U, SHGC, VT only), for comparison.
        if (["600", "660", "670", "900"].includes(c.id)) {
          const simple: ThermalData = { opaque: thermal.opaque, glazing: (id) => ({ ...thermal.glazing(id), layers: undefined }) };
          const so = writeIdf({ model, options: { mode: "ideal-loads" }, thermal: simple, site: SITE, terrain: "Country" });
          expect(so.idf).toContain("SimpleGlazingSystem");
          const dd = join(dir, `${c.id}-simple`);
          mkdirSync(dd, { recursive: true });
          writeFileSync(join(dd, "in.idf"), so.idf + "\n" + extra);
          for (const f of so.files) writeFileSync(join(dd, f.name), f.text);
        }
      }
    });
  }
});
