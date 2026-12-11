/**
 * Registry entry for the massing editor (src/ui/analyses/index.ts, tab "sun").
 *
 * Host services used, each optional (DESIGN.md has the exact requests to the main build):
 *   services.replaceModel(file)   puts Massing.noorlink in as the project's model, keeping the
 *                                 view and carried settings, like a live-link update;
 *   services.weatherText / climateText   the climate file for the live radiation;
 *   services.saveFile             not usable (kinds are 3dm / ifc / epw): the fallback saves the
 *                                 .noorlink through the export save dialog (pickSaveTarget).
 * Everything else comes from the AnalysisHost contract (viewport, model, site, markDirty).
 */
import * as THREE from "three";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import type { ImportReport } from "../../import/types";
import { projectClimateText } from "../../climate/builtin";
import { pickSaveTarget } from "../../export/save";
import { MassClient } from "./client";
import { MassEditor } from "./editor";
import { LAYERS } from "./mesh";
import type { Block } from "./model";
import { MassingPanel, mstr, type MassingDeps, type ReplaceResult } from "./panel";
import { isMassingReport, worldOffset, type Vec3 } from "./placement";

/** The host service this module asks the main build for (structural: absent in older builds). */
export interface MassingHostServices {
  replaceModel?(file: File, opts?: { keepView?: boolean }): Promise<ReplaceResult>;
}

const MASS_LAYERS = new Set<string>(Object.values(LAYERS));

export function massingDeps(host: AnalysisHost): MassingDeps {
  const svc = host.services as AnalysisHost["services"] & MassingHostServices;
  const client = new MassClient();
  const hidden = new Set<THREE.Object3D>();
  const report = () => host.model()?.userData.report as ImportReport | undefined;
  const deps: MassingDeps & { client: MassClient } = {
    client,
    modelInfo: () => {
      const r = report();
      const isMassing = isMassingReport(r);
      return { fileName: r?.fileName ?? null, isMassing, offset: isMassing && r ? worldOffset(r) : ([0, 0, 0] as Vec3) };
    },
    north: () => host.site().north,
    climateKey: () => {
      const s = host.site();
      const f = svc.futureClimate?.();
      return `${s.site.id}@${s.release ?? ""}#${f?.status === "applied" ? f.label : ""}`;
    },
    climateText: async () => {
      if (svc.weatherText) return svc.weatherText();
      if (svc.climateText) return svc.climateText();
      const s = host.site();
      return projectClimateText(s.site.id, s.release ?? undefined);
    },
    compute: (req, text) => client.compute(req, text),
    ...(svc.replaceModel ? { replaceModel: (file: File) => svc.replaceModel!(file, { keepView: true }) } : {}),
    saveModelFile: async (name, data) => {
      const t = await pickSaveTarget(name, { name: "Noor model (.noorlink)", ext: "noorlink" }, mstr().saveFile);
      if (!t) return null;
      await t.write(new Blob([data as BlobPart]));
      return t.label;
    },
    hideModelLayers: (hide) => {
      if (!hide) {
        for (const o of hidden) o.visible = true;
        hidden.clear();
      } else {
        host.model()?.traverse((o) => {
          if (MASS_LAYERS.has(o.userData.layer) && o.visible && !hidden.has(o)) {
            o.visible = false;
            hidden.add(o);
          }
        });
      }
      host.viewport.invalidateShadows();
      host.requestRender();
    },
    viewCentre: () => {
      const t = host.viewport.nav.target;
      const off = deps.modelInfo().offset;
      return [t.x - off[0], t.y - off[1]];
    },
    setBounds: (blocks: Block[], fit: boolean) => setViewBounds(host, blocks, fit),
    confirm: (msg) => (typeof window !== "undefined" ? window.confirm(msg) : false),
    markDirty: () => host.markDirty(),
    makeEditor: (eh) => new MassEditor(host.viewport, eh),
  };
  return deps;
}

/** No model in the scene: the massing's extent sets the view bounds (grid, sun path, shadow box). */
function setViewBounds(host: AnalysisHost, blocks: Block[], fit: boolean) {
  if (!blocks.length || host.model()) return;
  const THREE_ = THREE;
  const box = new THREE_.Box3(new THREE_.Vector3(-10, -10, 0), new THREE_.Vector3(10, 10, 6));
  for (const b of blocks) {
    const r = Math.hypot(b.w, b.d) / 2;
    box.expandByPoint(new THREE_.Vector3(b.x - r, b.y - r, 0));
    box.expandByPoint(new THREE_.Vector3(b.x + r, b.y + r, b.base + b.floors * b.floorHeight));
  }
  host.viewport.setBounds(box);
  if (fit) host.viewport.fit();
  host.viewport.invalidateShadows();
}

export const MASSING_MODULE: AnalysisModule = {
  id: "massing",
  tab: "sun",
  title: () => mstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const deps = massingDeps(host) as MassingDeps & { client: MassClient };
    const panel = new MassingPanel(deps);
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      dispose: () => { panel.dispose(); deps.client.dispose(); },
      isRunning: () => panel.isRunning(),
      getSettings: () => panel.getSettings(),
      applySettings: (x) => panel.applySettings(x),
      onModelChange: () => panel.onModelChange(),
    };
  },
};
