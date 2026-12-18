/**
 * The booklet's building study (src/architect/booklet/building.ts) on small models, with the app's
 * real engines on in-process workers: façade groups (also for flipped faces and a turned north),
 * and the physics the explanations rely on, cross-checked against the booklet's own unobstructed
 * façade radiation (compute.ts) for a lone box.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { bearing, groupOf, outwardSigns, runBuildingStudy, type BuildingStudy, type StudyMap } from "../src/architect/booklet/building";
import { computeBooklet } from "../src/architect/booklet/compute";
import { parseEpw } from "../src/climate/epw";
import { langFor } from "../src/architect/booklet/format";
import { content, paginateGuidelines, planPages, buildingGuideNote, type PageEnv } from "../src/architect/booklet/pages";
import { buildingCover, planFrame, radPage, skyPage, solarPage, sunPage, towardsSource, windPage } from "../src/architect/booklet/building-pages";
import { energyPage } from "../src/architect/booklet/energy-page";
import { bs, buildingHeight, facingOf, pvText, texts, windDirName, windFacing, windSpeeds, windText } from "../src/architect/booklet/building-text";
import { GROUPS, WALL_DIRS } from "../src/architect/booklet/building";
import { optimumTilt } from "../src/solar/pvtilt";
import { rackCoverage } from "../src/solar/pvrun";
import { creditsFor } from "../src/architect/booklet/build";
import type { ClimateSource } from "../src/climate/builtin";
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
    // One after the other: the in-process fake workers share the PV engine's run tables (real workers do not).
    box = await run(boxModel());
    flipped = await run(boxModel(true));
    turned = await run(boxModel(), 90);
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
    const summer = [5, 6, 7, 8, 9], winter = [12, 1, 2];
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

  it("sun hours and radiation leave the ground out (maps, scales, figures); the sky view keeps it", () => {
    for (const m of [box.sunJun, box.sunMar, box.sunDec, box.radSummer, box.radWinter]) {
      expect(m.surfacesOnly).toBe(true);
      expect(m.groups.ground).toBeUndefined();
      // Figures over the surfaces only: the hottest roof cell is the top of the scale's data.
      const surf = box.grids.flatMap((g, i) => (g.kind === "ground" ? [] : Array.from(m.values[i])));
      expect(m.max).toBeCloseTo(Math.max(...surf), 5);
      expect(m.legend.max).toBeGreaterThanOrEqual(m.max - 1e-6);
    }
    expect(box.svf.surfacesOnly).toBeUndefined();
    expect(box.svf.groups.ground).toBeDefined();
  });

  it("equinox: the roof's sun hours lie between the two solstices (about 12 h)", () => {
    expect(mean(box.sunMar, "roof")).toBeGreaterThan(mean(box.sunDec, "roof"));
    expect(mean(box.sunMar, "roof")).toBeLessThan(mean(box.sunJun, "roof"));
    expect(mean(box.sunMar, "roof")).toBeCloseTo(12, 0);
  });

  it("solar energy: the PV tool's engine on the 100 m² flat roof, racks at the tool's defaults, standard modules", () => {
    const pv = box.pv!;
    expect(pv).toBeTruthy();
    expect(pv.roofArea).toBeCloseTo(100, 0);
    expect(pv.usableArea).toBeCloseTo(100, 0);
    // Rows at the tool's default tilt for the latitude, facing south, spaced for 21 December noon.
    const r = pv.rack!;
    expect(r.tilt).toBeCloseTo(Math.round(optimumTilt(EPW.location.lat) * 10) / 10, 6);
    expect(r.azimuth).toBe(180);
    expect(r.gcr).toBeCloseTo(rackCoverage(r.tilt, EPW.location.lat, 180), 6);
    expect(r.gcr).toBeGreaterThan(0.4); expect(r.gcr).toBeLessThan(0.8);
    expect(pv.panelArea).toBeCloseTo(100 * r.gcr, 0);
    expect(pv.kWp).toBeCloseTo(100 * r.gcr * 0.19, 1); // module area × 19 %
    expect(pv.specific).toBeGreaterThan(1200);
    expect(pv.specific).toBeLessThan(1650);
    expect(pv.monthly.reduce((a, b) => a + b, 0)).toBeCloseTo(pv.annual, -1);
    expect(pv.monthly[5]).toBeGreaterThan(pv.monthly[11]);
    expect(pv.best.azimuth).toBe(180);
    expect(pv.best.specific).toBeGreaterThan(pv.specific);
    // Walls and ground carry no panels: drawn as 0 (grey).
    box.grids.forEach((g, gi) => { if (g.kind === "ground") expect(Math.max(...pv.map.values[gi])).toBe(0); });
  });

  it("wind: walls facing the summer wind, speed at the roof by the power law", () => {
    const f = windFacing(booklet)!;
    const sw = booklet.wind.find((w) => w.season === "summer")!;
    expect(sw.prevailingDeg).toBeGreaterThan(280); // Baghdad's summer wind: north-west (shamal)
    expect(f("NW")).toBe("windward");
    expect(f("SE")).toBe("leeward");
    expect(f("NE")).toBe("side");
    expect(buildingHeight(box)).toBeCloseTo(10, 0);
    const sp = windSpeeds(box, booklet)!;
    expect(sp.rows[0].summer).toBeCloseTo(sw.rose.meanSpeed, 6);
    // Suburbs at 10 m: (270/10)^0.14 (10/370)^0.22 ≈ 0.717 of the open-country 10 m wind.
    expect(sp.rows[1].summer / sp.rows[0].summer).toBeCloseTo(0.717, 2);
    expect(sp.rows[2].summer).toBeLessThan(sp.rows[1].summer);
  });

  it("wind conventions agree at north 90°: wall groups, the plan frame and the arrows (wind from the NW)", () => {
    // facingOf: wind where it comes from, the wall's outward bearing within 45°.
    expect(WALL_DIRS.map((d) => facingOf(315, d))).toEqual(["windward", "side", "leeward", "leeward", "leeward", "side", "windward", "windward"]);
    // A 16-point wind (NNW, 337.5°): two walls within 45° each side, NE and W along it.
    expect(WALL_DIRS.map((d) => facingOf(337.5, d))).toEqual(["windward", "side", "side", "leeward", "leeward", "side", "side", "windward"]);
    expect(windDirName(langFor("en"), 337.5)).toBe("north-north-west");
    expect(windDirName(langFor("en"), 292.5)).toBe("west-north-west");
    expect(windDirName(langFor("ar"), 337.5)).toBe("الشمال الشمالي الغربي");
    expect(windDirName(langFor("en"), 315)).toBe("north-west");
    // The turned box (north = model −X): the wall cells of each group lie, on the plan, in the page
    // direction the arrows use for that bearing (so the arrows of a wind from the NW come in over
    // the walls that face it).
    const st = turned, frame = planFrame(st, 0, 0, 1)!, src = towardsSource(315);
    expect(src[0]).toBeLessThan(0); expect(src[1]).toBeLessThan(0); // up-left on the page: north-west
    const acc = new Map<string, [number, number]>();
    let n = 0;
    st.grids.forEach((g, gi) => {
      if (g.kind === "ground") return;
      for (let c = 0; c < g.count; c++) {
        const k = GROUPS[st.groups[gi][c]];
        if (!(WALL_DIRS as readonly string[]).includes(k)) continue;
        const [px, py] = frame.toPage(g.centroids[3 * c], g.centroids[3 * c + 1]);
        const a = acc.get(k) ?? [0, 0];
        acc.set(k, [a[0] + px, a[1] + py]);
        n++;
      }
    });
    expect([...acc.keys()].sort()).toEqual(["E", "N", "S", "W"]);
    for (const [k, [x, y]] of acc) {
      const [ux, uy] = towardsSource(45 * WALL_DIRS.indexOf(k as "N"));
      expect((x * ux + y * uy) / Math.hypot(x, y), k).toBeGreaterThan(0.999);
    }
    expect(n).toBeGreaterThan(50);
    // The model's west wall (outward −X) is the true north wall at north 90°: drawn at the top.
    expect(turned.area.N).toBeCloseTo(100, 0);
    const [, topY] = frame.toPage(-5, 0);
    expect(topY).toBeLessThan(-0.5);
  });

  it("wind words: prevailing direction, the shamal-quarter share stated as a direction share", () => {
    const en = texts(windText(langFor("en"), box, booklet, "Wind")).join(" ");
    expect(en).toContain("north-west");
    expect(en).toContain("shamal's quarter");
    expect(en).not.toMatch(/\{\w+\}|NaN|undefined/);
    const ar = texts(windText(langFor("ar"), box, booklet, "الرياح")).join(" ");
    expect(ar).not.toMatch(/\{\w+\}|NaN|undefined|[٠-٩]/);
  });

  it("solar words: share of the energy page's electricity when there is one, none otherwise", () => {
    const L = langFor("en"), pv = box.pv!;
    expect(texts(pvText(L, pv, null)).join(" ")).not.toContain("energy page");
    expect(texts(pvText(L, pv, null)).join(" ")).toContain("rows tilted");
    expect(texts(pvText(langFor("ar"), pv, null)).join(" ")).not.toMatch(/\{\w+\}|NaN|undefined|[٠-٩]/);
    const half = texts(pvText(L, pv, pv.annual * 2)).join(" ");
    expect(half).toContain("50");
    expect(texts(pvText(L, pv, pv.annual / 2)).join(" ")).toContain("more than");
  });

  it("sky view: roof ≈ 1, walls ≈ 0.5, ground at 1.1 m below 1 next to the box", () => {
    expect(mean(box.svf, "roof")).toBeGreaterThan(0.98);
    for (const k of ["N", "E", "S", "W"] as const) expect(Math.abs(mean(box.svf, k) - 0.5)).toBeLessThan(0.03);
    expect(box.svf.groups.ground!.min).toBeLessThan(0.8);
    expect(box.svf.groups.ground!.max).toBeLessThanOrEqual(1.0001);
  });

  it("render: the whole booklet with the building pages, EN/AR × A4/A3, fits, no placeholders, numbers isolated", () => {
    const { data: B, epw: E } = computeBooklet(TEXT);
    const src: ClimateSource = { data: E, label: B.label, credit: "" };
    for (const code of ["en", "ar"] as const) for (const [W, H] of [[210, 297], [420, 297]] as const) {
      const label = `${code} ${W}×${H}`;
      const L = langFor(code), BS = bs(L);
      const log: { s: string; y: number; font: string; page: string }[] = [];
      let pageId = "";
      const g = fakeContext((s, y, font) => log.push({ s, y, font, page: pageId }));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      // One pass with pictures (fake canvases: the recording context draws nothing) to cover the plan in the roses.
      const fakeImg = {} as HTMLCanvasElement;
      const images = W === 210 ? { maps: Object.fromEntries(["sunJun", "sunDec", "radSummer", "radWinter", "svf"].map((k) => [k, { sw: fakeImg, ne: fakeImg }])), cover: fakeImg, plan: fakeImg, ghosted: true, north: { sw: 0, ne: 0 } } as never : null;
      const bld = { study: box, images };
      const pages = planPages(paginateGuidelines(g, L, B, W, H, buildingGuideNote(L, B, bld)), {
        building: [buildingCover(), sunPage(), radPage(), skyPage(), windPage(), solarPage(null)],
        energy: energyPage({ ok: false, reason: "noRooms" }),
      });
      const offscreen = (w: number, h: number) => ({ canvas: { width: w, height: h } as unknown as HTMLCanvasElement, g: fakeContext(() => {}) });
      pages.forEach((p, i) => {
        pageId = p.id;
        const env: PageEnv = { g, W, H, L, data: B, src, meta: { project: "P", author: "A", university: "U", date: "2026-12-16", city: code === "ar" ? "بغداد" : "Baghdad", credits: creditsFor(B, null) }, page: i + 1, total: pages.length, pxPerMm: 4, offscreen, cache: new Map(), bld };
        for (const step of p.steps) step(env);
        // The building pages keep their text inside the content box (the footer is the chrome's).
        if (p.id.startsWith("building")) {
          const c = content(env);
          for (const l of log.filter((x) => x.page === p.id)) {
            if (Math.abs(l.y - (H - 12)) < 0.01) continue;
            expect(l.y, `${label} ${p.id}: ${l.s}`).toBeLessThanOrEqual(c.y + c.h + 0.01);
          }
        }
      });
      expect(pages.slice(0, 7).map((p) => p.id), label).toEqual(["buildingCover", "buildingSun", "buildingRadiation", "buildingSky", "buildingWind", "buildingSolar", "energy"]);
      expect(warn, `${label}: ${JSON.stringify(warn.mock.calls)}`).not.toHaveBeenCalled();
      warn.mockRestore();
      const all = log.map((l) => l.s).join("\n");
      for (const t of [BS.coverTitle, BS.sunTitle, BS.radTitle, BS.skyTitle, BS.windTitle, BS.pvTitle, BS.pvIndicative.slice(0, 20)]) expect(all, label).toContain(t);
      // The climate pages carry the "for your building" notes (temperature, wind, radiation).
      expect(log.filter((l) => l.s === BS.forBuilding).length, label).toBeGreaterThanOrEqual(3);
      expect(all, label).not.toMatch(/\{\w+\}|NaN|undefined|Infinity/);
      if (images) expect(all, label).toContain(BS.windRosePlan.split(" ").slice(0, 3).join(" "));
      if (code === "ar") for (const { s } of log) {
        if (!/[\u0600-\u06ff]/.test(s)) continue;
        const outside = s.replace(/[\u2066\u2067\u2068][^\u2069]*(\u2069|$)/g, "");
        expect(outside, s).not.toMatch(/(?<![A-Za-z\d])\d/);
      }
    }
  });
});

/** A canvas context that records text and accepts every call (Node has no canvas). */
function fakeContext(onText: (s: string, y: number, font: string) => void) {
  const state: Record<string, unknown> = { font: "10px sans-serif", direction: "ltr", textAlign: "start" };
  const size = () => Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10);
  return new Proxy({}, {
    get(_t, k: string) {
      if (k === "measureText") return (s: string) => ({ width: s.length * size() * 0.5 });
      if (k === "fillText") return (s: string, _x: number, y: number) => { onText(s, y, String(state.font)); };
      if (k === "getImageData") return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) });
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
      if (k in state) return state[k];
      return () => undefined;
    },
    set(_t, k: string, v) { state[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

describe("plan picture for the wind roses", () => {
  it("planCamera: true north is up on screen, for any north angle; the building fits the inscribed circle", async () => {
    const { planCamera } = await import("../src/architect/booklet/cameras");
    const study = { grids: [{ kind: "surface", count: 2, centroids: Float32Array.of(-5, -3, 0, 5, 3, 8) }] } as never;
    for (const north of [0, 90, 30, -120]) {
      const cam = planCamera(study, north)!;
      const [nx, ny] = [-Math.sin((north * Math.PI) / 180), Math.cos((north * Math.PI) / 180)]; // true north in model axes
      const p = new THREE.Vector3(nx * 4, ny * 4, 4).project(cam);
      expect(p.y, `north ${north}`).toBeGreaterThan(0.6);
      expect(Math.abs(p.x), `north ${north}`).toBeLessThan(1e-6);
      for (const [x, y] of [[-5, -3], [5, 3], [-5, 3], [5, -3]]) {
        const q = new THREE.Vector3(x, y, 0).project(cam);
        expect(Math.hypot(q.x, q.y)).toBeLessThanOrEqual(1);
      }
    }
  });
});

// Audit 2026-12-18 BK-1/BK-2: surfaces that never see the sky (party walls, inner floors of
// multi-storey and IFC models) were averaged into the façade and roof figures (Duplex IFC: roof
// 1,071 m² at 215 kWh/m², the real roof about 1,016 kWh/m²; ex. 02: "shade south first, 2.6× west"
// from the party walls).
describe("hidden surfaces (no sky) are left out", () => {
  it("skyExposure: an open wall 1, a wall seeing one of its two sky patches ½ by weight, a covered one 0; undersides not judged", async () => {
    const { skyExposure, cellGroups } = await import("../src/architect/booklet/building");
    // Sky patches: +x tilted up and −x tilted up (equal solid angle); ground patches mirrored.
    const s = Math.SQRT1_2;
    const dirs = { count: 4, skyCount: 2, vectors: Float32Array.of(s, 0, s, -s, 0, s, s, 0, -s, -s, 0, -s) };
    const grids = [{ kind: "surface", count: 4, normals: Float32Array.of(1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1), areas: Float32Array.of(1, 1, 1, 1) }] as never;
    // cell 0 sees its sky patch; cell 1 nothing; cell 2 (roof) only the +x sky patch; cell 3 (underside) nothing.
    const bits = [Uint32Array.of(0b0001, 0, 0b0001, 0)];
    const e = skyExposure({ grids, bits, dirs } as never, [Int8Array.of(1, 1, 1, 1)], [1, 1])[0];
    expect(e[0]).toBeCloseTo(1, 6);
    expect(e[1]).toBe(0);
    expect(e[2]).toBeCloseTo(0.5, 6);
    expect(e[3]).toBe(1);
    const g = cellGroups(grids, [Int8Array.of(1, 1, 1, 1)], 0, [e])[0];
    expect([...g].map((k) => GROUPS[k])).toEqual(["E", "hidden", "roof", "down"]);
  });

  /** Two 10 m boxes side by side along x (a party wall between them), optionally with an inner floor at 5 m in each. */
  function rowModel(innerFloor: boolean): THREE.Group {
    const root = new THREE.Group();
    for (const x of [-5, 5]) {
      root.add(new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10).translate(x, 0, 5), new THREE.MeshBasicMaterial()));
      if (innerFloor) root.add(new THREE.Mesh(new THREE.PlaneGeometry(9.6, 9.6).translate(x, 0, 5), new THREE.MeshBasicMaterial()));
    }
    return root;
  }
  let lone: BuildingStudy, row: BuildingStudy;
  it("runs", async () => {
    lone = await run(boxModel());
    row = await run(rowModel(true));
  }, 120_000);

  it("party wall and inner floors are hidden: walls and roof are the exposed ones only", () => {
    // Exposed: E and W 100 m² (the outer ends), N and S 200 m², roof 200 m²; hidden: both faces of the
    // party wall (200 m²) and the up faces of the two inner floors (≈ 184 m²).
    expect(row.area.E).toBeCloseTo(100, 0);
    expect(row.area.W).toBeCloseTo(100, 0);
    expect(row.area.N).toBeCloseTo(200, 0);
    expect(row.area.S).toBeCloseTo(200, 0);
    expect(row.area.roof).toBeCloseTo(200, 0);
    expect(row.area.hidden!).toBeGreaterThan(200 + 0.9 * 2 * 9.6 * 9.6);
    expect(row.area.hidden!).toBeLessThan(200 + 1.01 * 2 * 9.6 * 9.6);
  });

  it("the means are those of open walls and roof: east and west match the lone box, the roof too", () => {
    expect(mean(row.radSummer, "roof") / mean(lone.radSummer, "roof")).toBeCloseTo(1, 1);
    expect(mean(row.radSummer, "E") / mean(lone.radSummer, "E")).toBeCloseTo(1, 1);
    expect(mean(row.radSummer, "W") / mean(lone.radSummer, "W")).toBeCloseTo(1, 1);
    expect(mean(row.sunJun, "roof")).toBeCloseTo(mean(lone.sunJun, "roof"), 0);
    // The solar roof is the exposed roof, not the inner floors.
    expect(row.pv!.roofArea).toBeCloseTo(200, 0);
  });

  it("advice names no party wall: words state the hidden area; tables list it as its own row without values", async () => {
    const { tableGroups, hiddenArea, sunText, windText } = await import("../src/architect/booklet/building-text");
    const data = computeBooklet(TEXT).data;
    const h = hiddenArea(row);
    expect(h.walls).toBeCloseTo(200, 0);
    expect(tableGroups(row, true).at(-1)).toBe("hidden");
    expect(tableGroups(lone, true)).not.toContain("hidden");
    for (const L of [langFor("en"), langFor("ar")]) {
      expect(texts(sunText(L, row)).join(" ")).toContain(bs(L).groups.hidden);
      expect(texts(windText(L, row, data, "x")).some((t) => t.includes("200"))).toBe(true);
      expect(texts(windText(L, lone, data, "x")).join(" ")).not.toContain(bs(L).windP.party.slice(10, 30));
    }
  });
});

