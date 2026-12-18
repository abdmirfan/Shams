import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import * as THREE from "three";

// The drawing code reads the theme's colours and makes canvas text; neither exists in node.
// Colours: any grey. Labels: a plain sprite (the real code positions it; only the text is drawn by canvas).
vi.mock("../src/theme", () => ({ viewColors: () => new Proxy({}, { get: () => 0x888888 }) }));
vi.mock("../src/viewport/sunpath", async (orig) => {
  const m = await orig<typeof import("../src/viewport/sunpath")>();
  return { ...m, label: (text: string) => { const s = new THREE.Sprite(); s.userData.label = { text }; return s; } };
});

import { parseEpw } from "../src/climate/epw";
import { cumulativeSky } from "../src/analysis/sky";
import { domeDirections, planeValues, roseDirections, vectorAngles } from "../src/analysis/domes";
import { sunPosition, sunVector } from "../src/solar/noaa";
import { toModelAxes } from "../src/solar/time";
import { domeScene, radiationDomeObject, radiationRoseObject, skyDomeObject } from "../src/viewport/domes";
import { domeLayout } from "../src/ui/analyses/domes";

/**
 * Orientation of the drawings in the 3D scene. A screenshot seen from above and to the south made the radiation
 * dome's best-orientation dot look as if it sat at W: a point high on the dome (55 deg up, facing south) projects
 * upwards on screen, towards the far (north) side, so on an oblique view it lands beside the compass's S label, not
 * on it. This proves, in model axes from the real scene graph, that the dot, the brightest sky patches, the rose's
 * longest petal, the S label of the compass and the sun (as used for the shadows) all point the same way, for north
 * angles 0 and 30.
 */
const EPW = parseEpw(readFileSync(new URL("../data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", import.meta.url), "utf8"));
const SKY = cumulativeSky(EPW, { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 });
const LABELS = { N: "N", E: "E", S: "S", W: "W" };
const R = 20;
const centre = new THREE.Vector3(5, -3, 7);

/** Azimuth in model axes (clockwise from model +Y, degrees) of a world point seen from the centre. */
const modelAz = (p: THREE.Vector3) => { const a = (Math.atan2(p.x - centre.x, p.y - centre.y) * 180) / Math.PI; return (a + 360) % 360; };
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
/** A world point's azimuth on the site (true north), from its model azimuth: the north angle turns counter-clockwise. */
const trueAz = (modelAzDeg: number, north: number) => (modelAzDeg + north + 360) % 360;

function worldOf(root: THREE.Object3D, pick: (o: THREE.Object3D) => boolean): THREE.Vector3[] {
  root.updateMatrixWorld(true);
  const out: THREE.Vector3[] = [];
  root.traverse((o) => { if (pick(o)) out.push(o.getWorldPosition(new THREE.Vector3())); });
  return out;
}

