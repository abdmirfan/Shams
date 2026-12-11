/**
 * Registry entry for the condensation check (src/ui/analyses/index.ts, tab "reports").
 * The host's climate service has no humidity, so the panel reads the site's
 * climate file the same way services.ts does (project file, else the built-in
 * file of the site and release).
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { currentClimate, loadBuiltinClimate } from "../../climate/builtin";
import { CondensationPanel, cstr, type CondensationDeps } from "./panel";

export function condensationDeps(host: AnalysisHost): CondensationDeps {
  return {
    climate: async () => {
      const s = host.site();
      const c = currentClimate() ?? (await loadBuiltinClimate(s.site.id, s.release ?? undefined));
      return { dryBulb: c.data.dryBulb, rh: c.data.rh, label: c.label };
    },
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
      dispose: () => panel.dispose(),
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.refresh(),
    };
  },
};
