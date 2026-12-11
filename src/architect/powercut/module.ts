/**
 * Registry entry for the power-cut survival study (src/ui/analyses/index.ts, tab "energy": it
 * runs EnergyPlus).
 *
 * Rooms come from the app's shared RoomStore (services.rooms). The imported
 * model's SHA-256 (for the result stamp) needs a host service the main build
 * has not added yet (PowerCutServices.modelSha); until it exists the panel says so. Climate text:
 * services.weatherText() (the future file when the project uses one), else
 * projectClimateText for the project's site and release. The engine is
 * runEnergyPlus (src/energy/run.ts) through the desktop engine runner.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import type { HostServices } from "../../ui/analyses/services";
import { builtinRelease, projectClimateText } from "../../climate/builtin";
import { pickSaveTarget } from "../../export/save";
import { engineInfo } from "../../engines/runner";
import { runEnergyPlus } from "../../energy/run";
import { libraryThermal } from "../../energy/thermal";
import { PowerCutPanel, pstr, type EngineState, type PowerCutPanelDeps } from "./panel";

/** Host service this study needs beyond HostServices (requested from the main build). */
export interface PowerCutServices {
  /** SHA-256 of the imported model (ProjectState.modelSha256), or null before an import. */
  modelSha?(): string | null;
}

export function powerCutDeps(host: AnalysisHost): PowerCutPanelDeps {
  const svc = host.services as HostServices & PowerCutServices;
  const site = () => host.site();
  return {
    run: {
      rooms: (signal) => svc.rooms!.rooms(signal),
      modelSha: () => {
        const sha = svc.modelSha?.();
        if (!sha) throw new Error("The model has no recorded hash: import it again.");
        return sha;
      },
      northDeg: () => site().north,
      weatherText: () => (svc.weatherText ? svc.weatherText() : projectClimateText(site().site.id, site().release ?? undefined)),
      climateRelease: () => {
        const s = site();
        const rel = s.release ?? builtinRelease(s.site.id) ?? "unknown";
        const fut = svc.futureClimate?.();
        return fut ? `${rel} + ${fut.label}` : rel;
      },
      engine: (input, opts) => runEnergyPlus(input, opts),
      thermal: () => libraryThermal(),
    },
    engine: async (): Promise<EngineState> => {
      const info = await engineInfo("energyplus");
      if (!info) return { ok: false, why: "noApp" };
      if (!info.available) return { ok: false, why: "missing", detail: info.error ?? "" };
      if (!svc.rooms || !svc.modelSha) return { ok: false, why: "noHost" };
      if (!host.model() || !svc.modelSha()) return { ok: false, why: "noModel" };
      return { ok: true };
    },
    startTask: (title, opts) => host.startTask(title, opts),
    save: async (name, text) => {
      const t = await pickSaveTarget(name, { name: "CSV", ext: "csv" }, pstr().title);
      if (!t) return null;
      await t.write(new Blob([text], { type: "text/csv" }));
      return t.label;
    },
    onEdit: () => host.markDirty(),
  };
}

export const POWERCUT_MODULE: AnalysisModule = {
  id: "powerCut",
  tab: "energy",
  title: () => pstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new PowerCutPanel(powerCutDeps(host));
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      dispose: () => panel.dispose(),
      isRunning: () => panel.isRunning(),
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.modelChanged(),
      exportData: () => null, // ResultExport is for grid maps; the hourly CSV is the panel's Save button (see report)
    };
  },
};
