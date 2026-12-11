import { describe, expect, it } from "vitest";
import { AR, EN } from "../src/architect/shading/strings";
import {
  DEVICE_KINDS, cloneSettings, defaultSettings, deviceSpecs, elementsOf, frameOf, normalizeSettings, sizeDevice, benefitQuad, trueFacing, type DeviceKind,
} from "../src/architect/shading/settings";
import { cutoffSamples, checkCutoff } from "../src/architect/shading/period";
import { windowFromTriangles } from "../src/architect/shading/frame";

const BAGHDAD = { lat: 33.3152, lon: 44.3661, tz: 3 };

function leaves(o: unknown, path = ""): [string, unknown][] {
  if (typeof o === "string") return [[path, o]];
  if (Array.isArray(o)) return o.flatMap((v, i) => leaves(v, `${path}[${i}]`));
  return Object.entries(o as object).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
}

describe("panel strings", () => {
  it("English and Arabic have identical keys and no empty strings", () => {
    const en = leaves(EN), ar = leaves(AR);
    expect(ar.map((x) => x[0])).toEqual(en.map((x) => x[0]));
    for (const [k, v] of [...en, ...ar]) expect((v as string).trim().length, k).toBeGreaterThan(0);
  });
  it("placeholders match between the languages", () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    const ar = new Map(leaves(AR) as [string, string][]);
    for (const [k, v] of leaves(EN) as [string, string][]) expect(ph(ar.get(k)!), k).toBe(ph(v));
  });
  it("Arabic uses Western digits", () => {
    for (const [k, v] of leaves(AR) as [string, string][]) expect(/[٠-٩۰-۹]/.test(v), k).toBe(false);
  });
});

describe("settings", () => {
  it("round trip through JSON and normalize keeps everything", () => {
    const s = defaultSettings();
    s.devices.kind = "eggcrate";
    s.devices.depth = 0.83;
    s.window.facing = 225;
    s.periods.cutoff.startMonth = 6;
    const back = normalizeSettings(JSON.parse(JSON.stringify(s)));
    expect(back).toEqual(s);
    expect(cloneSettings(back)).toEqual(s);
  });
  it("broken input falls back to defaults", () => {
    expect(normalizeSettings(null)).toEqual(defaultSettings());
    const bad = normalizeSettings({ devices: { kind: "nope", depth: "x" }, window: { width: NaN } });
    expect(bad.devices.kind).toBe("overhang");
    expect(bad.window.width).toBe(1.5);
  });
  it("maps every device type to specs and elements", () => {
    const expected: Record<DeviceKind, string[]> = {
      overhang: ["overhang"], fins: ["fins"], eggcrate: ["overhang", "fins"], louvresH: ["louvres"], louvresV: ["louvres"], screen: ["screen"],
    };
    for (const k of DEVICE_KINDS) {
      const s = defaultSettings();
      s.devices.kind = k;
      s.devices.depth = 0.5;
      const specs = deviceSpecs(s);
      expect(specs.map((d) => d.type), k).toEqual(expected[k]);
      expect(elementsOf(s).length, k).toBeGreaterThan(0);
    }
  });
  it("egg-crate fin depth follows the ratio; reveal adds an element set", () => {
    const s = defaultSettings();
    s.devices.kind = "eggcrate";
    s.devices.depth = 1;
    s.devices.finRatio = 0.4;
    const fins = deviceSpecs(s).find((d) => d.type === "fins")!;
    expect((fins as any).depth).toBeCloseTo(0.4);
    s.devices.reveal = 0.15;
    expect(deviceSpecs(s).map((d) => d.type)).toEqual(["overhang", "fins", "reveal"]);
  });
  it("bad values throw RangeError (the panel shows the message)", () => {
    const s = defaultSettings();
    s.devices.kind = "louvresV";
    s.devices.count = 1;
    expect(() => elementsOf(s)).toThrow(RangeError);
    const w = defaultSettings();
    w.window.width = -1;
    expect(() => frameOf(w)).toThrow(RangeError);
  });
  it("true facing of a typed window and of a rotated model window", () => {
    const s = defaultSettings();
    expect(trueFacing(s, BAGHDAD)).toBe(180);
    // Glass facing model +Y (north in model axes) with model north rotated 30 deg: faces true azimuth 30.
    const tris = new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1]); // normal -Y or +Y by winding
    const fit = windowFromTriangles(tris);
    const m = s.window;
    m.mode = "model";
    m.model = { name: "g", origin: fit.frame.origin, u: fit.frame.u, v: fit.frame.v, n: fit.frame.n, width: fit.frame.width, height: fit.frame.height, fill: fit.fill };
    const a = trueFacing(s, { ...BAGHDAD, northDeg: 30 });
    m.flip = true;
    const b = trueFacing(s, { ...BAGHDAD, northDeg: 30 });
    expect(((a - b + 720) % 360)).toBeCloseTo(180, 5);
    expect(frameOf(s).n[1]).toBeCloseTo(-fit.frame.n[1]);
  });
  it("benefit quad is a parallelogram above the head", () => {
    const s = defaultSettings();
    const q = benefitQuad(s);
    expect(q[0][2]).toBeCloseTo(1.6);
    expect(q[1][0] - q[0][0]).toBeCloseTo(2.5);
  });
});

describe("sizing from settings", () => {
  it("egg-crate on a south window meets the default cut-off period", () => {
    const s = defaultSettings();
    s.devices.kind = "eggcrate";
    const out = sizeDevice(s, BAGHDAD);
    expect(out.result?.met).toBe(true);
    expect(out.settings.devices.depth).toBeGreaterThan(0);
    expect(out.settings.devices.depth).toBeLessThan(5);
    const chk = checkCutoff(frameOf(out.settings), elementsOf(out.settings), cutoffSamples(BAGHDAD, out.settings.periods.cutoff));
    expect(chk.worst).toBeLessThanOrEqual(0.001);
    // Input untouched.
    expect(s.devices.depth).toBe(0.6);
  });
  it("overhang alone and louvres size too; a screen has nothing to size", () => {
    for (const k of ["overhang", "louvresH"] as const) {
      const s = defaultSettings();
      s.devices.kind = k;
      const out = sizeDevice(s, BAGHDAD);
      expect(out.result, k).not.toBeNull();
    }
    const sc = defaultSettings();
    sc.devices.kind = "screen";
    expect(sizeDevice(sc, BAGHDAD).result).toBeNull();
  });
  it("reports not met and keeps 5 m when the device cannot shade", () => {
    const s = defaultSettings();
    s.devices.kind = "fins";
    s.devices.finSides = "left"; // a south window gets sun from both sides in the period
    const out = sizeDevice(s, BAGHDAD);
    expect(out.result?.met).toBe(false);
    expect(out.settings.devices.depth).toBe(5);
  });
});
