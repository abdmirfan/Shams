/**
 * Shading device designer panel (architect tools).
 *
 * Layout: window (typed in or picked from the model) -> device type and its
 * few parameters -> goal ("Size it") -> results (three headline numbers, the
 * sun-path chart with the shading mask, optional "where shade helps" grid) ->
 * export buttons; everything else sits in a collapsible "Advanced" section.
 *
 * The maths is in settings.ts and the other files of this folder; this file
 * only draws and wires it. The panel never throws on bad input: RangeErrors
 * from the core are shown inline. Heavy parts run after a ~150 ms debounce and
 * yield to the browser between steps, and a newer change makes an older run
 * drop its result.
 *
 * deps keeps the panel independent of the app: the host gives it the site,
 * the climate, a glass picker, a 3D preview hook, file saving and rhino3dm.
 */
import { clear, h } from "../../ui/dom";
import { onLang } from "../../i18n";
import { onTheme, theme } from "../../theme";
import { fromDayOfYear, hhmm } from "../../solar/time";
import { astr, fill } from "../i18n";
import { windowFromTriangles, toLocalDir, type Vec3 } from "./frame";
import { coverageLocal } from "./coverage";
import { cutoffSamples, checkCutoff, type CutoffCheck } from "./period";
import { designSummary, type DesignSummary } from "./summary";
import { shadingMask } from "./mask";
import { shadingChartSvg } from "./chart";
import { shadeBenefit, type BenefitResult } from "./benefit";
import { BOX_QUADS, devicesTo3dm, elementBox, type DeviceSet } from "./export3dm";
import { devicesToIfc } from "./exportIfc";
import type { Element } from "./devices";
import {
  DEVICE_KINDS, MAX_SIZE, benefitQuad, cloneSettings, defaultSettings, elementsOf, finDepthOf, frameOf, isSizable,
  normalizeSettings, siteOf, sizeDevice, trueFacing, type DeviceKind, type FinSides, type ShadingSettings,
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
  /** Maps a Noor world point (metres) to the imported file's axes, still in metres (default identity). */
  toFile?: (p: Vec3) => Vec3;
  /** Called when the user changes the design (the host marks the project dirty). */
  onEdit?: () => void;
}

const DEBOUNCE_MS = 150;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const r2 = (v: number) => (Math.round(v * 100) / 100).toString();
const KEEP = "#d62828", REMOVE = "#2b6cb0";

/** "87 %" kept as one left-to-right run inside Arabic text (RTL rule: bidi-isolate number + unit). */
const pctIso = (f: number) => `\u2066${Math.round(f * 100)} %\u2069`;

export class ShadingDesignerPanel {
  private s: ShadingSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private resultsEl: HTMLElement | null = null;
  private sizeMsgEl: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private run = 0;
  private disposed = false;
  private hooked = false;
  private climateP: ReturnType<ShadingDeps["climate"]> | null = null;
  private sizeNote: { text: string; warn: boolean } | null = null;
  private pickNote: string | null = null;
  private exportNote: { text: string; err: boolean } | null = null;

  constructor(private deps: ShadingDeps) {}

  // ---------------------------------------------------------------- public

  getSettings(): ShadingSettings {
    return cloneSettings(this.s);
  }

  applySettings(s: ShadingSettings) {
    this.s = normalizeSettings(s);
    this.sizeNote = null;
    if (this.root) this.build();
  }

  /** The site or climate changed: recalculate. */
  refresh() {
    this.climateP = null;
    this.schedule();
  }

  /** Builds the panel into el and keeps it in step with the language and theme. */
  renderPanel(el: HTMLElement) {
    this.root = el;
    this.disposed = false;
    if (!this.hooked) {
      this.hooked = true;
      const again = () => { if (!this.disposed && this.root) this.build(); };
      onLang(again);
      onTheme(() => { if (!this.disposed && this.resultsEl) this.schedule(); });
    }
    this.build();
  }

  /** Panel closed: stop work and clear the 3D preview. */
  dispose() {
    this.disposed = true;
    this.run++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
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
      out.push(h("p", { class: "muted small" }, fill(T.picked, { name: m.name }), ` (${r2(m.width)} x ${r2(m.height)} m)`));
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
      this.pickNote = e instanceof RangeError ? fill(T.invalid, { msg: e.message }) : String(e);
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
        out.push(h("p", { class: "muted small fin-readout" }, `${T.finDepth}: ${r2(finDepthOf(this.s))}`));
        break;
      case "louvresH":
      case "louvresV":
        out.push(this.num(T.bladeDepth, () => d.depth, (v) => (d.depth = v), { min: 0.01 }));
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
    if (el) el.textContent = `${astr().finDepth}: ${r2(finDepthOf(this.s))}`;
  }

