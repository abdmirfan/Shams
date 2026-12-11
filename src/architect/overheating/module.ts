/**
 * Registry entry for the overheating check (src/ui/analyses/index.ts, tab "reports").
 *
 * Climate: host.services.climate() (the project's own site and release), else the
 * built-in file. Room temperatures: whatever setOverheatingSource() provides. The energy
 * thread calls it with fromEnergyResult(result, ...) (adapter.ts) once its results
 * exist in the app; until then the panel shows what it needs.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { loadBuiltinClimate } from "../../climate/builtin";
import { pickSaveTarget } from "../../export/save";
import type { OverheatingInput } from "./adapter";
import { OverheatingPanel, ostr, type OverheatingDeps } from "./panel";
import { OVERHEATING_KEYS, packWatcher } from "../codepacks/wire";

type Source = () => Promise<OverheatingInput | null> | OverheatingInput | null;
let source: Source = () => null;
const panels = new Set<OverheatingPanel>();

/** Supplies the energy result to check (null clears it); open panels recompute. */
export function setOverheatingSource(s: Source | OverheatingInput | null) {
  source = typeof s === "function" ? s : () => s;
  for (const p of panels) void p.compute();
}

export function overheatingDeps(host: AnalysisHost): OverheatingDeps {
  const key = () => { const s = host.site(); return `${s.site.id}@${s.release ?? ""}`; };
  return {
    climate: async () => {
      if (host.services.climate) { const c = await host.services.climate(); return { dryBulb: c.dryBulb, label: c.label }; }
      const s = host.site();
      const c = await loadBuiltinClimate(s.site.id, s.release ?? undefined);
      return { dryBulb: c.data.dryBulb, label: c.label };
    },
    climateKey: key,
    source: () => source(),
    save: async (name, text) => {
      const t = await pickSaveTarget(name, { name: "CSV", ext: "csv" }, ostr().title);
      if (!t) return null;
      await t.write(new Blob([text], { type: "text/csv" }));
      return t.label;
    },
    onEdit: () => host.markDirty(),
  };
}

export const OVERHEATING_MODULE: AnalysisModule = {
  id: "overheatingCheck",
  tab: "reports",
  title: () => ostr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new OverheatingPanel(overheatingDeps(host));
    panels.add(panel);
    // Shown again: setActive(true) recomputes anyway, so a stale mark needs nothing more.
    const watch = packWatcher(OVERHEATING_KEYS, () => void panel.compute());
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => { watch.shown(on); panel.setActive(on); },
      dispose: () => { watch.off(); panels.delete(panel); panel.dispose(); },
      isRunning: () => false,
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.refresh(),
    };
  },
};
