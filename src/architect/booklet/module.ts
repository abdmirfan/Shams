/**
 * Registry entry for the site-analysis booklet (src/ui/analyses/index.ts, tab "reports").
 *
 * Climate text: host.services.weatherText() (the project's file as analyses use it, the future
 * file while one is in use), else climateText(), else the built-in file of the site and release.
 * Saving: the app's export save dialog (src/export/save.ts pickSaveTarget), asked before the build.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { projectClimateText } from "../../climate/builtin";
import { pickSaveTarget } from "../../export/save";
import { BookletPanel, bstr, type BookletDeps } from "./panel";

export function bookletDeps(host: AnalysisHost): BookletDeps {
  const svc = host.services;
  const s = () => host.site();
  return {
    climateText: async () => {
      if (svc.weatherText) return svc.weatherText();
      if (svc.climateText) return svc.climateText();
      return projectClimateText(s().site.id, s().release ?? undefined);
    },
    site: () => ({ id: s().site.id, name: s().site.name }),
    climateKey: () => {
      const f = svc.futureClimate?.();
      return `${s().site.id}@${s().release ?? ""}#${f?.status === "applied" ? f.label : ""}`;
    },
    future: () => {
      const f = svc.futureClimate?.();
      return f && f.status === "applied" ? f.label : null;
    },
    pickTarget: (fileName) => pickSaveTarget(fileName, { name: "PDF", ext: "pdf" }, bstr().build),
    startTask: (title, opts) => host.startTask(title, opts),
    onEdit: () => host.markDirty(),
  };
}

export const BOOKLET_MODULE: AnalysisModule = {
  id: "siteBooklet",
  tab: "reports",
  title: () => bstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new BookletPanel(bookletDeps(host));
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
