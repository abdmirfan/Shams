/**
 * Code-pack panel (tab "reports"): pick the project's packs, building type, pack options and the
 * constructions checked; show the ASHRAE 169 zone and every applicable requirement with code,
 * edition, clause, provenance status, Noor's value and a scoped verdict (DESIGN.md §8).
 * All work is small (≤ ~100 rows, one pass over 8760 temperatures): nothing is chunked.
 */
import { keepScroll } from "../keepscroll";
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { climateLabelFor } from "../../climate/epw";
import { getConstruction, getMaterial } from "../../materials/library";
import { activePacks, defaultCodePackSettings, normalizeCodePackSettings, optionValue, setActiveSettings, setActiveZone, type CodePackSettings } from "./active";
import { packTextsHidden, todayIso } from "./applies";
import { CHOOSABLE, choicesFor, constructionFor, evaluatePack, type PackReport, type RowResult } from "./envelope";
import { statusCounts } from "./format";
import { kstr } from "./refs";
import { DEFAULT_PACK, registry } from "./registry";
import { fill, isoFor, type KStrings } from "./strings";
import { HAS_VALUE, type CodePack } from "./types";
import { ashrae169Zone, type ZoneResult } from "./zones";

export interface PackClimate { dryBulb: ArrayLike<number>; rain: ArrayLike<number> | null; lat: number; label: string }

export interface CodePackDeps {
  climate(): Promise<PackClimate>;
  climateKey?(): string;
  onEdit?(): void;
  today?(): string;
}

const loc = (b: { en: string; ar: string }) => (lang() === "ar" ? b.ar : b.en);
/** LTR isolate in Arabic only, and not around Arabic text (strings.ts isoFor). */
const iso = (s: string) => isoFor(lang())(s);
const num = (x: number) => (Math.abs(x) >= 10 ? String(Math.round(x)) : String(+x.toPrecision(3)));

