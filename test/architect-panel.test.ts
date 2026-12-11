import { describe, expect, it, vi } from "vitest";
import { AR, EN } from "../src/architect/shading/strings";
import {
  DEVICE_KINDS, cloneSettings, defaultSettings, deviceSpecs, elementsOf, frameOf, normalizeSettings, sizeDevice, benefitQuad, trueFacing, type DeviceKind,
} from "../src/architect/shading/settings";
import { cutoffSamples, checkCutoff } from "../src/architect/shading/period";
import { windowFromTriangles, verticalWindow } from "../src/architect/shading/frame";
import { sizeMessage, periodText, whenText, suggestKey } from "../src/architect/shading/messages";
import { localError } from "../src/architect/shading/strings";
import { en as appEn } from "../src/i18n/en";
import { ar as appAr } from "../src/i18n/ar";
import { designSummary } from "../src/architect/shading/summary";
import { DEFAULT_CUTOFF, DEFAULT_WINTER } from "../src/architect/shading/period";
import { benefitPlanes } from "../src/architect/shading/settings";
import { elementsFor } from "../src/architect/shading/devices";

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
  it("default settings: horizontal louvres meet the cut-off on S, E and W; the south overhang explains its extensions; a screen has nothing to size", () => {
    for (const facing of [180, 90, 270]) {
      const s = defaultSettings();
      s.window.facing = facing;
      s.devices.kind = "louvresH";
      const out = sizeDevice(s, BAGHDAD);
      expect(out.result?.met, `louvresH ${facing}`).toBe(true);
      const chk = checkCutoff(frameOf(out.settings), elementsOf(out.settings), cutoffSamples(BAGHDAD, out.settings.periods.cutoff));
      expect(chk.worst, `louvresH ${facing}`).toBe(0);
    }
    // South overhang: 09:00-17:00 SOLAR is centred on 13:00, so the low 17:00 sun needs ~8.2 m past the left jamb.
    const o = defaultSettings();
    const out = sizeDevice(o, BAGHDAD);
    expect(out.result?.met).toBe(false);
    expect(out.reason).toBe("extensions");
    expect(out.needExt!.left).toBeGreaterThan(8);
    expect(out.needExt!.left).toBeLessThan(8.4);
    expect(out.needExt!.right).toBeCloseTo(2.0, 1);
    // East overhang meets it (and is flagged as large: 2.0 m).
    const e = defaultSettings();
    e.window.facing = 90;
    const oe = sizeDevice(e, BAGHDAD);
    expect(oe.result?.met).toBe(true);
    expect(oe.large).toBe(true);
    const sc = defaultSettings();
    sc.devices.kind = "screen";
    expect(sizeDevice(sc, BAGHDAD).result).toBeNull();
  });
  it("every device on S, E and W: met, or a stated reason with the worst moment (never a bare failure)", () => {
    for (const facing of [180, 90, 270]) for (const k of DEVICE_KINDS) {
      if (k === "screen") continue;
      const s = defaultSettings();
      s.window.facing = facing;
      s.devices.kind = k;
      const out = sizeDevice(s, BAGHDAD);
      const r = out.result!;
      if (r.met) {
        expect(r.worst, `${k} ${facing}`).toBe(0);
        continue;
      }
      expect(out.reason, `${k} ${facing}`).toBeDefined();
      if (out.reason === "depth") expect(r.check.worstSample, `${k} ${facing}`).not.toBeNull();
      for (const T of [EN, AR]) {
        const msg = sizeMessage(T, out, k, frameOf(s), s.periods.cutoff.timeBase);
        expect(msg.warn).toBe(true);
        expect(msg.text.length).toBeGreaterThan(40);
      }
    }
  }, 60000);
  it("a not-met result never says the glass is fully shaded at 100 % (one tolerance for sizing and the count; review A6.1)", () => {
    const s = defaultSettings();
    s.window.facing = 270;
    s.devices.kind = "louvresV";
    const out = sizeDevice(s, BAGHDAD);
    expect(out.result!.met).toBe(false);
    expect(out.result!.worst).toBeGreaterThan(0);
    // some sample is not fully shaded, so the share of fully shaded samples is below 1
    expect(out.result!.check.sunlitShare).toBeGreaterThan(0);
    for (const T of [EN, AR]) {
      const text = sizeMessage(T, out, "louvresV", frameOf(s), s.periods.cutoff.timeBase).text;
      expect(text).not.toMatch(/100 %/);
      expect(text).toMatch(/(9\d|[1-8]?\d) %/);
    }
  }, 30000);
  it("reports not met and keeps 5 m when the device cannot shade", () => {
    const s = defaultSettings();
    s.devices.kind = "fins";
    s.devices.finSides = "left"; // a south window gets sun from both sides in the period
    const out = sizeDevice(s, BAGHDAD);
    expect(out.result?.met).toBe(false);
    expect(out.settings.devices.depth).toBe(5);
  });
});

