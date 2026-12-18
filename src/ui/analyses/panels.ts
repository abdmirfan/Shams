/**
 * The app's side of the analysis registry (index.ts): makes each module's
 * panel the first time it is opened, tells panels when they are shown or
 * hidden and when the model or site changed, and keeps their settings for the
 * project file. Owned by the main build (app.ts uses only this class).
 */
import { ANALYSES, type AnalysisHost, type AnalysisModule, type AnalysisPanel, type AnalysisTab } from "./index";
import type { ResultExport } from "../results";

/** Rail id of a module's panel. */
export const railId = (id: string) => `a:${id}` as const;
export type AnalysisRailId = ReturnType<typeof railId>;
export const isAnalysisRail = (r: string): r is AnalysisRailId => r.startsWith("a:");

/** Rail icon by tab, until the ribbon gives each tab its own place. */
export const TAB_ICONS: Record<AnalysisTab, string> = { model: "▤", sun: "☀", climate: "◎", daylight: "◐", energy: "⚡", urban: "▦", comfort: "♨", reports: "▥" };

export class AnalysisPanels {
  private panels = new Map<string, AnalysisPanel>();
  /** Settings from the project for modules whose panel is not made yet. */
  private pending: Record<string, unknown> = {};
  private shown: string | null = null;

  constructor(private host: AnalysisHost, readonly modules: readonly AnalysisModule[] = ANALYSES) {}

  module(rail: string): AnalysisModule | undefined {
    return isAnalysisRail(rail) ? this.modules.find((m) => m.id === rail.slice(2)) : undefined;
  }

  private panel(m: AnalysisModule): AnalysisPanel {
    let p = this.panels.get(m.id);
    if (!p) {
      p = m.create(this.host);
      this.panels.set(m.id, p);
      if (m.id in this.pending) {
        p.applySettings?.(this.pending[m.id]);
        delete this.pending[m.id];
      }
    }
    return p;
  }

  /**
   * The result tool on screen is now `rail` (an analysis panel, or "sunHours" / "radiation"):
   * that panel is active, every other one hidden (results kept). Other rail items (Site,
   * Export...) do not call this, so the results stay visible while they are open.
   */
  show(rail: string) {
    const m = this.module(rail);
    this.shown = m?.id ?? null;
    if (m) this.panel(m);
    for (const [id, p] of this.panels) p.setActive?.(id === this.shown);
  }

  /** Hides every panel's results (kept) without changing which result tool counts as the shown one: the Sun & Shadows panel covers them (DOME-3). */
  hideAllResults() {
    for (const p of this.panels.values()) p.setActive?.(false);
  }

  /** Own period of the result of the open analysis panel (3D header), or null. */
  headerLabel(rail: string): string | null {
    const m = this.module(rail);
    const p = m ? this.panels.get(m.id) : undefined;
    return p?.headerLabel?.() ?? null;
  }

  render(rail: string, el: HTMLElement) {
    const m = this.module(rail);
    this.leavePanels(m?.id ?? null);
    if (m) this.panel(m).render(el);
  }

  /** The side panel shows something else than the analysis panel `except`: the others must not draw into it any more. */
  leavePanels(except: string | null = null) {
    for (const [id, p] of this.panels) if (id !== except) p.leavePanel?.();
  }

  /** Export data of the panel on screen (null when none is shown or it has no result). */
  exportData(): ResultExport | null {
    return this.shown ? this.panels.get(this.shown)?.exportData?.() ?? null : null;
  }

  /** Some panel's run is in progress. */
  running(): boolean {
    for (const p of this.panels.values()) if (p.isRunning()) return true;
    return false;
  }

  /** The model, roles, materials or site changed. */
  modelChanged() {
    for (const p of this.panels.values()) p.onModelChange?.();
  }

  /** For ProjectState.analyses: every panel made, plus settings of panels not opened since the project was read. */
  settings(): Record<string, unknown> | undefined {
    const out: Record<string, unknown> = { ...this.pending };
    for (const [id, p] of this.panels) {
      const s = p.getSettings?.();
      if (s !== undefined) out[id] = s;
    }
    return Object.keys(out).length ? out : undefined;
  }

  /**
   * A project was opened (or reset, with undefined): each panel gets its settings or undefined
   * (defaults). A module the project has settings for gets its panel made now, not when first
   * opened: its settings can matter to other analyses (trees count in sun hours and radiation).
   */
  apply(all: Record<string, unknown> | undefined) {
    this.pending = { ...(all ?? {}) };
    for (const [id, p] of this.panels) {
      p.applySettings?.(this.pending[id]);
      delete this.pending[id];
    }
    for (const m of this.modules) if (m.id in this.pending) this.panel(m);
  }

  dispose() {
    for (const p of this.panels.values()) p.dispose();
    this.panels.clear();
  }
}
