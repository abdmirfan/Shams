/**
 * Shading device designer panel (architect tools).
 *
 * Layout: window (typed in or picked from the model) -> device type and its
 * few parameters -> goal ("Size it") -> results (three headline numbers, the
 * sun-path chart with the shading mask, optional "where shade helps" grid) ->
 * export buttons; everything else sits in a collapsible "Advanced" section.
 *
 * The maths is in settings.ts and the other files of this folder; this file
 * only draws and wires it. Every heavy step (period summary, cut-off check,
 * mask and chart, shade benefit, sizing) runs in a Web Worker through
 * client.ts (review B1: the UI thread never blocks); a newer change cancels
 * the job still running. The panel never throws on bad input: RangeErrors
 * from the core are shown inline, in the panel's language.
 *
 * deps keeps the panel independent of the app: the host gives it the site,
 * the climate, a glass picker, a 3D preview hook, file saving and rhino3dm.
 */
import { keepScroll } from "../keepscroll";
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { astr, fill } from "../i18n";
import { AR, localError, type AStrings } from "./strings";
import { iso, pctIso, periodText, sizeMessage, whenText } from "./messages";
import { windowFromTriangles, type Vec3 } from "./frame";
import type { CutoffCheck } from "./period";
import { BOX_QUADS, devicesTo3dm, elementBox, type DeviceSet } from "./export3dm";
import { devicesToIfc } from "./exportIfc";
import { MAX_BLADES, type Element } from "./devices";
import { CancelledError, ComputeClient } from "./client";
import type { BenefitView, UpdateResult } from "./compute";
import {
  DEVICE_KINDS, cloneSettings, defaultSettings, elementsOf, finDepthOf, frameOf, isSizable,
  normalizeSettings, siteOf, trueFacing, type DeviceKind, type FinSides, type ShadingSettings,
} from "./settings";

export type { ShadingSettings } from "./settings";

export interface PreviewMesh {
  name: string;
  corners: [number, number, number][];
  quads: number[][];
}

export interface ShadingDeps {
  site: () => { lat: number; lon: number; tz: number; northDeg?: number };
  climate: () => Promise<{ dni: Float32Array; dryBulb: Float32Array; label: string }>;
  pickGlass?: () => Promise<{ name: string; triangles: Float32Array } | null>;
  preview?: (meshes: PreviewMesh[] | null) => void;
  /** Saves through the save dialog; resolves to the label shown to the user, or null if cancelled. */
  save?: (fileName: string, bytes: Uint8Array | string, kind: "3dm" | "ifc") => Promise<string | null | void>;
  rhino?: () => Promise<any>;
  /**
   * Maps a Noor world point (metres) to the imported file's axes, still in metres, kept Z-up for the
   * Z-up export formats (default identity). upTurned: the source was not Z-up and was turned Z-up.
   */
  toFile?: ((p: Vec3) => Vec3) & { readonly upTurned?: boolean };
  /** Called when the user changes the design (the host marks the project dirty). */
  onEdit?: () => void;
}

const DEBOUNCE_MS = 150;
const r2 = (v: number) => (Math.round(v * 100) / 100).toString();
const KEEP = "#d62828", REMOVE = "#2b6cb0";

