/**
 * Registry entry for the condensation check (src/ui/analyses/index.ts, tab "reports").
 *
 * Climate: the check needs hourly relative humidity. The host's climate service
 * (HostClimate, src/ui/analyses/services.ts) carries `rh` only in the main build's
 * newer version; until this branch has it, the panel reads the built-in file of the
 * project's site and release itself (never currentClimate(), which is whichever file any
 * panel loaded last). Switching to the host service is the one line USE_HOST_CLIMATE.
 * A change of site is caught by climateKey (site id @ release), checked on every
 * calculation and when the panel is shown again.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { loadBuiltinClimate } from "../../climate/builtin";
import { CondensationPanel, cstr, type ClimateRh, type CondensationDeps } from "./panel";

/** true once HostClimate has `rh` (main build): then the host's climate service is used. */
const USE_HOST_CLIMATE = false;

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
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      dispose: () => panel.dispose(),
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.refresh(),
    };
  },
};
