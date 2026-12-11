/**
 * Registry entry for the condensation check (src/ui/analyses/index.ts, tab "reports").
 *
 * Climate: the host's climate service (HostClimate, src/ui/analyses/services.ts), which
 * loads the project's own site and release and carries hourly `rh`. If a host has no
 * service or no `rh`, the panel reads the built-in file of that site and release itself.
 * A change of site is caught by climateKey (site id @ release), checked on every
 * calculation and when the panel is shown again.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { loadBuiltinClimate } from "../../climate/builtin";
import { CondensationPanel, cstr, type ClimateRh, type CondensationDeps } from "./panel";
import { CONDENSATION_KEYS, packWatcher } from "../codepacks/wire";

/** true once HostClimate has `rh` (main build): then the host's climate service is used. */
const USE_HOST_CLIMATE = true;

/** Narrows the host's climate to one with hourly relative humidity. */
function withRh(c: unknown): c is ClimateRh & { label: string } {
  const o = c as { dryBulb?: unknown; rh?: unknown } | null;
  return !!o && typeof o === "object" && o.rh != null && typeof (o.rh as ArrayLike<number>).length === "number" && o.dryBulb != null;
}

export function condensationDeps(host: AnalysisHost): CondensationDeps {
  const key = () => {
    const s = host.site();
    return `${s.site.id}@${s.release ?? ""}`;
  };
  return {
    climate: async () => {
      if (USE_HOST_CLIMATE && host.services.climate) {
        const c: unknown = await host.services.climate();
        if (withRh(c)) return { dryBulb: c.dryBulb, rh: c.rh, label: c.label };
      }
      const s = host.site();
      const c = await loadBuiltinClimate(s.site.id, s.release ?? undefined);
      return { dryBulb: c.data.dryBulb, rh: c.data.rh, label: c.label };
    },
    climateKey: key,
    onEdit: () => host.markDirty(),
  };
}

export const CONDENSATION_MODULE: AnalysisModule = {
  id: "condensationCheck",
  tab: "reports",
  title: () => cstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new CondensationPanel(condensationDeps(host));
    // Recompute with the cached climate (refresh() would re-read it); hidden: on the next show.
    const watch = packWatcher(CONDENSATION_KEYS, () => panel.recompute());
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => { if (watch.shown(on)) panel.recompute(); panel.setActive(on); },
      dispose: () => { watch.off(); panel.dispose(); },
      // Uses only the climate and the material library, never the model.
      isRunning: () => false,
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.refresh(),
    };
  },
};