export class ShadingDesignerPanel {
  private s: ShadingSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private resultsEl: HTMLElement | null = null;
  private sizeMsgEl: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private run = 0;
  private disposed = false;
  /** Listener set returned by onLang (it returns the Set, so the panel can remove itself on dispose). */
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(); };
  private readonly updater = new ComputeClient();
  private readonly sizer = new ComputeClient();
  private climateP: ReturnType<ShadingDeps["climate"]> | null = null;
  /** The last "Size it" message, rebuilt in the current language each time it is shown (review A6.2). */
  private sizeNote: ((T: AStrings) => { text: string; warn: boolean }) | null = null;
  private pickNote: string | null = null;
  private exportNote: { text: string; err: boolean } | null = null;

  constructor(private deps: ShadingDeps) {}

  // ---------------------------------------------------------------- public

  getSettings(): ShadingSettings {
    return cloneSettings(this.s);
  }

  applySettings(s: ShadingSettings) {
    // normalizeSettings bounds every number (counts, steps, angles, lengths), so a hand-edited file cannot freeze the panel.
    this.s = normalizeSettings(s);
    this.sizeNote = null;
    if (this.root) this.build();
  }

  /** The site or climate changed: recalculate. */
  refresh() {
    this.climateP = null;
    this.schedule();
  }

  /**
   * Builds the panel into el and keeps it in step with the language. The chart and grids are
   * drawn in currentColor, so a theme change needs no recalculation and no listener.
   */
  renderPanel(el: HTMLElement) {
    this.root = el;
    this.disposed = false;
    if (!this.langSet) this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
    this.build();
  }

  /** Panel closed: stop work, drop the listener and the workers, clear the 3D preview. */
  dispose() {
    this.disposed = true;
    this.run++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.langSet?.delete(this.langFn);
    this.langSet = null;
    this.updater.dispose();
    this.sizer.dispose();
    this.deps.preview?.(null);
  }

  // ---------------------------------------------------------------- building the panel

  private changed() {
    this.deps.onEdit?.();
    this.sizeNote = null;
    this.exportNote = null;
    if (this.sizeMsgEl) clear(this.sizeMsgEl);
    this.schedule();
  }

  private build() {
    keepScroll(this.root, () => this.rebuild());
  }

  private rebuild() {
    const root = this.root;
    if (!root) return;
    const T = astr();
    clear(root);
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("h3", {}, T.window),
      ...this.windowSection(),
      h("h3", {}, T.device),
      ...this.deviceSection(),
      h("h3", {}, T.goal),
      ...this.goalSection(),
    );
    this.resultsEl = h("div", { class: "shading-results", role: "status", "aria-live": "polite" });
    root.append(h("h3", {}, T.results), this.resultsEl);
    root.append(this.advancedSection());
    root.append(...this.exportSection());
    this.schedule(0);
  }

  private num(label: string, get: () => number, set: (v: number) => void, o: { min?: number; max?: number; step?: number; scale?: number; after?: () => void } = {}) {
    const k = o.scale ?? 1;
    const input = h("input", {
      type: "number", class: "num", dir: "ltr", step: String(o.step ?? 0.05), min: o.min != null ? String(o.min) : undefined, max: o.max != null ? String(o.max) : undefined,
      value: String(Math.round(get() * k * 1000) / 1000),
      oninput: (e: Event) => {
        const raw = (e.target as HTMLInputElement).value;
        const v = Number(raw);
        if (raw.trim() === "" || !Number.isFinite(v)) return;
        set(v / k);
        this.changed();
        o.after?.();
      },
    });
    return h("label", { class: "field" }, h("span", {}, label), input);
  }

  private select<V extends string | number>(label: string, value: V, options: [V, string][], set: (v: V) => void, rebuild = false) {
    const sel = h("select", {
      onchange: (e: Event) => {
        const raw = (e.target as HTMLSelectElement).value;
        const v = (typeof value === "number" ? Number(raw) : raw) as V;
        set(v);
        this.changed();
        if (rebuild) this.build();
      },
    }, ...options.map(([v, text]) => h("option", { value: String(v), selected: v === value }, text)));
    return h("label", { class: "field" }, h("span", {}, label), sel);
  }

  private toggle(label: string, value: boolean, set: (v: boolean) => void) {
    return h("label", { class: "toggle" },
      h("input", { type: "checkbox", checked: value, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }),
      label);
  }

  private windowSection(): HTMLElement[] {
    const T = astr(), w = this.s.window, out: HTMLElement[] = [];
    const seg = h("div", { class: "seg", role: "group" },
      h("button", { class: w.mode === "typed" ? "on" : "", onclick: () => { w.mode = "typed"; this.pickNote = null; this.changed(); this.build(); } }, T.typeIn),
    );
    if (this.deps.pickGlass) {
      seg.append(h("button", { class: w.mode === "model" ? "on" : "", onclick: () => void this.pick() }, T.pickModel));
    }
    out.push(seg);
    if (w.mode === "typed") {
      const row = h("div", { class: "seg", role: "group", style: "flex-wrap:wrap;margin:8px 0" });
      T.compass.forEach((name, i) => {
        const deg = i * 45;
        row.append(h("button", { class: Math.abs(((w.facing - deg + 540) % 360) - 180) < 0.5 ? "on" : "", title: `${deg}°`, onclick: () => { w.facing = deg; this.changed(); this.build(); } }, name));
      });
      out.push(h("div", { class: "field stack" }, h("span", {}, T.facing), row));
      out.push(this.num(T.degrees, () => w.facing, (v) => (w.facing = ((v % 360) + 360) % 360), { step: 5, min: 0, max: 360 }));
      out.push(this.num(T.width, () => w.width, (v) => (w.width = v), { min: 0.1 }));
      out.push(this.num(T.height, () => w.height, (v) => (w.height = v), { min: 0.1 }));
      out.push(this.num(T.sill, () => w.sill, (v) => (w.sill = v), { min: 0 }));
    } else if (w.model) {
      const m = w.model;
      out.push(h("p", { class: "muted small" }, fill(T.picked, { name: m.name }), " (", iso(fill(T.pickedSize, { w: r2(m.width), h: r2(m.height) })), ")"));
      if (m.fill < 0.95) out.push(h("p", { class: "warn", role: "note" }, T.notRect));
      out.push(this.toggle(T.flipOutside, w.flip, (v) => { w.flip = v; this.changed(); }));
      out.push(h("p", { class: "muted small" }, T.modelNorth));
    }
    if (this.pickNote) out.push(h("p", { class: "muted small" }, this.pickNote));
    return out;
  }

  private async pick() {
    const T = astr();
    try {
      const g = await this.deps.pickGlass?.();
      if (!g) { this.pickNote = T.pickNone; this.build(); return; }
      const fit = windowFromTriangles(g.triangles);
      const f = fit.frame;
      this.s.window.model = { name: g.name, origin: f.origin, u: f.u, v: f.v, n: f.n, width: f.width, height: f.height, fill: fit.fill };
      this.s.window.mode = "model";
      this.s.window.flip = false;
      this.pickNote = null;
      this.changed();
    } catch (e) {
      this.pickNote = e instanceof RangeError ? fill(T.invalid, { msg: localError(e.message, lang() === "ar") }) : String(e);
    }
    this.build();
  }

  private deviceSection(): HTMLElement[] {
    const T = astr(), d = this.s.devices, out: HTMLElement[] = [];
    out.push(this.select(T.device, d.kind, DEVICE_KINDS.map((k) => [k, T.kinds[k]] as [DeviceKind, string]), (v) => { d.kind = v; this.sizeNote = null; }, true));
    switch (d.kind) {
      case "overhang":
        out.push(this.num(T.depth, () => d.depth, (v) => (d.depth = v), { min: 0 }));
        break;
      case "fins":
        out.push(this.num(T.depth, () => d.depth, (v) => (d.depth = v), { min: 0 }));
        out.push(this.select(T.finSides, d.finSides, (["both", "left", "right"] as FinSides[]).map((k) => [k, T.sides[k]] as [FinSides, string]), (v) => (d.finSides = v)));
        break;
      case "eggcrate":
        out.push(this.num(T.overhangDepth, () => d.depth, (v) => (d.depth = v), { min: 0, after: () => this.updateFinReadout() }));
        out.push(h("p", { class: "muted small fin-readout" }, `${T.finDepth}: `, iso(r2(finDepthOf(this.s)))));
        break;
      case "louvresH":
      case "louvresV":
        out.push(this.num(T.bladeDepth, () => d.depth, (v) => (d.depth = v), { min: 0.01 }));
        // The frame changes the result, so it is explained here and not only under Advanced (review A6.4).
        out.push(h("p", { class: "muted small" }, T.louvreFrame));
        break;
      case "screen":
        out.push(this.num(T.standoff, () => d.standoff, (v) => (d.standoff = v), { min: 0.01 }));
        out.push(this.num(T.openness, () => d.openness, (v) => (d.openness = v), { scale: 100, step: 5, min: 0, max: 100 }));
        break;
    }
    return out;
  }

  private updateFinReadout() {
    const el = this.root?.querySelector(".fin-readout");
    if (el) el.textContent = `${astr().finDepth}: ${iso(r2(finDepthOf(this.s)))}`;
  }

  private goalSection(): HTMLElement[] {
    const T = astr(), c = this.s.periods.cutoff;
    this.sizeMsgEl = h("p", { class: "muted small", role: "status" });
    this.showSizeNote();
    const btn = h("button", { class: "btn primary wide", onclick: () => void this.sizeIt(btn as HTMLButtonElement) }, T.sizeIt);
    return [
      h("p", {}, T.goalCutoff),
      h("p", { class: "muted small" }, `${T.cutoffPeriod}: ${periodText(T, c)}`),
      h("p", { class: "muted small" }, fill(T.goalTolerance, { pct: iso(`${Math.round(this.s.goal.maxSunlit * 1000) / 10} %`) })),
      btn,
      this.sizeMsgEl,
    ];
  }

  private showSizeNote() {
    if (!this.sizeMsgEl) return;
    clear(this.sizeMsgEl);
    const note = this.sizeNote?.(astr());
    this.sizeMsgEl.className = note?.warn ? "warn" : "muted small";
    if (note) this.sizeMsgEl.textContent = note.text;
  }

  private async sizeIt(btn: HTMLButtonElement) {
    const T = astr();
    if (!isSizable(this.s.devices.kind)) { this.sizeNote = (L) => ({ text: L.nothingToSize, warn: false }); this.showSizeNote(); return; }
    btn.disabled = true;
    btn.textContent = T.working;
    const asked = cloneSettings(this.s);
    const askedJson = JSON.stringify(asked);
    try {
      const out = await this.sizer.run({ op: "size", settings: asked, base: this.deps.site() });
      if (this.disposed) return;
      // Edited while sizing ran (review A5): the result belongs to the old design. Keep the
      // user's edits and say the sized value was not applied.
      if (JSON.stringify(this.s) !== askedJson) {
        this.sizeNote = (L) => ({ text: L.sizeDiscarded, warn: true });
      } else {
        // Not met: keep the user's design instead of jumping to the largest size tried.
        if (out.result?.met) {
          this.s = out.settings;
          this.deps.onEdit?.();
        }
        const frame = frameOf(asked);
        this.sizeNote = (L) => sizeMessage(L, out, asked.devices.kind, frame, asked.periods.cutoff.timeBase);
      }
    } catch (e) {
      if (e instanceof CancelledError || this.disposed) return;
      this.sizeNote = (L) => ({ text: e instanceof RangeError ? fill(L.invalid, { msg: localError(e.message, L === AR) }) : String(e), warn: true });
    }
    const note = this.sizeNote;
    this.build();
    this.sizeNote = note;
    this.showSizeNote();
  }

  private advancedSection(): HTMLElement {
    const T = astr(), d = this.s.devices, th = this.s.thresholds, c = this.s.periods.cutoff, out: HTMLElement[] = [];
    const k = d.kind;
    const n = (label: string, key: keyof typeof d, o: { min?: number; max?: number; step?: number } = {}) =>
      out.push(this.num(label, () => d[key] as number, (v) => ((d as any)[key] = v), o));
    if (k === "overhang" || k === "eggcrate") { n(T.gap, "gap", { min: 0 }); n(T.extLeft, "extLeft", { min: 0 }); n(T.extRight, "extRight", { min: 0 }); n(T.tilt, "tilt", { step: 5, min: 0, max: 80 }); }
    if (k === "fins" || k === "eggcrate") {
      // The egg-crate's overhang gap and fin gap are independent (review nit).
      n(T.gapFins, "gapFins", { min: 0 });
      n(T.extAbove, "extAbove", { min: 0 }); n(T.extBelow, "extBelow", { min: 0 }); n(T.angle, "angle", { step: 5, min: -80, max: 80 });
    }
    if (k === "eggcrate") n(T.finRatio, "finRatio", { min: 0.05, step: 0.05 });
    if (k === "louvresH" || k === "louvresV") {
      n(T.count, "count", { min: k === "louvresV" ? 2 : 1, max: MAX_BLADES, step: 1 });
      n(T.standoff, "standoff", { min: 0 });
      n(T.tilt, "tilt", { step: 5, min: -80, max: 80 });
      n(T.ext, k === "louvresH" ? "extLeft" : "extAbove", { min: 0 });
    }
    if (k === "screen") { n(T.extAbove, "extAbove", { min: 0 }); n(T.extBelow, "extBelow", { min: 0 }); n(T.extSides, "extLeft", { min: 0 }); }
    n(T.thickness, "thickness", { min: 0, step: 0.01 });
    n(T.reveal, "reveal", { min: 0 });

    const monthOpts = T.months.map((m, i) => [i + 1, m] as [number, string]);
    const dateRow = (label: string, p: typeof c, dk: "startDay" | "endDay", mk: "startMonth" | "endMonth") =>
      h("div", { class: "field" }, h("span", {}, label), h("span", { class: "pair" },
        h("input", { type: "number", class: "num", dir: "ltr", min: "1", max: "31", value: String(p[dk]), oninput: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) { p[dk] = v; this.changed(); } } }),
        h("select", { class: "num", onchange: (e: Event) => { p[mk] = Number((e.target as HTMLSelectElement).value); this.changed(); } },
          ...monthOpts.map(([v, text]) => h("option", { value: String(v), selected: v === p[mk] }, text)))));
    const hourRow = (p: typeof c) =>
      h("div", { class: "field" }, h("span", {}, T.hours), h("span", { class: "pair" },
        h("input", { type: "number", class: "num", dir: "ltr", min: "0", max: "24", step: "0.5", value: String(p.startHour), oninput: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) { p.startHour = v; this.changed(); } } }),
        "–",
        h("input", { type: "number", class: "num", dir: "ltr", min: "0", max: "24", step: "0.5", value: String(p.endHour), oninput: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) { p.endHour = v; this.changed(); } } })));
    const wp = this.s.periods.winter;
    out.push(
      h("h3", {}, T.cutoffPeriod),
      dateRow(T.from, c, "startDay", "startMonth"),
      dateRow(T.to, c, "endDay", "endMonth"),
      hourRow(c),
      this.select("", c.timeBase ?? "solar", [["solar", T.timeSolar], ["clock", T.timeClock]], (v) => (c.timeBase = v as "solar" | "clock"), true),
      h("h3", {}, T.winterPeriod),
      dateRow(T.from, wp, "startDay", "startMonth"),
      dateRow(T.to, wp, "endDay", "endMonth"),
      hourRow(wp),
      h("h3", {}, T.benefit),
      this.toggle(T.benefit, th.showBenefit, (v) => { th.showBenefit = v; this.changed(); }),
      this.num(T.benefitHot, () => th.hot, (v) => (th.hot = v), { step: 1 }),
      this.num(T.benefitCool, () => th.cool, (v) => (th.cool = v), { step: 1 }),
      this.num(T.benefitCu, () => th.cu, (v) => (th.cu = Math.max(1, Math.round(v))), { step: 1, min: 1, max: 60 }),
      this.num(T.benefitCv, () => th.cv, (v) => (th.cv = Math.max(1, Math.round(v))), { step: 1, min: 1, max: 60 }),
    );
    return h("details", { class: "shading-advanced", open: this.advancedOpen, ontoggle: (e: Event) => { this.advancedOpen = (e.target as HTMLDetailsElement).open; } },
      h("summary", {}, T.advanced), ...out);
  }

  private advancedOpen = false;

  private exportSection(): HTMLElement[] {
    const T = astr(), d = this.deps, row = h("div", { class: "row-buttons" });
    if (d.rhino && d.save) row.append(h("button", { class: "btn", onclick: () => void this.exportFile("3dm") }, T.exportRhino));
    if (d.save) row.append(h("button", { class: "btn", onclick: () => void this.exportFile("ifc") }, T.exportIfc));
    const note = h("p", { class: "muted small export-note", role: "status" });
    if (this.exportNote) { note.textContent = this.exportNote.text; if (this.exportNote.err) note.className = "error"; }
    return row.childElementCount ? [row, note] : [];
  }

  private async exportFile(kind: "3dm" | "ifc") {
    const T = astr();
    try {
      const sets = this.deviceSets();
      const base = this.deps.site();
      const name = `noor-shading-${["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][Math.round(trueFacing(this.s, base) / 45) % 8]}.${kind}`;
      // A model window lives in Noor's world axes: map it back to the imported file's axes and
      // position (metres). A typed-in window is not in any file: it is written in true-north axes.
      const model = this.s.window.mode === "model";
      const toFile = model ? this.deps.toFile : undefined;
      const geo = { northDeg: siteOf(this.s, base).northDeg ?? 0, lat: base.lat, lon: base.lon };
      let saved: string | null | void;
      if (kind === "3dm") {
        const rhino = await this.deps.rhino!();
        saved = await this.deps.save!(name, devicesTo3dm(rhino, sets, toFile, geo), "3dm");
      } else {
        saved = await this.deps.save!(name, devicesToIfc(sets, { fileName: name, toFile, geo }), "ifc");
      }
      if (saved === null) return; // cancelled in the save dialog: nothing to report
      const turned = !!(toFile && toFile.upTurned);
      this.exportNote = { text: fill(T.exportDone, { file: saved || name }) + (turned ? ` ${T.exportTurnedUp}` : ""), err: false };
    } catch (e) {
      const msg = e instanceof Error ? (e instanceof RangeError ? localError(e.message, lang() === "ar") : e.message) : String(e);
      this.exportNote = { text: fill(T.exportFailed, { msg }), err: true };
    }
    const el = this.root?.querySelector(".export-note");
    if (el) { el.textContent = this.exportNote.text; el.className = this.exportNote.err ? "error" : "muted small export-note"; }
  }

  private deviceSets(): DeviceSet[] {
    return [{ name: "Noor window", frame: frameOf(this.s), elements: elementsOf(this.s) }];
  }

  // ---------------------------------------------------------------- results

  private schedule(ms = DEBOUNCE_MS) {
    if (this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    const id = ++this.run;
    this.timer = setTimeout(() => { this.timer = null; void this.update(id); }, ms);
  }

  private climate() {
    return (this.climateP ??= this.deps.climate());
  }

  private async update(id: number) {
    const el = this.resultsEl;
    if (!el || this.disposed) return;
    const T = astr();
    const stale = () => id !== this.run || this.disposed || el !== this.resultsEl;
    try {
      const s = cloneSettings(this.s);
      // Cheap checks on the UI thread: bad values show at once, and the preview follows the edit.
      const frame = frameOf(s), elements = elementsOf(s);
      this.sendPreview(frame, elements);
      el.replaceChildren(h("p", { class: "muted small" }, T.working));
      let climate: Awaited<ReturnType<ShadingDeps["climate"]>> | null = null;
      try { climate = await this.climate(); } catch { climate = null; this.climateP = null; }
      if (stale()) return;
      const res = await this.updater.run({
        op: "update", settings: s, base: this.deps.site(), climate: climate && { dni: climate.dni, dryBulb: climate.dryBulb }, chartSize: 420,
        labels: {
          compass: [T.compass[0], T.compass[2], T.compass[4], T.compass[6]],
          title: fill(T.chartTitle, { facing: T.facingNames[Math.round(trueFacing(s, this.deps.site()) / 45) % 8], device: T.kinds[s.devices.kind] }),
          legendShaded: T.legendShaded, legendSunlit: T.legendSunlit, legendBehind: T.legendBehind, months: [...T.months],
        },
      });
      if (stale()) return;
      el.replaceChildren(...this.resultNodes(res, climate !== null));
    } catch (e) {
      if (e instanceof CancelledError || stale()) return;
      const msg = e instanceof RangeError ? localError(e.message, lang() === "ar") : e instanceof Error ? e.message : String(e);
      el.replaceChildren(h("p", { class: "error", role: "alert" }, fill(T.invalid, { msg })));
    }
  }

  private sendPreview(frame: ReturnType<typeof frameOf>, elements: Element[]) {
    if (!this.deps.preview) return;
    this.deps.preview(elements.map((e, i) => ({
      name: `${e.kind} ${i + 1}`,
      corners: elementBox(frame, e) as [number, number, number][],
      quads: BOX_QUADS.map((q) => [...q]),
    })));
  }

  private resultNodes(res: UpdateResult, hasClimate: boolean): HTMLElement[] {
    const T = astr(), s = this.s, out: HTMLElement[] = [];
    const big = (label: string, value: string) => h("tr", {}, h("th", {}, label), h("td", {}, value));
    const cutoff: CutoffCheck = res.cutoff, summary = res.summary;
    const noSun = cutoff.front === 0;
    const met = cutoff.worst <= s.goal.maxSunlit;
    const rows: HTMLElement[] = [];
    if (summary) {
      rows.push(big(`${T.summerBlocked} (${periodText(T, s.periods.cutoff)})`, summary.summerBlocked == null ? T.noBeam : pctIso(summary.summerBlocked)));
      rows.push(big(T.winterKept, summary.winterKept == null ? T.noBeam : pctIso(summary.winterKept)));
    }
    rows.push(big(T.cutoffMet, noSun ? T.noSunFront : met ? T.met : T.notMetShort));
    out.push(h("table", { class: "kv" }, ...rows));
    if (!noSun && !met && cutoff.worstSample) {
      out.push(h("p", { class: "muted small" }, fill(T.worst, { when: whenText(T, cutoff.worstSample, s.periods.cutoff.timeBase), pct: pctIso(cutoff.worst) })));
    }
    if (!hasClimate) out.push(h("p", { class: "warn", role: "note" }, T.noClimate));
    out.push(h("p", { class: "muted small" }, T.directOnly));
    if (s.devices.kind === "screen") out.push(h("p", { class: "muted small" }, fill(T.opennessNote, { pct: pctIso(s.devices.openness) })));
    // The SVG is our own generated string (labels are escaped in chart.ts), so innerHTML is safe here.
    out.push(h("div", { class: "shading-chart", dir: "ltr", style: "max-width:100%", innerHTML: res.chartSvg.replace(/ width="\d+" height="\d+"/, ' width="100%"') }));
    if (res.benefit) out.push(this.benefitNode(res.benefit));
    return out;
  }

  /**
   * One grid per candidate plane, drawn as the note says (review should-fix 4):
   * head plane seen from above with the wall at the bottom (the observer faces out, so local +x,
   * "right seen from outside", runs to the LEFT); jamb planes seen from the middle of the window
   * (left jamb: wall on the left; right jamb: wall on the right); the screen plane seen from
   * outside (+x to the right).
   */
  private benefitNode(b: BenefitView): HTMLElement {
    const T = astr();
    const nodes: HTMLElement[] = [h("h3", {}, T.benefit)];
    if (!(b.totalHot > 0)) nodes.push(h("p", { class: "muted small" }, T.benefitNoHot));
    let max = 0;
    for (const p of b.planes) for (const v of p.net) max = Math.max(max, Math.abs(v));
    for (const { plane, net } of b.planes) {
      const cw = 14, ch = 14, W = b.cu * cw, H = b.cv * ch;
      const cells: string[] = [];
      for (let j = 0; j < b.cv; j++) for (let i = 0; i < b.cu; i++) {
        const v = max > 0 ? net[j * b.cu + i] / max : 0;
        const a = Math.abs(v) < 0.05 ? 0 : Math.min(1, Math.abs(v));
        // Row 0 is at the wall (head, jambs) or at the bottom (front): drawn at the bottom / left.
        const col = plane.where === "head" || plane.where === "right" ? b.cu - 1 - i : i;
        const x = col * cw, y = H - (j + 1) * ch;
        cells.push(`<rect x="${x}" y="${y}" width="${cw}" height="${ch}" fill="${v > 0 ? KEEP : REMOVE}" fill-opacity="${a.toFixed(2)}" stroke="currentColor" stroke-opacity="0.3" stroke-width="0.3"/>`);
      }
      // Jamb planes: columns run outward from the wall (a->b), rows up (a->d).
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${cells.join("")}</svg>`;
      const q = plane.quad;
      const len = (a: Vec3, c: Vec3) => Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
      const size = iso(`${r2(len(q[0], q[1]))} × ${r2(len(q[0], q[3]))} ${T.unitM}`);
      nodes.push(h("div", { dir: "ltr", innerHTML: svg }), h("p", { class: "muted small" }, fill(T.benefitWhere[plane.where], { size })));
    }
    nodes.push(h("p", { class: "muted small" },
      h("span", { style: `color:${KEEP}` }, "■ "), T.benefitKeep, "  ",
      h("span", { style: `color:${REMOVE}` }, "■ "), T.benefitRemove));
    if (b.totalHot > 0) nodes.push(h("p", { class: b.missHot / b.totalHot > 0.25 ? "warn" : "muted small" }, fill(T.benefitMiss, { pct: pctIso(b.missHot / b.totalHot) })));
    nodes.push(h("p", { class: "muted small" }, T.benefitNote));
    return h("div", { class: "shading-benefit" }, ...nodes);
  }
}