// Audit 2026-12-18 BK-3: Arabic units ("كيلوواط ساعة/كيلوواط ذروة") ran past their tile into the next one.
describe("tiles: number and unit stay inside the tile", () => {
  /** A canvas that records text with its width (0.5 em per character) and font size. */
  function recCtx() {
    const drawn: { s: string; x: number; w: number; align: string; dir: string }[] = [];
    const st: Record<string, unknown> = { font: "400 3px x", textAlign: "start", direction: "ltr" };
    const size = () => Number(/([\d.]+)px/.exec(String(st.font))![1]);
    const g = new Proxy({}, {
      get(_t, k: string) {
        if (k === "measureText") return (s: string) => ({ width: s.length * size() * 0.5 });
        if (k === "fillText") return (s: string, x: number) => { drawn.push({ s, x, w: s.length * size() * 0.5, align: String(st.textAlign), dir: String(st.direction) }); };
        if (k in st) return st[k];
        return () => undefined;
      },
      set(_t, k: string, v) { st[k] = v; return true; },
    }) as unknown as CanvasRenderingContext2D;
    return { g, drawn };
  }

  it("every Arabic and English unit of the building tiles fits a quarter-width A4 tile", async () => {
    const { tiles, tileFit, TILE_MIN_SCALE } = await import("../src/architect/booklet/tiles");
    for (const lang of ["en", "ar"] as const) {
      const L = langFor(lang), B = bs(L);
      const units = [...Object.values(B.units), ...Object.values(B.pvUnits)];
      for (const unit of units) {
        const { g, drawn } = recCtx();
        const e = { g, L } as unknown as PageEnv;
        const r = { x: 10, y: 10, w: 4 * 40 + 3 * 3 };
        const items = [0, 1, 2, 3].map(() => ({ icon: "sun" as const, value: "12,345", unit, label: "label" }));
        tiles(e, r, items);
        const fit = tileFit(g, items[0], 40);
        expect(fit.scale === fit.unitScale || fit.unitScale === 0).toBe(true);
        if (fit.unitScale > 0) expect(fit.unitScale).toBeGreaterThanOrEqual(TILE_MIN_SCALE);
        else expect(fit.label).toContain(unit);
        // Each drawn string lies within its tile (tiles 40 mm wide, 3 mm apart).
        for (const d of drawn) {
          const right = d.align === "right" || (d.align === "end" && d.dir === "ltr") || (d.align === "start" && d.dir === "rtl");
          const [x0, x1] = right ? [d.x - d.w, d.x] : [d.x, d.x + d.w];
          const tile = Math.floor((((x0 + x1) / 2) - 10) / 43);
          expect(x0, `${lang} ${unit}: "${d.s}"`).toBeGreaterThanOrEqual(10 + tile * 43 - 1e-6);
          expect(x1, `${lang} ${unit}: "${d.s}"`).toBeLessThanOrEqual(10 + tile * 43 + 40 + 1e-6);
        }
      }
    }
  });
});

