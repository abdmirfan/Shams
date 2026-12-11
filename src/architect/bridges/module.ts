/**
 * Registry entry for the thermal-bridge tool (src/ui/analyses/index.ts, tab "reports").
 * Climate (for the site's required f_Rsi,min): the same source as the condensation check
 * (condensationDeps: the host's climate service, or the built-in file of the site and release).
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { condensationDeps } from "../condensation/module";
import { BridgePanel, bstr } from "./panel";

export const BRIDGES_MODULE: AnalysisModule = {
  id: "thermalBridges",
  tab: "reports",
  title: () => bstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const c = condensationDeps(host);
    const panel = new BridgePanel({ climate: c.climate, climateKey: c.climateKey, onEdit: () => host.markDirty() });
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      dispose: () => panel.dispose(),
      // Uses only the climate and the material library, never the model, so a model update never
      // has to wait for it (as the condensation check). panel.isRunning() tells whether a section is solving.
      isRunning: () => false,
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      // A model edit may come with a new site: refresh() then works out the site's requirement
      // again (and only that); it never solves the section again, which does not use the model.
      onModelChange: () => panel.refresh(),
    };
  },
};
