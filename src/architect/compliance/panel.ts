/**
 * Green-building pre-checks panel (tab "reports"): one card per credit or option
 * (LEED v4.1 Daylight Option 1, EN 17037 daylight provision, BREEAM Hea 01, EDGE input
 * sheet, Iraqi code 501), each with requirement, Noor's value, scoped verdict, what was
 * assumed and what was not checked. The cards are built in cards.ts; this file draws them.
 *
 * Daylight and envelope numbers come from an injected source (module.ts
 * setComplianceSource) until the daylight and energy results exist in the app; cards
 * without their input say what they need. E_v,d,med comes from the project climate.
 */
import { keepScroll } from "../keepscroll";
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import type { ComplianceInput } from "./adapter";
import { allCards, type Card } from "./cards";
import { evMed } from "./en17037";
import { edgeCsv, edgeJson, type SheetRow } from "./edge";
import type { LeedProjectType } from "./leed";
import { AR, EN, fill, type PStrings } from "./strings";
import { EN17037_KEYS, LEED_KEYS, leedLimits } from "../codepacks/wire";
import { refsBlock } from "../codepacks/refs";

export const pstr = (): PStrings => (lang() === "ar" ? AR : EN);

export interface ComplianceSettings {
  v: 1;
  projectType: LeedProjectType;
  /** The user checked LEED's glare-control requirement themselves (Noor cannot). */
  glareChecked: boolean;
}
export const defaultComplianceSettings = (): ComplianceSettings => ({ v: 1, projectType: "newConstruction", glareChecked: false });
export function normalizeComplianceSettings(s: unknown): ComplianceSettings {
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  return { v: 1, projectType: o.projectType === "healthcare" ? "healthcare" : "newConstruction", glareChecked: o.glareChecked === true };
}

export interface ComplianceClimate { lat: number; label: string; dhi: ArrayLike<number> | null; dhIllum: ArrayLike<number> | null }

export interface ComplianceDeps {
  climate(): Promise<ComplianceClimate>;
  climateKey?(): string;
  source(): Promise<ComplianceInput | null> | ComplianceInput | null;
  /** Country and city for the EDGE sheet. */
  place?(): { country: string; city: string };
  save?(fileName: string, text: string, ext: "csv" | "json"): Promise<string | null>;
  /** Whether the project uses a future weather file (E_v,d,med is taken from the present-day file anyway). */
  futureInUse?(): boolean;
  onEdit?(): void;
}

