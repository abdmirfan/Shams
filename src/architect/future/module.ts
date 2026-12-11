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
  const svc = host.services as any;
  const s = () => host.site();
  return {
    // TODO(host): once builtin.ts exports builtinClimateText, fall back to it here; until then null.
    baseText: async () => (typeof svc.climateText === "function" ? ((await svc.climateText()) as string) : null),
    site: () => ({ id: s().site.id, name: lang() === "ar" ? s().site.name.ar : s().site.name.en }),
    climateKey: () => `${s().site.id}@${s().release ?? ""}`,
    // The saveFile kind union gains "epw" on main (1f81496); the cast keeps this compiling before the merge.
    saveEpw: typeof svc.saveFile === "function" ? (name, text) => svc.saveFile(name, text, "epw" as never) : undefined,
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