describe("review fixes: strings, bounds, messages", () => {
  it("Arabic uses the app's month names and compass letters (ق for east)", () => {
    expect(AR.months).toEqual(appAr.months);
    expect(EN.months).toEqual(appEn.months);
    expect(AR.months[0]).toBe("كانون الثاني");
    expect(AR.compass[2]).toBe(appAr.compass.E);
    expect(AR.compass[2]).toBe("ق");
    expect([AR.compass[0], AR.compass[4], AR.compass[6]]).toEqual([appAr.compass.N, appAr.compass.S, appAr.compass.W]);
  });
  it("no unit follows a placeholder outside it (numbers and units are isolated together)", () => {
    for (const [k, v] of [...leaves(EN), ...leaves(AR)] as [string, string][]) {
      if (k === "pickedSize") continue; // the panel isolates the whole "{w} × {h} m"
      expect(/\{\w+\}\s*(m|م|°|%)(?![\p{L}])/u.test(v), k).toBe(false);
    }
  });
  it("left and right say 'as seen from outside' in both languages", () => {
    for (const T of [EN, AR]) {
      for (const v of [T.sides.left, T.sides.right, T.extLeft, T.extRight]) expect(/outside|الخارج/.test(v), v).toBe(true);
    }
  });
  it("the period text isolates the numbers only, in the language's own order and comma", () => {
    const ar = periodText(AR, DEFAULT_CUTOFF);
    expect(ar).toBe("\u20661\u2069 أيار – \u206630\u2069 أيلول، \u206609:00–17:00\u2069 التوقيت الشمسي");
    expect(periodText(EN, DEFAULT_WINTER)).toContain("00:00–24:00");
  });
  it("the worst moment is labelled in the period's time base (solar time), not the clock", () => {
    const smp = cutoffSamples(BAGHDAD, { ...DEFAULT_CUTOFF, startMonth: 9, startDay: 30, endMonth: 9, endDay: 30 })[0];
    expect(smp.hour).toBe(9);
    expect(whenText(EN, smp, "solar")).toBe("\u206630\u2069 Sep \u206609:00\u2069 Solar time");
  });
  it("a not-met suggestion never proposes the device already chosen", () => {
    const names: Record<string, RegExp> = { overhang: /^Try an overhang/, fins: /^Try fins on/, eggcrate: /egg-crate/, louvresH: /horizontal louvres/, louvresV: /vertical louvres/ };
    for (const k of ["overhang", "fins", "eggcrate", "louvresH", "louvresV"] as const) for (const side of [true, false]) {
      const key = suggestKey(k, side)!;
      const text = EN.suggest[key];
      if (k === "eggcrate" || k === "louvresH" || k === "louvresV") expect(names[k].test(text), `${key}: ${text}`).toBe(false);
    }
    expect(EN.suggest.frontFins).not.toMatch(/Try fins/);
    expect(EN.suggest.sideOverhang).not.toMatch(/overhang/);
  });
  it("no winter sun on a north window: winter kept is null (shown as '–'), not 100 %", () => {
    const f = verticalWindow(0, 1.5, 1.6);
    const dni = new Float32Array(8760).fill(500);
    const sum = designSummary(f, elementsFor([{ type: "overhang", depth: 0.5 }], 1.5, 1.6), BAGHDAD, dni, DEFAULT_CUTOFF, DEFAULT_WINTER);
    expect(sum.winterKept).toBeNull();
  });
  it("normalizeSettings bounds every number (count, step, cells, lengths, dates)", () => {
    const n = normalizeSettings({
      devices: { kind: "louvresH", count: 1e6, standoff: -0.2, depth: 1e9, tilt: 500, thickness: -1, finRatio: 0 },
      periods: { cutoff: { startMonth: 2, startDay: 31, endMonth: 14, endDay: 0, startHour: 20, endHour: 3, stepMinutes: 0.01 } },
      thresholds: { cu: 1e5, cv: -3, hot: 20, cool: 25 },
      goal: { maxSunlit: 7 },
    });
    expect(n.devices.count).toBe(100);
    expect(n.devices.standoff).toBe(0);
    expect(n.devices.depth).toBe(20);
    expect(n.devices.tilt).toBe(80);
    expect(n.devices.thickness).toBe(0);
    expect(n.devices.finRatio).toBe(0.01);
    expect(n.periods.cutoff.startDay).toBe(28);
    expect(n.periods.cutoff.endMonth).toBe(12);
    expect(n.periods.cutoff.endDay).toBe(1);
    expect(n.periods.cutoff.endHour).toBe(20);
    expect(n.periods.cutoff.stepMinutes).toBe(5);
    expect(n.thresholds.cu).toBe(60);
    expect(n.thresholds.cv).toBe(1);
    expect(n.thresholds.cool).toBe(20);
    expect(n.goal.maxSunlit).toBe(0.5);
  });
  it("a negative louvre distance from the glass is rejected (blades behind the glass are not modelled)", () => {
    expect(() => elementsFor([{ type: "louvres", orientation: "horizontal", count: 2, depth: 0.3, standoff: -0.1 }], 1.5, 1.6)).toThrow(RangeError);
  });
  it("egg-crate overhang gap and fin gap are independent", () => {
    const s = defaultSettings();
    s.devices.kind = "eggcrate";
    s.devices.gap = 0.2;
    s.devices.gapFins = 0.05;
    const [o, f] = deviceSpecs(s) as any[];
    expect(o.gap).toBe(0.2);
    expect(f.gap).toBe(0.05);
    // Older files had one gap: it carries over to both.
    expect(normalizeSettings({ devices: { kind: "fins", gap: 0.1 } }).devices.gapFins).toBe(0.1);
  });
  it("fins and vertical louvres get vertical candidate planes at the jambs; overhang the head plane", () => {
    const s = defaultSettings();
    s.devices.kind = "fins";
    s.devices.finSides = "left";
    const p = benefitPlanes(s);
    expect(p.map((x) => x.where)).toEqual(["left"]);
    const q = p[0].quad;
    expect(q.every((c) => c[0] === q[0][0])).toBe(true); // a plane x = const (vertical, perpendicular to the wall)
    s.devices.kind = "louvresV";
    expect(benefitPlanes(s).map((x) => x.where)).toEqual(["left", "right"]);
    s.devices.kind = "overhang";
    expect(benefitPlanes(s).map((x) => x.where)).toEqual(["head"]);
  });
  it("every core RangeError has an Arabic text", () => {
    const msgs: string[] = [];
    const bad: (() => unknown)[] = [
      () => elementsFor([{ type: "louvres", orientation: "horizontal", count: 0, depth: 0.3 }], 1, 1),
      () => elementsFor([{ type: "louvres", orientation: "horizontal", count: 2, depth: 0 }], 1, 1),
      () => elementsFor([{ type: "louvres", orientation: "vertical", count: 1, depth: 0.3 }], 1, 1),
      () => elementsFor([{ type: "louvres", orientation: "horizontal", count: 2, depth: 0.3, standoff: -1 }], 1, 1),
      () => elementsFor([{ type: "overhang", depth: -1 }], 1, 1),
      () => elementsFor([{ type: "fins", sides: "both", depth: -1 }], 1, 1),
      () => elementsFor([{ type: "screen", standoff: 0, openness: 0.3 }], 1, 1),
      () => elementsFor([{ type: "screen", standoff: 0.2, openness: 2 }], 1, 1),
      () => elementsFor([{ type: "reveal", depth: -1 }], 1, 1),
      () => verticalWindow(0, -1, 1),
      () => cutoffSamples(BAGHDAD, { ...DEFAULT_CUTOFF, startMonth: 2, startDay: 31 }),
      () => cutoffSamples(BAGHDAD, { ...DEFAULT_CUTOFF, startHour: 18, endHour: 9 }),
    ];
    for (const f of bad) {
      try { f(); } catch (e) { expect(e).toBeInstanceOf(RangeError); msgs.push((e as Error).message); }
    }
    expect(msgs.length).toBe(bad.length);
    for (const m of msgs) {
      const ar = localError(m, true);
      expect(ar, m).not.toBe(m);
      expect(/[a-z]{3}/i.test(ar), ar).toBe(false);
      expect(localError(m, false)).toBe(m);
    }
  });
});

