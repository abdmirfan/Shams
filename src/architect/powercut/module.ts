/**
 * Registry entry for the power-cut survival study (src/ui/analyses/index.ts, tab "energy": it
 * runs EnergyPlus).
 *
 * Rooms come from the app's shared RoomStore (services.rooms); the imported
 * model's SHA-256 for the result stamp from services.modelSha(). When either
 * is missing the panel says which one. Climate text:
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

export function powerCutDeps(host: AnalysisHost): PowerCutPanelDeps {
  const svc: HostServices = host.services;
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
      if (!svc.rooms) return { ok: false, why: "noHostRooms" };
      if (!svc.modelSha) return { ok: false, why: "noHostSha" };
      if (!host.model()) return { ok: false, why: "noModel" };
      if (!svc.modelSha()) return { ok: false, why: "noSha" };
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