  private goalSection(): HTMLElement[] {
    const T = astr(), c = this.s.periods.cutoff;
    this.sizeMsgEl = h("p", { class: "muted small", role: "status" });
    this.showSizeNote();
    const btn = h("button", { class: "btn primary wide", onclick: () => void this.sizeIt(btn as HTMLButtonElement) }, T.sizeIt);
    const period = `${c.startDay} ${T.months[c.startMonth - 1]} – ${c.endDay} ${T.months[c.endMonth - 1]}, ${hhmm(c.startHour)}–${hhmm(c.endHour)} ${c.timeBase === "clock" ? T.timeClock : T.timeSolar}`;
    return [
      h("p", {}, T.goalCutoff),
      h("p", { class: "muted small" }, `${T.cutoffPeriod}: `, h("bdi", { dir: "ltr" }, period)),
      btn,
      this.sizeMsgEl,
    ];
  }

  private showSizeNote() {
    if (!this.sizeMsgEl) return;
    clear(this.sizeMsgEl);
    this.sizeMsgEl.className = this.sizeNote?.warn ? "warn" : "muted small";
    if (this.sizeNote) this.sizeMsgEl.textContent = this.sizeNote.text;
  }

  private async sizeIt(btn: HTMLButtonElement) {
    const T = astr();
    if (!isSizable(this.s.devices.kind)) { this.sizeNote = { text: T.nothingToSize, warn: false }; this.showSizeNote(); return; }
    btn.disabled = true;
    btn.textContent = T.working;
    await tick();
    try {
      const out = sizeDevice(this.s, this.deps.site());
      const r = out.result!;
      // Not met: keep the user's design instead of jumping to the largest size tried.
      if (r.met) this.s = out.settings;
      if (!r.met) this.sizeNote = { text: fill(T.notMet, { max: MAX_SIZE }), warn: true };
      else if (this.s.devices.kind === "eggcrate") this.sizeNote = { text: fill(T.sizedEgg, { depth: r2(this.s.devices.depth), fin: r2(finDepthOf(this.s)) }), warn: false };
      else this.sizeNote = { text: fill(T.sized, { depth: r2(this.s.devices.depth) }), warn: false };
    } catch (e) {
      this.sizeNote = { text: e instanceof RangeError ? fill(T.invalid, { msg: e.message }) : String(e), warn: true };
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
      if (k === "fins") n(T.gap, "gap", { min: 0 });
      n(T.extAbove, "extAbove", { min: 0 }); n(T.extBelow, "extBelow", { min: 0 }); n(T.angle, "angle", { step: 5, min: -80, max: 80 });
    }
    if (k === "eggcrate") n(T.finRatio, "finRatio", { min: 0.05, step: 0.05 });
    if (k === "louvresH" || k === "louvresV") {
      n(T.count, "count", { min: k === "louvresV" ? 2 : 1, step: 1 });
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
      const toFile = this.deps.toFile;
      let saved: string | null | void;
      if (kind === "3dm") {
        const rhino = await this.deps.rhino!();
        saved = await this.deps.save!(name, devicesTo3dm(rhino, sets, toFile), "3dm");
      } else {
        saved = await this.deps.save!(name, devicesToIfc(sets, { fileName: name, toFile }), "ifc");
      }
      if (saved === null) return; // cancelled in the save dialog: nothing to report
      this.exportNote = { text: fill(T.exportDone, { file: saved || name }), err: false };
    } catch (e) {
      this.exportNote = { text: fill(T.exportFailed, { msg: e instanceof Error ? e.message : String(e) }), err: true };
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
      const s = this.s;
      const frame = frameOf(s), elements = elementsOf(s);
      const site = siteOf(s, this.deps.site());
      this.sendPreview(frame, elements);
      el.replaceChildren(h("p", { class: "muted small" }, T.working));
      await tick();
      if (stale()) return;

      let summary: DesignSummary | null = null, cutoff: CutoffCheck | null = null, climate: Awaited<ReturnType<ShadingDeps["climate"]>> | null = null;
      try { climate = await this.climate(); } catch { climate = null; this.climateP = null; }
      if (stale()) return;
      if (climate) { summary = designSummary(frame, elements, site, climate.dni, s.periods.cutoff, s.periods.winter); cutoff = summary.cutoff; }
      else cutoff = checkCutoff(frame, elements, cutoffSamples(site, s.periods.cutoff));
      await tick();
      if (stale()) return;

      // Chart dots: every 30 min on every 7th day is enough to read the pattern (the check itself uses every sample).
      const samples = cutoffSamples(site, { ...s.periods.cutoff, stepMinutes: 30 }).filter((x) => Math.floor(x.hoy / 24) % 7 === 0).map((sample) => ({
        sample, sunlit: coverageLocal(elements, toLocalDir(frame, sample.vec), frame.width, frame.height).sunlit,
      }));
      const mask = shadingMask(frame, elements, 2, site.northDeg ?? 0);
      await tick();
      if (stale()) return;

      let benefit: BenefitResult | null = null;
      if (s.thresholds.showBenefit && climate) {
        benefit = shadeBenefit(frame, site, climate.dni, climate.dryBulb, { quad: benefitQuad(s), cu: s.thresholds.cu, cv: s.thresholds.cv, hot: s.thresholds.hot, cool: s.thresholds.cool });
        await tick();
        if (stale()) return;
      }
      el.replaceChildren(...this.resultNodes(summary, cutoff, climate !== null, samples, mask, benefit));
    } catch (e) {
      if (stale()) return;
      el.replaceChildren(h("p", { class: "error", role: "alert" }, e instanceof RangeError ? fill(T.invalid, { msg: e.message }) : fill(T.invalid, { msg: String(e) })));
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

  private resultNodes(summary: DesignSummary | null, cutoff: CutoffCheck, hasClimate: boolean, samples: { sample: any; sunlit: number }[], mask: ReturnType<typeof shadingMask>, benefit: BenefitResult | null): HTMLElement[] {
    const T = astr(), s = this.s, out: HTMLElement[] = [];
    const big = (label: string, value: string) => h("tr", {}, h("th", {}, label), h("td", {}, h("bdi", { dir: "ltr" }, value)));
    const met = cutoff.worst <= s.goal.maxSunlit;
    const rows: HTMLElement[] = [];
    if (summary) {
      rows.push(big(T.summerBlocked, pctIso(summary.summer.blocked)));
      rows.push(big(T.winterKept, pctIso(summary.winterKept)));
    }
    rows.push(big(T.cutoffMet, met ? T.met : T.notMetShort));
    out.push(h("table", { class: "kv" }, ...rows));
    if (cutoff.front === 0) out.push(h("p", { class: "muted small" }, T.noSunFront));
    else if (!met && cutoff.worstSample) {
      const doy = Math.floor(cutoff.worstSample.hoy / 24), md = fromDayOfYear(doy);
      const when = `${md.day} ${T.months[md.month - 1]} ${hhmm(cutoff.worstSample.hoy - doy * 24)}`;
      out.push(h("p", { class: "muted small" }, fill(T.worst, { when: `\u2066${when}\u2069`, pct: pctIso(cutoff.worst) })));
    }
    if (!hasClimate) out.push(h("p", { class: "warn", role: "note" }, T.noClimate));
    out.push(h("p", { class: "muted small" }, T.directOnly));
    if (s.devices.kind === "screen") out.push(h("p", { class: "muted small" }, fill(T.opennessNote, { pct: pctIso(s.devices.openness) })));

    const base = this.deps.site();
    const site = siteOf(s, base);
    const facing = trueFacing(s, base);
    const svg = shadingChartSvg(site, mask, {
      compass: [T.compass[0], T.compass[2], T.compass[4], T.compass[6]],
      title: fill(T.chartTitle, { facing: T.facingNames[Math.round(facing / 45) % 8], device: T.kinds[s.devices.kind] }),
      legendShaded: T.legendShaded, legendSunlit: T.legendSunlit, legendBehind: T.legendBehind, months: [...T.months],
    }, { samples, facing, dark: theme() === "dark", size: 420 });
    // The SVG is our own generated string (labels are escaped in chart.ts), so innerHTML is safe here.
    out.push(h("div", { class: "shading-chart", dir: "ltr", style: "max-width:100%", innerHTML: svg.replace(/ width="\d+" height="\d+"/, ' width="100%"') }));

    if (benefit) out.push(this.benefitNode(benefit));
    return out;
  }

  private benefitNode(b: BenefitResult): HTMLElement {
    const T = astr(), q = benefitQuad(this.s);
    let max = 0;
    for (const v of b.net) max = Math.max(max, Math.abs(v));
    const cw = 14, ch = 14, W = b.cu * cw, H = b.cv * ch;
    const cells: string[] = [];
    for (let j = 0; j < b.cv; j++) for (let i = 0; i < b.cu; i++) {
      const v = max > 0 ? b.net[j * b.cu + i] / max : 0;
      const a = Math.abs(v) < 0.05 ? 0 : Math.min(1, Math.abs(v));
      // Row 0 is next to the wall: drawn at the bottom, as in the note.
      cells.push(`<rect x="${i * cw}" y="${H - (j + 1) * ch}" width="${cw}" height="${ch}" fill="${v > 0 ? KEEP : REMOVE}" fill-opacity="${a.toFixed(2)}" stroke="#999" stroke-width="0.3"/>`);
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${theme() === "dark" ? "#2a2c31" : "#fff"}"/>${cells.join("")}</svg>`;
    return h("div", { class: "shading-benefit" },
      h("h3", {}, T.benefit),
      h("div", { dir: "ltr", innerHTML: svg }),
      h("p", { class: "muted small" },
        h("span", { style: `color:${KEEP}` }, "■ "), T.benefitKeep, "  ",
        h("span", { style: `color:${REMOVE}` }, "■ "), T.benefitRemove),
      h("p", { class: "muted small" }, fill(T.benefitPlane, { w: r2(q[1][0] - q[0][0]), d: r2(q[2][1]) })),
      h("p", { class: "muted small" }, T.benefitNote));
  }
}
