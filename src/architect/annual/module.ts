/**
 * Registry entry for the full-year energy study (src/ui/analyses/index.ts, tab "energy").
 *
 * Inputs (rooms, model hash, climate, engine, material data) are the power-cut study's
 * (powerCutDeps): one place decides what an energy run reads. A finished run hands its room
 * temperatures to the overheating check (setOverheatingSource); a model change or a stale run
 * takes them back, so the check never reads temperatures of another model.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { powerCutDeps } from "../powercut/module";
import { setOverheatingSource } from "../overheating/module";
import { pickSaveTarget } from "../../export/save";
import { AnnualPanel, astr } from "./panel";
import { setAnnualSettingsSource } from "./current";

export const ANNUAL_MODULE: AnalysisModule = {
  id: "energyYear",
  tab: "energy",
  title: () => astr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const base = powerCutDeps(host);
    let fed = false;
    const panel = new AnnualPanel({
      run: base.run,
      engine: base.engine,
      startTask: base.startTask,
      save: async (name, text) => {
        const t = await pickSaveTarget(name, { name: "CSV", ext: "csv" }, astr().title);
        if (!t) return null;
        await t.write(new Blob([text], { type: "text/csv" }));
        return t.label;
      },
      onEdit: base.onEdit,
      onResult: (r) => {
        if (r) { setOverheatingSource(r.overheating); fed = true; }
        else if (fed) { setOverheatingSource(null); fed = false; }
      },
    });
    const unregister = setAnnualSettingsSource(() => panel.getSettings());
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      dispose: () => { panel.dispose(); unregister(); if (fed) { setOverheatingSource(null); fed = false; } },
      isRunning: () => panel.isRunning(),
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.modelChanged(),
      exportData: () => null, // ResultExport is for grid maps; the CSV is the panel's Save button
    };
  },
};