export class CompliancePanel {
  private s: ComplianceSettings = defaultComplianceSettings();
  private root: HTMLElement | null = null;
  private out: HTMLElement | null = null;
  private climateP: Promise<ComplianceClimate> | null = null;
  private climateFor: string | null = null;
  private run = 0;
  private disposed = false;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(); };
  last: { cards: Card[]; edgeRows: SheetRow[] } | null = null;

  constructor(private deps: ComplianceDeps) {}

  getSettings(): ComplianceSettings { return { ...this.s }; }
  applySettings(s: unknown) { this.s = normalizeComplianceSettings(s); if (this.root) this.build(); }
  refresh() { this.climateP = null; void this.compute(); }
  setActive(on: boolean) { if (on && this.root) { if (this.climateFor !== null && this.climateFor !== (this.deps.climateKey?.() ?? "")) this.climateP = null; void this.compute(); } }

  renderPanel(el: HTMLElement) {
    this.root = el;
    this.disposed = false;
    if (!this.langSet) this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
    this.build();
  }

  dispose() {
    this.disposed = true;
    this.run++;
    this.langSet?.delete(this.langFn);
    this.langSet = null;
  }

  private build() {
    keepScroll(this.root, () => this.rebuild());
  }

  private rebuild() {
    const root = this.root;
    if (!root) return;
    const T = pstr();
    clear(root);
    this.out = h("div", { class: "compliance-results", role: "status", "aria-live": "polite" });
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, T.projectType),
        h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => { this.s.projectType = (e.target as HTMLSelectElement).value as LeedProjectType; this.deps.onEdit?.(); void this.compute(); } },
          ...(["newConstruction", "healthcare"] as const).map((v) => h("option", { value: v, selected: v === this.s.projectType }, T.projectTypes[v])))),
      this.out,
      h("p", { class: "muted small", "data-role": "footer" }, T.footer),
    );
    void this.compute();
  }

  async compute() {
    const el = this.out;
    if (!el || this.disposed) return;
    const my = ++this.run;
    const T = pstr();
    clear(el);
    el.append(h("p", { class: "muted" }, T.loading));
    try {
      const key = this.deps.climateKey?.() ?? "";
      if (key !== this.climateFor) { this.climateP = null; this.climateFor = key; }
      const [c, src] = await Promise.all([(this.climateP ??= this.deps.climate()), Promise.resolve(this.deps.source())]);
      if (my !== this.run || this.disposed) return;
      const input: ComplianceInput = { ...(src ?? {}) };
      const place = this.deps.place?.();
      input.edge = { ...(place ?? {}), ...(input.edge ?? {}) };
      const res = allCards(input, { projectType: this.s.projectType, lat: c.lat, climateLabel: c.label, ev: evMed(c.dhIllum, c.dhi), glareChecked: this.s.glareChecked, futureInUse: this.deps.futureInUse?.() ?? false, leedLimits: leedLimits() }, T);
      this.last = res;
      clear(el);
      for (const card of res.cards) el.append(this.cardEl(card, res.edgeRows, T));
      el.append(refsBlock([...LEED_KEYS, ...EN17037_KEYS]));
    } catch (e) {
      if (my !== this.run || this.disposed) return;
      this.climateP = null;
      this.climateFor = null;
      clear(el);
      el.append(h("p", { class: "warn", role: "alert" }, fill(T.failed, { why: e instanceof Error ? e.message : String(e) })));
    }
  }

  private cardEl(c: Card, edgeRows: SheetRow[], T: PStrings): HTMLElement {
    const list = (title: string, items: string[]) => (items.length ? [h("h4", {}, title), h("ul", { class: "small", style: "padding-inline-start:18px" }, ...items.map((i) => h("li", {}, i)))] : []);
    const cls = c.status === "compliant" || c.status === "level" ? "ok" : c.status === "notCompliant" || c.status === "belowMinimum" || c.status === "compliantPending" ? "warn" : "muted";
    const box = h("section", { class: "compliance-card", "data-card": c.id, "data-status": c.status, style: "border:1px solid var(--line, #ccc);border-radius:6px;padding:8px;margin:8px 0" },
      h("h3", {}, c.title),
      h("p", { class: cls, "data-role": "verdict" }, h("strong", {}, `${T.statuses[c.status]}: `), c.verdict),
      ...list(T.requirement, c.requirement),
      ...list(T.computed, c.computed));
    if (c.table) {
      box.append(h("table", { class: "compliance-table" },
        h("thead", {}, h("tr", {}, ...c.table.head.map((t) => h("th", { scope: "col" }, t)))),
        h("tbody", {}, ...c.table.rows.map((r) => h("tr", {}, h("th", { scope: "row" }, r[0]), ...r.slice(1).map((x) => h("td", {}, x)))))));
    }
    if (c.id === "leed" && c.status !== "needsInput") {
      box.append(h("label", { class: "toggle small", "data-role": "leed-glare" },
        h("input", { type: "checkbox", checked: this.s.glareChecked, onchange: (e: Event) => { this.s.glareChecked = (e.target as HTMLInputElement).checked; this.deps.onEdit?.(); void this.compute(); } }),
        h("span", {}, T.leedGlareTick)));
    }
    box.append(...list(T.assumed, c.assumed), ...list(T.notChecked, c.notChecked));
    const save = this.deps.save;
    if (c.id === "edge" && save) {
      const msg = h("p", { class: "muted small", role: "status" });
      const footer = [T.footer];
      const go = async (ext: "csv" | "json") => {
        const l = await save(`edge-input-sheet.${ext}`, ext === "csv" ? edgeCsv(edgeRows, footer) : edgeJson(edgeRows, footer), ext);
        if (l) msg.textContent = fill(T.saved, { label: l });
      };
      box.append(h("button", { type: "button", onclick: () => go("csv") }, T.edgeSaveCsv), h("button", { type: "button", onclick: () => go("json") }, T.edgeSaveJson), msg);
    }
    return box;
  }
}
