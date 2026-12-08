/**
 * Performance runs on synthetic large models. Skipped unless NOOR_PERF=1:
 *   NOOR_PERF=1 npx vitest run test/perf --testTimeout=0
 * Optional NOOR_PERF_OUT=<file> writes the numbers as JSON. Stages and
 * memory (heap + ArrayBuffers, and RSS, sampled after each stage: a lower
 * bound for the peak) are reported per run. Numbers are for Node on this
 * machine; the WebView (V8 too) is similar per thread.
 */
import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { blockCity, hospital, soupToObj, type Soup } from "./generators";
import { parseObjText } from "../../src/import/pipeline";
import { prepareLayers } from "../../src/import/split";
import { buildModel, prepareAssignable } from "../../src/import/importer";
import { baseReport, type ParsedModel } from "../../src/import/types";
import { DEFAULT_SOURCE_MATERIAL } from "../../src/import/parts";
import { buildContext, collectWorldGeometries } from "../../src/analysis/context";
import { groundGrid } from "../../src/analysis/grid";
import { sunVectors } from "../../src/analysis/sunvectors";
import { computeSunHours, packOccluder } from "../../src/analysis/sunhours";

const ON = process.env.NOOR_PERF === "1";
const OUT = process.env.NOOR_PERF_OUT;
const SITE = { lat: 33.3152, lon: 44.3661, tz: 3 };

const mb = (n: number) => Math.round(n / 2 ** 20);
function mem() {
  const m = process.memoryUsage();
  return { heapMB: mb(m.heapUsed), arrayBuffersMB: mb(m.arrayBuffers), totalMB: mb(m.heapUsed + m.arrayBuffers), rssMB: mb(m.rss) };
}
class Log {
  rows: Record<string, unknown>[] = [];
  peak = 0;
  constructor(readonly run: string) {}
  stage<T>(name: string, f: () => T, extra: Record<string, unknown> = {}): T {
    const t0 = performance.now();
    const r = f();
    const s = (performance.now() - t0) / 1000;
    const m = mem();
    this.peak = Math.max(this.peak, m.totalMB);
    this.rows.push({ run: this.run, stage: name, seconds: +s.toFixed(2), ...m, ...extra });
    return r;
  }
  flush() {
    const text = this.rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
    if (OUT) appendFileSync(OUT, text);
    process.stdout.write(text);
  }
}

/** A parsed model of one layer holding the soup (as an STL or one-group OBJ would arrive). */
function oneLayer(s: Soup, name: string): ParsedModel {
  const report = baseReport(`${name}.obj`, "obj", "z");
  report.layers = [name];
  report.layerRoles = { [name]: "analysis" };
  report.layerTriangles = { [name]: s.triangles };
  report.triangles = s.triangles;
  return {
    report,
    layers: [{
      name, position: s.position.slice(), normal: new Float32Array(s.position.length), index: s.index.slice(),
      groups: [{ start: 0, count: s.index.length, materialIndex: 0 }], materials: [DEFAULT_SOURCE_MATERIAL],
      objects: [{ id: "o0", name: "", start: 0, count: s.index.length }], edges: null,
    }],
  };
}

describe.skipIf(!ON)("performance (synthetic)", () => {
  it("500k-triangle block city: OBJ import + split + BVH, then sun hours on 100k cells", () => {
    const log = new Log("city500k");
    const soup = log.stage("generate", () => blockCity(500_000));
    const text = log.stage("write OBJ text", () => soupToObj(soup), { MBtext: mb(text_len(soup)) });
    const parsed = log.stage("parse + merge + edges (worker)", () => parseObjText(text, "city.obj"));
    const prep = log.stage("split + BVH (worker)", () => prepareLayers(parsed));
    const model = log.stage("build scene (main)", () => buildModel(parsed));
    const assign = log.stage("prepareAssignable (main)", () => prepareAssignable(model.root));
    const pieces = (model.root.userData.raw.children[0].userData.objects as unknown[]).length;
    expect(pieces).toBe(Math.ceil(500_000 / 12));
    void prep; void assign;
    // Sun hours: blockers BVH, a ground grid of ~100k cells, 21 Dec at 15-minute steps.
    const geos = log.stage("collect world geometries", () => collectWorldGeometries(model.root));
    const bvh = log.stage("blockers BVH (buildContext)", () => buildContext(geos));
    const box = new THREE.Box3();
    geos.forEach((g) => { g.computeBoundingBox(); box.union(g.boundingBox!); });
    const area = (box.max.x - box.min.x) * (box.max.y - box.min.y);
    const cell = Math.sqrt(area / 100_000);
    const grid = log.stage("ground grid", () => groundGrid(box, cell, { z: box.min.z }));
    const occ = packOccluder(bvh);
    for (const [label, period] of [
      ["21 Dec, 15 min", { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21, timestep: 4 }],
      ["21 Jun, 15 min", { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21, timestep: 4 }],
    ] as const) {
      const sun = sunVectors(SITE, period);
      log.stage(`sun hours ${label}, 1 thread`, () => computeSunHours(grid.centroids, grid.normals, sun, occ, { twoSided: false }),
        { cells: grid.count, sunVectors: sun.count, rays: grid.count * sun.count });
    }
    // Whole year hourly on 10k cells, scaled to 100k.
    const year = sunVectors(SITE, { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, timestep: 1 });
    const n = 10_000;
    log.stage("sun hours whole year hourly, 10k cells, 1 thread", () => computeSunHours(grid.centroids.subarray(0, 3 * n), grid.normals.subarray(0, 3 * n), year, occ, { twoSided: false }),
      { cells: n, sunVectors: year.count, rays: n * year.count });
    log.flush();
  });

  it("5M-triangle hospital (stacked floors + interior clutter) on one layer: split + BVH + blockers within ~3 GB", () => {
    const log = new Log("hospital5M");
    const soup = log.stage("generate", () => hospital(5_000_000));
    const parsed = log.stage("as parsed layer", () => oneLayer(soup, "Hospital"));
    log.stage("split + BVH (worker)", () => prepareLayers(parsed));
    const model = log.stage("build scene (main)", () => buildModel(parsed));
    log.stage("prepareAssignable (main)", () => prepareAssignable(model.root));
    const pieces = (model.root.userData.raw.children[0].userData.objects as unknown[]).length;
    const geos = log.stage("collect world geometries", () => collectWorldGeometries(model.root));
    log.stage("blockers BVH (buildContext)", () => buildContext(geos), { pieces });
    log.rows.push({ run: "hospital5M", stage: "peak (sampled)", totalMB: log.peak });
    log.flush();
    expect(log.peak).toBeLessThan(3 * 1024);
  });
});

function text_len(s: Soup) {
  return s.triangles * 30 + s.position.length * 8;
}