// Review of BK-1: a share threshold (5 % of an open wall's sky) dropped the lower walls of deep
// courtyards (H/W 2: 93 % of the bottom quarter; H/W 4: the lower half) as "no sky". Any visible sky
// patch now counts; party walls and closed inner floors see none.
describe("courtyard walls stay in the figures", () => {
  function court(W: number, H: number, ring = 4): THREE.Group {
    const root = new THREE.Group();
    const o = W / 2 + ring / 2, L = W + 2 * ring;
    const add = (w: number, d: number, x: number, y: number) => root.add(new THREE.Mesh(new THREE.BoxGeometry(w, d, H).translate(x, y, H / 2), new THREE.MeshBasicMaterial()));
    add(L, ring, 0, o); add(L, ring, 0, -o); add(ring, W, o, 0); add(ring, W, -o, 0);
    return root;
  }
  for (const hw of [2, 3, 4]) {
    it(`height/width ${hw}: no courtyard wall cell is hidden; its whole area is in the wall groups`, async () => {
      const W = 4, H = hw * W;
      const st = await runBuildingStudy({ model: court(W, H), site: SITE, north: 0, weather: EPW, sceneRadius: 40, pool: fakePool(2) });
      const hi = GROUPS.indexOf("hidden");
      let courtArea = 0, hidden = 0, minExp = Infinity;
      st.grids.forEach((g, gi) => {
        if (g.kind === "ground") return;
        for (let c = 0; c < g.count; c++) {
          const [x, y] = [g.centroids[3 * c], g.centroids[3 * c + 1]];
          if (Math.abs(g.normals[3 * c + 2]) > 0.5 || Math.abs(x) > W / 2 + 0.01 || Math.abs(y) > W / 2 + 0.01) continue;
          courtArea += g.areas[c];
          if (st.groups[gi][c] === hi) hidden += g.areas[c];
          minExp = Math.min(minExp, st.exposure[gi][c]);
        }
      });
      expect(courtArea).toBeCloseTo(4 * W * H, 0);
      expect(hidden).toBe(0);
      // The bottom cells see very little sky: under the old 5 % threshold they were dropped.
      expect(minExp).toBeLessThan(0.05);
      expect(minExp).toBeGreaterThan(0);
    }, 120_000);
  }
});