describe.each([0, 30])("drawings in model axes, north angle %i deg", (north) => {
  const grid = domeDirections();
  const dome = planeValues(SKY, grid.vectors);
  const roseV = roseDirections();
  const rose = planeValues(SKY, roseV);
  const legend = { min: 0, max: 2500, palette: "original" as const, zeroColor: null };
  const scene = domeScene([
    { parts: [skyDomeObject(SKY.patches, SKY.direct, legend, R), radiationRoseObject(roseV, rose.total, legend, R * 0.92, rose.maxIndex, R * 0.98)], caption: "", offset: 0 },
  ], centre, R, north, LABELS);
  const domeOnly = domeScene([{ parts: [radiationDomeObject(grid.azimuthCount, grid.altitudeCount, grid.vectors, dome.total, legend, R, dome.maxIndex)], caption: "", offset: 0 }], centre, R, north, LABELS);
  const label = (root: THREE.Object3D, k: string) => worldOf(root, (o) => o.userData.compass === k)[0];

  it("the compass letters stand where true N, E, S, W are (north angle counter-clockwise, as toModelAxes)", () => {
    for (const [k, az] of [["N", 0], ["E", 90], ["S", 180], ["W", 270]] as const) {
      const p = label(domeOnly, k);
      const expected = toModelAxes([Math.sin((az * Math.PI) / 180), Math.cos((az * Math.PI) / 180), 0], north);
      expect(angleDiff(modelAz(p), (Math.atan2(expected[0], expected[1]) * 180) / Math.PI)).toBeLessThan(0.01);
      expect(angleDiff(trueAz(modelAz(p), north), az)).toBeLessThan(0.01);
    }
  });

  it("Baghdad, open year: the radiation dome's best dot faces due south, beside the S label (within 3 deg)", () => {
    const a = vectorAngles(grid.vectors[3 * dome.maxIndex], grid.vectors[3 * dome.maxIndex + 1], grid.vectors[3 * dome.maxIndex + 2]);
    expect(a.azimuth).toBe(180);
    expect(a.altitude).toBeGreaterThanOrEqual(50);
    expect(a.altitude).toBeLessThanOrEqual(60);
    const marker = worldOf(domeOnly, (o) => o.name === "best");
    expect(marker.length).toBe(1);
    const dot = worldOf(domeOnly, (o) => (o as THREE.Mesh).isMesh && o.parent?.name === "best")[0];
    expect(angleDiff(modelAz(dot), modelAz(label(domeOnly, "S")))).toBeLessThan(3);
    expect(angleDiff(trueAz(modelAz(dot), north), 180)).toBeLessThan(3);
    // and it is up on the dome: altitude above the centre
    expect((Math.asin((dot.z - centre.z - R * 0.002) / dot.distanceTo(new THREE.Vector3(centre.x, centre.y, centre.z + R * 0.002))) * 180) / Math.PI).toBeCloseTo(a.altitude, 0);
  });

  it("the sun at solar noon (the shadows' sun, toModelAxes) is in the same direction as the dot and the S label", () => {
    // 21 June, Baghdad solar noon ~ 09:10 UTC (lon 44.4 deg E): the sun stands due south.
    let best = { az: 0, alt: -90 };
    for (let m = 0; m < 240; m++) {
      const p = sunPosition(Date.UTC(2026, 5, 21, 7, 0) + m * 60000, 33.31, 44.36);
      if (p.altitude > best.alt) best = { az: p.azimuth, alt: p.altitude };
    }
    expect(angleDiff(best.az, 180)).toBeLessThan(2);
    const v = toModelAxes(sunVector(best.alt, best.az), north);
    const sunModelAz = ((Math.atan2(v[0], v[1]) * 180) / Math.PI + 360) % 360;
    expect(angleDiff(sunModelAz, modelAz(label(domeOnly, "S")))).toBeLessThan(2);
  });

  it("the brightest sky-dome patches are in the southern sky", () => {
    const n = SKY.patches.count;
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => SKY.direct[b] + SKY.diffuse[b] - (SKY.direct[a] + SKY.diffuse[a]));
    // The single brightest patches are high in the E and W summer sky (66 deg up at 120 and 240 deg: many summer hours,
    // Ladybug's dome shows the same, test/domes.test.ts); over the whole dome the energy comes from the south.
    let south = 0, northHalf = 0;
    for (let i = 0; i < n; i++) { const v = SKY.direct[i] + SKY.diffuse[i]; if (SKY.patches.vectors[3 * i + 1] < -1e-9) south += v; else if (SKY.patches.vectors[3 * i + 1] > 1e-9) northHalf += v; }
    expect(south).toBeGreaterThan(1.5 * northHalf);
    expect(SKY.patches.vectors[3 * order[0] + 1]).toBeLessThan(0); // the brightest patch is in the southern half
    // Energy-weighted horizontal direction of the whole sky dome: due south.
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { const v = SKY.direct[i] + SKY.diffuse[i]; sx += v * SKY.patches.vectors[3 * i]; sy += v * SKY.patches.vectors[3 * i + 1]; }
    expect(angleDiff(((Math.atan2(sx, sy) * 180) / Math.PI + 360) % 360, 180)).toBeLessThan(10);
    // The drawn sky dome: the value-weighted centre of its coloured mesh (world axes) lies towards the S label.
    const sky = domeScene([{ parts: [skyDomeObject(SKY.patches, SKY.direct.map((d, k) => d + SKY.diffuse[k]), legend, R)], caption: "", offset: 0 }], centre, R, north, LABELS);
    sky.updateMatrixWorld(true);
    let wx = 0, wy = 0;
    const p = new THREE.Vector3();
    sky.traverse((o) => {
      const m = o as THREE.Mesh;
      const val = m.isMesh ? m.geometry.getAttribute("value") : null;
      if (!val) return;
      const pos = m.geometry.getAttribute("position");
      for (let k = 0; k < pos.count; k++) {
        p.fromBufferAttribute(pos, k).applyMatrix4(m.matrixWorld);
        wx += val.getX(k) * (p.x - centre.x); wy += val.getX(k) * (p.y - centre.y);
      }
    });
    const drawnAz = ((Math.atan2(wx, wy) * 180) / Math.PI + 360) % 360;
    expect(angleDiff(drawnAz, modelAz(label(sky, "S")))).toBeLessThan(10);
  });

  it("the rose's longest petal and its marker point south (SSW)", () => {
    // Vertical walls, open year: south-south-west (afternoons are clearer than mornings in the file), not W.
    const a = vectorAngles(roseV[3 * rose.maxIndex], roseV[3 * rose.maxIndex + 1], 0);
    expect(angleDiff(a.azimuth, 180)).toBeLessThanOrEqual(20);
    const dot = worldOf(scene, (o) => (o as THREE.Mesh).isMesh && o.parent?.name === "best")[0];
    expect(angleDiff(modelAz(dot), modelAz(label(scene, "S")))).toBeLessThanOrEqual(20.01);
    expect(angleDiff(trueAz(modelAz(dot), north), a.azimuth)).toBeLessThan(0.01);
  });
});

