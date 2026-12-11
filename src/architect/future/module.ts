/**
 * Registry entry for the future-climate panel (src/ui/analyses/index.ts, tab "climate").
 *
 * Base weather text: host.services.climateText() (the project's site and release EPW text).
 * Delta file (data/future/cmip6-deltas.json) and the morphing run in a Web Worker (worker.ts, run.ts).
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { lang } from "../../i18n";
import { FuturePanel, fstr, type FutureDeps } from "./panel";

export function futureDeps(host: AnalysisHost): FutureDeps {
  const svc = host.services;
  const s = () => host.site();
  return {
    baseText: async () => (svc.climateText ? await svc.climateText() : null),
    site: () => ({ id: s().site.id, name: lang() === "ar" ? s().site.name.ar : s().site.name.en }),
    climateKey: () => `${s().site.id}@${s().release ?? ""}`,
    saveEpw: svc.saveFile ? (name, text) => svc.saveFile!(name, text, "epw") : undefined,
    projectFuture: svc.futureClimate ? () => svc.futureClimate!() : undefined,
    useFuture: svc.useFutureClimate ? (settings) => svc.useFutureClimate!(settings) : undefined,
    onEdit: () => host.markDirty(),
  };
}

export const FUTURE_MODULE: AnalysisModule = {
  id: "futureClimate",
  tab: "climate",
  title: () => fstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new FuturePanel(futureDeps(host));
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      dispose: () => panel.dispose(),
      isRunning: () => panel.isRunning(),
      getSettings: () => panel.getSettings(),
      applySettings: (x) => panel.applySettings(x),
      onModelChange: () => panel.refresh(),
    };
  },
};
