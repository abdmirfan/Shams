/**
 * Registry entry for the shading device designer (src/ui/analyses/index.ts, tab "reports").
 * Adapts the app's AnalysisHost to the panel's optional dependencies; any host
 * service that is not there yet simply hides the matching control.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { astr } from "../i18n";
import { loadBuiltinClimate } from "../../climate/builtin";
import { ShadingDesignerPanel, type ShadingDeps } from "./panel";
import type { HostServices } from "../../ui/analyses/services";
import { zUpFileAxes } from "./fileaxes";

export function shadingDeps(host: AnalysisHost): ShadingDeps {
  const sv: HostServices = host.services ?? {};
  return {
    site: () => {
      const s = host.site();
      return { lat: s.site.lat, lon: s.site.lon, tz: s.site.tz, northDeg: s.north };
    },
    // Until the host's climate service exists, use the built-in file of the project's site and release.
    climate: sv.climate ?? (async () => {
      const s = host.site();
      const c = await loadBuiltinClimate(s.site.id, s.release ?? undefined);
      return { dni: c.data.dni, dryBulb: c.data.dryBulb, label: c.label };
    }),
    pickGlass: sv.pickGlass,
    preview: sv.preview
      ? (meshes) => sv.preview!(meshes && meshes.map((m) => ({ name: m.name, corners: m.corners.flat(), quads: m.quads as [number, number, number, number][] })))
      : undefined,
    save: sv.saveFile ? (name, data, kind) => sv.saveFile!(name, data, kind) : undefined,
    rhino: sv.rhino as ShadingDeps["rhino"],
    // IFC and Rhino are Z-up: a Y-up source is turned Z-up (zUpFileAxes), and the export note says so.
    toFile: sv.toFile ? zUpFileAxes(sv.toFile) : undefined,
    onEdit: () => host.markDirty(),
  };
}

export const SHADING_MODULE: AnalysisModule = {
  id: "shadingDesigner",
  tab: "reports",
  title: () => astr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new ShadingDesignerPanel(shadingDeps(host));
    return {
      render: (el) => panel.renderPanel(el),
      dispose: () => panel.dispose(),
      // Never reads the model during a run: a picked window is copied into the settings when picked.
      isRunning: () => false,
      // Hidden behind another tool: take the preview solids away; shown again: redraw them.
      setActive: (on) => (on ? panel.refresh() : shadingDeps(host).preview?.(null)),
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s as never),
      onModelChange: () => panel.refresh(),
    };
  },
};