describe("layout: around the building", () => {
  it("one dome at the centre (sky dome first), the rose at its base, a second dome beside", () => {
    expect(domeLayout({ sky: true, dome: false, rose: false })).toEqual([{ kinds: ["sky"], offset: 0 }]);
    expect(domeLayout({ sky: false, dome: true, rose: true })).toEqual([{ kinds: ["dome", "rose"], offset: 0 }]);
    expect(domeLayout({ sky: false, dome: false, rose: true })).toEqual([{ kinds: ["rose"], offset: 0 }]);
    expect(domeLayout({ sky: true, dome: true, rose: true })).toEqual([{ kinds: ["sky", "rose"], offset: 0 }, { kinds: ["dome"], offset: 2.8 }]);
  });

  it("the station stands at the centre point (the roof top), not beside it", () => {
    const st = domeScene([{ parts: [], caption: "", offset: 0 }], centre, R, 0, LABELS);
    const g = st.children[0];
    expect(g.position.x).toBe(centre.x);
    expect(g.position.y).toBe(centre.y);
    expect(g.position.z).toBeCloseTo(centre.z, 1);
  });
});

describe("sun path hiding (a handle, not a scene-object name)", () => {
  it("a sun path is shown only when its switch is on and no owner hides it", async () => {
    const { hideSunPaths, sunPathShown } = await import("../src/viewport/sunpath");
    const a = {}, b = {};
    expect(sunPathShown(true)).toBe(true);
    hideSunPaths(a, true);
    hideSunPaths(b, true);
    expect(sunPathShown(true)).toBe(false);
    hideSunPaths(a, false);
    expect(sunPathShown(true)).toBe(false);
    hideSunPaths(b, false);
    expect(sunPathShown(true)).toBe(true);
    expect(sunPathShown(false)).toBe(false);
  });

  it("things drawn with the sun path (site overlays) are told when the domes hide it", async () => {
    const { hideSunPaths, onSunPathsHidden, sunPathsHidden } = await import("../src/viewport/sunpath");
    const seen: boolean[] = [];
    onSunPathsHidden(() => seen.push(sunPathsHidden()));
    const owner = {};
    hideSunPaths(owner, true);
    hideSunPaths(owner, false);
    expect(seen).toEqual([true, false]);
  });
});
