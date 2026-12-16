/**
 * The booklet's building study (src/architect/booklet/building.ts) on small models, with the app's
 * real engines on in-process workers: façade groups (also for flipped faces and a turned north),
 * and the physics the explanations rely on, cross-checked against the booklet's own unobstructed
 * façade radiation (compute.ts) for a lone box.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { bearing, groupOf, outwardSigns, runBuildingStudy, type BuildingStudy, type StudyMap } from "../src/architect/booklet/building";
import { computeBooklet } from "../src/architect/booklet/compute";
import { parseEpw } from "../src/climate/epw";
import { fakePool } from "./urban/fakes";

const root = join(__dirname, "..");
const TEXT = readFileSync(join(root, "data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw"), "utf8");
const EPW = parseEpw(TEXT);
const SITE = { lat: EPW.location.lat, lon: EPW.location.lon, tz: EPW.location.tz };

function boxModel(flip = false, w = 10, d = 10, h = 10): THREE.Group {
  const g = new THREE.BoxGeometry(w, d, h).translate(0, 0, h / 2).toNonIndexed();
  if (flip) {
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i += 3) { // swap 2nd and 3rd vertex of every triangle
      const a = [p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)];
      p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
      p.setXYZ(i + 2, a[0], a[1], a[2]);
    }
    g.deleteAttribute("normal");
  }
  const root = new THREE.Group();
  root.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial()));
  return root;
}

const run = (model: THREE.Object3D, north = 0) => runBuildingStudy({ model, site: SITE, north, weather: EPW, sceneRadius: 40, pool: fakePool(2) });
const mean = (m: StudyMap, k: keyof StudyMap["groups"]) => m.groups[k]!.mean;

describe("façade groups", () => {
  it("bearing: model +Y is north at north 0; at north 90° (north = model −X) +Y faces east", () => {
    expect(bearing(0, 1, 0)).toBeCloseTo(0, 6);
    expect(bearing(1, 0, 0)).toBeCloseTo(90, 6);
    expect(bearing(0, 1, 90)).toBeCloseTo(90, 6);
    expect(bearing(-1, 0, 90)).toBeCloseTo(0, 6);
    expect(groupOf(0, 0, 1, 0)).toBe("roof");
    expect(groupOf(0, 0, -1, 0)).toBe("down");
    expect(groupOf(Math.sin(Math.PI / 4), Math.cos(Math.PI / 4), 0, 0)).toBe("NE");
    // 60° tilt boundary: |n_z| = 0.5 is still a wall.
    expect(groupOf(Math.sqrt(0.75), 0, 0.5, 0)).toBe("E");
    expect(groupOf(Math.sqrt(0.74), 0, 0.51, 0)).toBe("roof");
  });

  it("outwardSigns: the face that sees more patches wins; a tie keeps the normal", () => {
    const grids = [{ kind: "surface", count: 2, normals: Float32Array.of(1, 0, 0, 1, 0, 0) }] as never;
    const dirs = { count: 2, vectors: Float32Array.of(1, 0, 0, -1, 0, 0) };
    // cell 0 sees +x only; cell 1 sees -x only.
    const bits = [Uint32Array.of(0b01, 0b10)];
    expect([...outwardSigns({ grids, bits, dirs } as never)[0]]).toEqual([1, -1]);
    expect([...outwardSigns({ grids, bits: [Uint32Array.of(0b11, 0)], dirs } as never)[0]]).toEqual([1, 1]);
  });
});

describe("lone 10 m box in Baghdad", () => {
  let box: BuildingStudy, flipped: BuildingStudy, turned: BuildingStudy;
  const booklet = computeBooklet(TEXT).data;

  it("runs", async () => {
    [box, flipped, turned] = await Promise.all([run(boxModel()), run(boxModel(true)), run(boxModel(), 90)]);
    expect(box.cells).toBeGreaterThan(100);
  }, 120_000);

  it("areas: four 100 m² walls, a 100 m² roof and the 100 m² underside, nothing diagonal", () => {
    for (const k of ["N", "E", "S", "W", "roof", "down"] as const) expect(box.area[k]).toBeCloseTo(100, 0);
    for (const k of ["NE", "SE", "SW", "NW"] as const) expect(box.area[k] ?? 0).toBe(0);
    expect(box.area.ground ?? 0).toBeGreaterThan(0);
  });

  it("flipped faces give the same groups and values (outer side from the trace)", () => {
    for (const k of ["N", "E", "S", "W", "roof"] as const) {
      expect(flipped.area[k]).toBeCloseTo(100, 0);
      expect(mean(flipped.radSummer, k)).toBeCloseTo(mean(box.radSummer, k), 1);
      expect(mean(flipped.sunDec, k)).toBeCloseTo(mean(box.sunDec, k), 3);
    }
  });

  it("north at 90°: the model's +Y wall is the east wall", () => {
    // The four walls are the box's, turned: the same set of values.
    const plain = ["N", "E", "S", "W"].map((k) => mean(box.radWinter, k as "N")).sort((a, b) => a - b);
    const rot = ["N", "E", "S", "W"].map((k) => mean(turned.radWinter, k as "N")).sort((a, b) => a - b);
    rot.forEach((v, i) => expect(v).toBeCloseTo(plain[i], 0));
    // With north = model −X, the wall facing model −X is north and gets the least winter radiation.
    expect(mean(turned.radWinter, "N")).toBeCloseTo(Math.min(...rot), 0);
  });

  it("radiation agrees with the booklet's unobstructed façades (same sky; within 6 %)", () => {
    const sum = (f: "N" | "E" | "S" | "W" | "H", months: number[]) => months.reduce((a, m) => a + booklet.radiation.monthly[f][m - 1], 0);
    const summer = [6, 7, 8], winter = [12, 1, 2];
    for (const k of ["N", "E", "S", "W"] as const) {
      expect(mean(box.radSummer, k) / sum(k, summer)).toBeGreaterThan(0.94);
      expect(mean(box.radSummer, k) / sum(k, summer)).toBeLessThan(1.06);
      expect(mean(box.radWinter, k) / sum(k, winter)).toBeGreaterThan(0.94);
      expect(mean(box.radWinter, k) / sum(k, winter)).toBeLessThan(1.06);
    }
    expect(mean(box.radSummer, "roof") / sum("H", summer)).toBeCloseTo(1, 1);
  });

  it("physics: summer east/west > south, winter south highest, roof highest in summer", () => {
    const s = box.radSummer, w = box.radWinter;
    expect(mean(s, "W")).toBeGreaterThan(mean(s, "S"));
    expect(mean(s, "E")).toBeGreaterThan(mean(s, "S"));
    expect(mean(w, "S")).toBeGreaterThan(Math.max(mean(w, "E"), mean(w, "W"), mean(w, "N")));
    expect(mean(s, "roof")).toBeGreaterThan(Math.max(mean(s, "E"), mean(s, "W"), mean(s, "S"), mean(s, "N")));
  });

  it("sun hours: no sun on the north wall on 21 Dec, some on 21 Jun; the roof gets the whole day", () => {
    expect(box.sunDec.groups.N!.max).toBe(0);
    expect(mean(box.sunJun, "N")).toBeGreaterThan(1);
    const dec = booklet.sun.keyDays.find((k) => k.month === 12)!;
    expect(mean(box.sunDec, "roof")).toBeCloseTo((dec.sunset - dec.sunrise), 0);
  });

  it("sky view: roof ≈ 1, walls ≈ 0.5, ground at 1.1 m below 1 next to the box", () => {
    expect(mean(box.svf, "roof")).toBeGreaterThan(0.98);
    for (const k of ["N", "E", "S", "W"] as const) expect(Math.abs(mean(box.svf, k) - 0.5)).toBeLessThan(0.03);
    expect(box.svf.groups.ground!.min).toBeLessThan(0.8);
    expect(box.svf.groups.ground!.max).toBeLessThanOrEqual(1.0001);
  });
});
