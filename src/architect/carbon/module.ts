/**
 * Registry entry for the carbon panel (src/ui/analyses/index.ts, tab "reports").
 *
 * Host services (src/ui/analyses/services.ts, read structurally here):
 *  - httpFetch: FetchLike — ÖKOBAUDAT through the app (src/ui/analyses/carbonhost.ts →
 *    src-tauri/src/carbon.rs carbon_fetch). It passes only the two URL forms the client builds
 *    (oekobaudat.ts searchUrl / datasetUrl); a non-2xx answer comes back as ok:false and the
 *    client reports it as "ÖKOBAUDAT answered HTTP …". Absent outside the desktop app: there the
 *    webview cannot reach ÖKOBAUDAT (CSP, no CORS), so the panel offers no search and says why.
 *  - carbonStore(): CarbonCacheStore — the user's local cache of fetched datasets (IndexedDB).
 *    Without it the cache lives in memory for the session.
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
    // No window.fetch fallback: without the app's service the request cannot succeed.
    oekobaudat: new OekobaudatClient({ store: svc.carbonStore?.(), fetch: svc.httpFetch ?? null }),
    simulatedEnergy: svc.annualEnergy ? () => svc.annualEnergy!() : undefined,
    onEdit: () => host.markDirty(),
  };
}

export const CARBON_MODULE: AnalysisModule = {
  id: "carbon",
  tab: "energy",
  title: () => kstr().title,
  shortTitle: () => kstr().shortTitle,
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
