/**
 * Shams engine on the Ladybug validation box (10x10x10 m box on a 40x40 m ground,
 * Baghdad, 21 Dec and 21 Jun, timestep 4), per surface, for comparison with
 * lb_box_direct_sun_hours_summary.csv. Same calls as the app's Sun Hours tool
 * (src/ui/sunhours.ts): surfaceGrid + buildContext + computeSunHours, twoSided on.
 *
 * Run (vitest only collects test/): copy to test/ and run
 *   npx vitest run test/shams_box_compare.test.ts
 * then delete the copy. Writes research/validation/shams_box_summary.csv.
 */
import { it } from "vitest";
import * as THREE from "three";
import * as fs from "node:fs";
import * as path from "node:path";
import { sunVectors } from "../src/analysis/sunvectors";
import { surfaceGrid } from "../src/analysis/grid";
import { buildContext } from "../src/analysis/context";
import { computeSunHours } from "../src/analysis/sunhours";

const SITE = { lat: 33.3152, lon: 44.3661, tz: 3 };
const OUT = path.resolve(__dirname, "../research/validation/shams_box_summary.csv");

function quad(pts: number[][]): THREE.BufferGeometry {
  const [a, b, c, d] = pts;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
  return g;
}

// Same faces and winding as lb_box_validation.obj (x = east, y = north, z = up).
const FACES: Record<string, number[][]> = {
  ground: [[-20, -20, 0], [20, -20, 0], [20, 20, 0], [-20, 20, 0]],
  roof: [[-5, -5, 10], [5, -5, 10], [5, 5, 10], [-5, 5, 10]],
  bottom: [[-5, -5, 0], [-5, 5, 0], [5, 5, 0], [5, -5, 0]],
  south_wall: [[-5, -5, 0], [5, -5, 0], [5, -5, 10], [-5, -5, 10]],
  north_wall: [[5, 5, 0], [-5, 5, 0], [-5, 5, 10], [5, 5, 10]],
  east_wall: [[5, -5, 0], [5, 5, 0], [5, 5, 10], [5, -5, 10]],
  west_wall: [[-5, 5, 0], [-5, -5, 0], [-5, -5, 10], [-5, 5, 10]],
};

it("Shams sun hours on the Ladybug validation box", () => {
  const names = Object.keys(FACES);
  const geoms = names.map((n) => quad(FACES[n]));
  const bvh = buildContext(geoms);
  const grid = surfaceGrid(geoms, 1);
  const rows = [["case", "surface", "cells", "area_weighted_mean_h", "min_h", "max_h", "sun_up_vectors", "timestep", "offset_m"]];
  const periods = {
    dec21_ts4: { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21, timestep: 4 },
    jun21_ts4: { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21, timestep: 4 },
  } as const;
  for (const [cname, p] of Object.entries(periods)) {
    const sv = sunVectors(SITE, p);
    for (const offset of [0.01, 0.1]) {
      const t0 = performance.now();
      const h = computeSunHours(grid.centroids, grid.normals, sv, bvh, { twoSided: true, offset });
      const ms = performance.now() - t0;
      const acc: Record<string, { a: number; s: number; min: number; max: number; n: number }> = {};
      let ta = 0, ts = 0;
      for (let i = 0; i < grid.count; i++) {
        let name = names[grid.source[i]];
        const a = grid.areas[i];
        ta += a; ts += a * h[i];
        const x = grid.centroids[3 * i], y = grid.centroids[3 * i + 1];
        const keys = [name];
        if (name === "ground" && !(x > -5 && x < 5 && y > -5 && y < 5)) keys.push("ground_excl_under_box");
        for (const k of keys) {
          const r = (acc[k] ??= { a: 0, s: 0, min: Infinity, max: -Infinity, n: 0 });
          r.a += a; r.s += a * h[i]; r.n++;
          r.min = Math.min(r.min, h[i]); r.max = Math.max(r.max, h[i]);
        }
      }
      console.log(`[shams box] ${cname} offset ${offset}: ${sv.count} vectors, ${grid.count} cells, all-surface mean ${(ts / ta).toFixed(3)} h, ${ms.toFixed(0)} ms`);
      rows.push([cname, "all_surfaces", String(grid.count), (ts / ta).toFixed(3), "", "", String(sv.count), String(p.timestep), String(offset)]);
      for (const k of ["ground", "ground_excl_under_box", "south_wall", "north_wall", "roof", "east_wall", "west_wall", "bottom"]) {
        const r = acc[k];
        console.log(`   ${k.padEnd(22)} n=${String(r.n).padStart(5)} mean=${(r.s / r.a).toFixed(3)} min=${r.min} max=${r.max}`);
        rows.push([cname, k, String(r.n), (r.s / r.a).toFixed(3), String(r.min), String(r.max), String(sv.count), String(p.timestep), String(offset)]);
      }
    }
  }
  fs.writeFileSync(OUT, rows.map((r) => r.join(",")).join("\n") + "\n");
});
