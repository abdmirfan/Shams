/**
 * Registry entry for the carbon panel (src/ui/analyses/index.ts, tab "reports").
 *
 * Optional host services the main build may add later (read structurally, so this file needs no
 * change in src/ui/analyses/services.ts):
 *  - carbonStore(): CarbonCacheStore — the user's local cache for fetched ÖKOBAUDAT datasets
 *    (app data folder or IndexedDB). Without it the cache lives in memory for the session.
 *  - httpFetch: FetchLike — network access that is not subject to webview CORS (Tauri HTTP plugin).
 *  - annualEnergy(): Promise<{ annualKwh, label } | null> — simulated energy (engines thread).
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { OekobaudatClient, type CarbonCacheStore, type FetchLike } from "./oekobaudat";
import { CarbonPanel, kstr, type CarbonDeps } from "./panel";
import type { SimulatedEnergyHook } from "./types";

interface CarbonHostServices {
  carbonStore?(): CarbonCacheStore;
  httpFetch?: FetchLike;
  annualEnergy?: SimulatedEnergyHook;
}

export function carbonDeps(host: AnalysisHost): CarbonDeps {
  const svc = host.services as unknown as CarbonHostServices;
  return {
    oekobaudat: new OekobaudatClient({ store: svc.carbonStore?.(), fetch: svc.httpFetch }),
    simulatedEnergy: svc.annualEnergy ? () => svc.annualEnergy!() : undefined,
    onEdit: () => host.markDirty(),
  };
}

export const CARBON_MODULE: AnalysisModule = {
  id: "carbon",
  tab: "reports",
  title: () => kstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new CarbonPanel(carbonDeps(host));
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      dispose: () => panel.dispose(),
      // Uses only the material library and its own inputs, never the model.
      isRunning: () => panel.isRunning(),
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.refresh(),
    };
  },
};