describe("Size it in the panel (review A5, A6.2, A6.4)", () => {
  const setup = async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { ShadingDesignerPanel } = await import("../src/architect/shading/panel");
    const panel = new ShadingDesignerPanel({
      site: () => ({ ...BAGHDAD, northDeg: 0 }),
      climate: async () => ({ dni: new Float32Array(8760), dryBulb: new Float32Array(8760), label: "test" }),
    });
    const s = defaultSettings();
    s.devices.kind = "louvresH";
    panel.applySettings(s);
    const btn = { disabled: false, textContent: "" };
    return { panel: panel as any, btn };
  };
  it("applies the sized depth when nothing was edited; the message names the frame and follows the language", async () => {
    const { panel, btn } = await setup();
    await panel.sizeIt(btn);
    const depth = panel.getSettings().devices.depth;
    expect(depth).toBeGreaterThan(0.3);
    expect(depth).toBeLessThan(0.4);
    const en = panel.sizeNote(EN).text, ar = panel.sizeNote(AR).text;
    expect(en).toContain("Sized");
    expect(en).toContain("side members as deep as the blades");
    expect(ar).toContain("تم الحساب");
    expect(ar).toContain("قائمان جانبيان");
    expect(ar).not.toMatch(/Sized|blades/);
    panel.dispose();
    vi.unstubAllGlobals();
  });
  it("an edit typed while sizing runs is kept; the sized value is not applied and the user is told", async () => {
    const { panel, btn } = await setup();
    const before = panel.getSettings().devices.depth;
    const job = panel.sizeIt(btn);
    panel.s.devices.count = 7; // typed while "Calculating..." shows
    await job;
    const now = panel.getSettings().devices;
    expect(now.count).toBe(7);
    expect(now.depth).toBe(before);
    expect(panel.sizeNote(EN).text).toBe(EN.sizeDiscarded);
    expect(panel.sizeNote(AR).text).toBe(AR.sizeDiscarded);
    panel.dispose();
    vi.unstubAllGlobals();
  });
});