export class CodePackPanel {
  private s: CodePackSettings = defaultCodePackSettings();
  private root: HTMLElement | null = null;
  private out: HTMLElement | null = null;
  private zoneEl: HTMLElement | null = null;
  private zone: { key: string; z: ZoneResult | null; label: string; error?: string } | null = null;
  private zoneRun = 0;
  private disposed = false;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(); };
  /** Last evaluation (tests, export). */
  last: PackReport[] = [];

  constructor(private deps: CodePackDeps) {}

  getSettings(): CodePackSettings { return structuredClone(this.s); }
  applySettings(s: unknown) {
    this.s = normalizeCodePackSettings(s);
    setActiveSettings(this.s); // stores a copy: later edits to this.s cannot alias it
    if (this.root) this.build();
  }
  refresh() { this.zone = null; if (this.root) this.build(); }
  setActive(on: boolean) { if (on && this.root && this.zone && this.zone.key !== (this.deps.climateKey?.() ?? "")) this.refresh(); }

  renderPanel(el: HTMLElement) {
    this.root = el;
    this.disposed = false;
    if (!this.langSet) this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
    this.build();
  }

  dispose() {
    this.disposed = true;
    this.zoneRun++;
    this.langSet?.delete(this.langFn);
    this.langSet = null;
  }

  /** A user edit: applied to a copy, so the active store sees the change (and wakes its listeners). */
  private edit(f: (s: CodePackSettings) => void) {
    const next = structuredClone(this.s);
    f(next);
    this.s = normalizeCodePackSettings(next);
    setActiveSettings(this.s);
    this.deps.onEdit?.();
    this.build();
  }

  private build() { keepScroll(this.root, () => this.rebuild()); }

  private rebuild() {
    const root = this.root;
    if (!root) return;
    const T = kstr();
    const reg = registry();
    clear(root);
    const field = (label: string, control: HTMLElement) => h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, label), control);
    const sel = (opts: { id: string; label: string }[], value: string, on: (v: string) => void, role: string) =>
      h("select", { style: "width:100%;min-width:0", "data-role": role, onchange: (e: Event) => on((e.target as HTMLSelectElement).value) },
        ...opts.map((o) => h("option", { value: o.id, selected: o.id === value }, o.label)));
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      field(T.primary, sel(reg.packs.map((p) => ({ id: p.id, label: `${loc(p.name)} ${iso(p.packVersion)}` })), this.s.pack, (v) => this.edit((s) => { s.pack = v; s.extras = s.extras.filter((x) => x !== v); }), "primary")),
    );
    const others = reg.packs.filter((p) => p.id !== DEFAULT_PACK && p.id !== this.s.pack);
    root.append(h("fieldset", { class: "small", "data-role": "extras", style: "border:none;padding:0;margin:4px 0" }, h("legend", {}, T.extras),
      ...others.map((p) => h("label", { class: "toggle small", style: "display:block" },
        h("input", { type: "checkbox", value: p.id, checked: this.s.extras.includes(p.id), onchange: (e: Event) => this.edit((s) => { const on = (e.target as HTMLInputElement).checked; s.extras = on ? [...s.extras, p.id] : s.extras.filter((x) => x !== p.id); }) }),
        h("span", {}, loc(p.name))))));
    root.append(field(T.buildingType, sel((["nonDwelling", "dwelling"] as const).map((b) => ({ id: b, label: T.buildingTypes[b] })), this.s.buildingType, (v) => this.edit((s) => { s.buildingType = v as CodePackSettings["buildingType"]; }), "building-type")));
    for (const p of activePacks(this.s)) for (const o of p.options ?? []) {
      root.append(field(`${loc(p.name)}: ${loc(o.label)}`, sel(o.values.map((v) => ({ id: v.id, label: loc(v.label) })), optionValue(p, o.id, this.s) ?? o.default, (v) => this.edit((s) => { (s.options[p.id] ??= {})[o.id] = v; }), `option-${p.id}-${o.id}`)));
    }
    const cons = h("details", { class: "small", "data-role": "constructions" }, h("summary", {}, T.constructionsTitle), h("p", { class: "muted small" }, T.constructionsHint));
    for (const e of CHOOSABLE) {
      cons.append(field(T.elements[e], sel(choicesFor(e).map((c) => ({ id: c.id, label: loc(c.names) })), constructionFor(e, this.s.constructions)!, (v) => this.edit((s) => { s.constructions[e] = v; }), `construction-${e}`)));
    }
    root.append(cons);
    for (const r of reg.rejected) root.append(h("p", { class: "warn", role: "alert" }, fill(T.rejected, { id: r.id })));
    this.zoneEl = h("div", { "data-role": "zone", role: "status" });
    this.out = h("div", { class: "codepack-results", role: "status", "aria-live": "polite" });
    root.append(h("h3", {}, T.zoneTitle), this.zoneEl, this.out, h("p", { class: "muted small", "data-role": "footer" }, T.footer));
    this.drawZone(T);
    this.drawResults(T);
    void this.loadZone();
  }

  /** Reads the climate once per site and release and resolves the zone; redraws when done. */
  async loadZone() {
    const key = this.deps.climateKey?.() ?? "";
    if (this.zone && this.zone.key === key) return;
    const my = ++this.zoneRun;
    try {
      const c = await this.deps.climate();
      if (my !== this.zoneRun || this.disposed) return;
      this.zone = { key, z: ashrae169Zone(c.dryBulb, c.rain, c.lat), label: c.label };
      setActiveZone(this.zone.z);
    } catch (e) {
      if (my !== this.zoneRun || this.disposed) return;
      this.zone = { key, z: null, label: "", error: e instanceof Error ? e.message : String(e) };
      setActiveZone(null);
    }
    const T = kstr();
    this.drawZone(T);
    this.drawResults(T);
  }

  private drawZone(T: KStrings) {
    const el = this.zoneEl;
    if (!el) return;
    clear(el);
    const z = this.zone;
    if (!z) { el.append(h("p", { class: "muted small" }, T.zoneLoading)); return; }
    if (!z.z) { el.append(h("p", { class: "warn small" }, fill(T.zoneFailed, { why: z.error ?? "" }))); return; }
    el.append(h("p", { "data-role": "zone-line" }, fill(T.zoneLine, { zone: iso(z.z.zone), cdd: iso(String(Math.round(z.z.cdd10))), hdd: iso(String(Math.round(z.z.hdd18))), label: iso(climateLabelFor(z.label, lang())) })));
    if (z.z.precipMm == null && z.z.thermal < 7) el.append(h("p", { class: "muted small" }, T.zoneNoRain));
    else if (z.z.precipMm != null && z.z.dryLimitMm != null && z.z.moisture !== "C" && z.z.thermal < 7) {
      const m = Math.abs(z.z.dryLimitMm - z.z.precipMm);
      el.append(h("p", { class: m < 25 ? "warn small" : "muted small", "data-role": "zone-margin" }, fill(T.zoneMargin, { p: iso(String(Math.round(z.z.precipMm))), lim: iso(String(Math.round(z.z.dryLimitMm))), letter: iso(z.z.moisture ?? ""), m: iso(String(Math.round(m))) })));
    }
    el.append(h("p", { class: "muted small" }, T.zoneCaveat));
  }

  private drawResults(T: KStrings) {
    const el = this.out;
    if (!el) return;
    clear(el);
    const ctx = { settings: this.s, zone: this.zone?.z ?? null, today: this.deps.today?.() ?? todayIso() };
    const packs = activePacks(this.s);
    this.last = packs.map((p) => evaluatePack(p, ctx, this.s.constructions));
    for (const rep of this.last) el.append(this.packEl(rep, T));
  }

  private packEl(rep: PackReport, T: KStrings): HTMLElement {
    const p = rep.pack;
    const box = h("section", { class: "codepack", "data-pack": p.id, style: "border:1px solid var(--line, #ccc);border-radius:6px;padding:8px;margin:8px 0" },
      h("h3", {}, `${loc(p.name)} `, h("span", { class: "muted small" }, iso(p.packVersion))),
      h("p", { class: "muted small" }, packTextsHidden() && T.summaryHidden[p.id] ? T.summaryHidden[p.id] : loc(p.summary)));
    if (p.id === DEFAULT_PACK) {
      for (const l of packTextsHidden() ? T.defaultsBodyHidden : T.defaultsBody) box.append(h("p", { class: "small" }, l));
      return box;
    }
    const c = statusCounts(rep.rows.map((r) => r.req));
    box.append(h("p", { class: "small", "data-role": "counts" }, fill(T.counts, { v: iso(String(c.verified)), t: iso(String(c["transcribed-pending"])), p: iso(String(c["needs-purchase"])), n: iso(String(c["not-transcribed"])), u: iso(String(c["source-unavailable"])) })));
    if (rep.hidden) box.append(h("p", { class: "muted small" }, fill(T.hidden, { n: iso(String(rep.hidden)) })));
    if (!rep.rows.length) { box.append(h("p", { class: "muted" }, T.noRows)); return box; }
    box.append(h("table", { class: "codepack-table small" },
      h("thead", {}, h("tr", {}, ...[T.colRequirement, T.colLimit, T.colNoor, T.colResult].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, ...rep.rows.map((r) => this.rowEl(r, p, T)))));
    return box;
  }

  private rowEl(r: RowResult, p: CodePack, T: KStrings): HTMLElement {
    const q = r.req;
    const greyed = !HAS_VALUE.includes(q.status);
    const unit = q.unit && q.unit !== "–" && q.unit !== "share" ? ` ${q.unit}` : "";
    const limit = q.limit == null ? "—" : iso(`${q.comparison === "max" ? "≤" : q.comparison === "min" ? "≥" : ""} ${num(q.limit)}${unit}`.trim());
    const of = r.noor ? (getConstruction(r.noor.of)?.names ?? getMaterial(r.noor.of)?.names) : null;
    const noor = r.noor ? `${iso(`${num(r.noor.value)}${unit}`)}${of ? ` (${loc(of)})` : ""}` : "—";
    const verdict = r.verdict && (r.inForce === "notYet" ? (r.verdict === "meets" ? T.wouldMeet : T.wouldExceed) : r.verdict === "meets" ? T.meets : T.exceeds);
    const result = verdict ? (r.provisional ? `${verdict} (${T.provisional})` : verdict) : T.noVerdict[r.why!];
    const date = r.inForce === "notYet" ? fill(T.notYet, { date: iso(q.applicability!.effectiveFrom!) }) : r.inForce === "superseded" ? fill(T.superseded, { date: iso(q.applicability!.effectiveUntil!) }) : "";
    const ref = `${iso(q.code)}, ${iso(q.edition)}, ${iso(q.clause)}`;
    const cand = q.candidate ? fill(T.candidate, { v: q.candidate.value == null ? "—" : iso(String(q.candidate.value)), seen: iso(q.candidate.seen) }) : "";
    return h("tr", { "data-req": q.id, "data-status": q.status, "data-verdict": r.verdict ?? "none", "data-provisional": r.verdict && r.provisional ? "yes" : "no", class: greyed ? "muted" : "", style: greyed ? "opacity:0.6" : "" },
      h("th", { scope: "row" },
        h("div", {}, loc(q.label)),
        h("div", { class: "muted small" }, ref, " · ", h("a", { href: q.source.url, target: "_blank", rel: "noopener" }, T.sourceLink)),
        h("div", { class: "small", "data-role": "status" }, T.statuses[q.status], date ? ` · ${date}` : ""),
        cand ? h("div", { class: "small muted", style: "font-style:italic", "data-role": "candidate" }, cand) : null),
      h("td", {}, limit),
      h("td", {}, noor),
      h("td", { class: r.verdict === "meets" ? "ok" : r.verdict === "exceeds" ? "warn" : "muted", "data-pack": p.id }, result));
  }
}
