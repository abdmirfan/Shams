/**
 * Registry entry for the site-analysis booklet (src/ui/analyses/index.ts, tab "reports").
 *
 * Climate text: host.services.weatherText() (the project's file as analyses use it, the future
 * file while one is in use), else climateText(), else the built-in file of the site and release.
 * Saving: host.services.saveFile(name, bytes, "pdf") after the build (the app's save dialog); without
 * that service, the export save dialog directly (src/export/save.ts pickSaveTarget).
 * Title: host.services.projectName() when the title field is empty.
 * Model: with a model on screen the booklet runs the building study (building.ts) on the shared
 * analysis pool, photographs it with services.renderEnv (images.ts), and runs the full-year energy
 * study through the energy panel's own deps (energy.ts).
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { projectClimateText } from "../../climate/builtin";
import { pickSaveTarget } from "../../export/save";
import { BookletPanel, bstr, type BookletDeps } from "./panel";
import { analysisPool } from "../../analysis";
import { runBuildingStudy } from "./building";
import { bookletEnergyDeps, runBookletEnergy } from "./energy";
import { isAnalysisHidden } from "../../ui/analyses/hidden";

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
    save: async (fileName, pdf) => {
      if (svc.saveFile) return svc.saveFile(fileName, new Uint8Array(await pdf.arrayBuffer()), "pdf");
      const target = await pickSaveTarget(fileName, { name: "PDF", ext: "pdf" }, bstr().build);
      if (!target) return null;
      await target.write(pdf);
      return target.label;
    },
    projectName: () => svc.projectName?.() ?? "",
    startTask: (title, opts) => host.startTask(title, opts),
    onEdit: () => host.markDirty(),
    building: {
      hasModel: () => !!host.model(),
      run: (weather, o) => {
        const model = host.model();
        if (!model) throw new Error("no model");
        const { site, north } = s();
        return runBuildingStudy({ model, site: { lat: site.lat, lon: site.lon, tz: site.tz }, north, weather, sceneRadius: host.viewport.sceneRadius, pool: analysisPool(), signal: o.signal, onProgress: o.onProgress });
      },
      render: async (study, size, o) => {
        const env = svc.renderEnv?.(), model = host.model();
        if (!env || !model) return null;
        // Loaded on first use: the 3D export renderer touches the document (theme) when imported.
        const { renderStudyImages } = await import("./images");
        return renderStudyImages({ env, pool: analysisPool(), model, study, north: s().north, widthPx: size.widthPx, cover: size.cover, front: size.front, signal: o.signal, onProgress: o.onProgress });
      },
      energy: isAnalysisHidden("energyYear") ? undefined : (o) => runBookletEnergy(bookletEnergyDeps(host), o),
    },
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
