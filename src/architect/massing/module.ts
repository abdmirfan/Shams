/**
 * Registry entry for the massing editor (src/ui/analyses/index.ts, tab "sun").
 *
 * Host services used, each optional (src/ui/analyses/services.ts):
 *   services.replaceModel(file, { keepView: true })   puts Massing.noorlink in as the project's
 *                                 model, keeping the view and carried settings, like a live-link
 *                                 update ({ held } while an analysis runs: retried later);
 *   services.clearModel()         takes it out when every block is deleted (false while busy);
 *   services.saveFile(name, bytes, "noorlink")   "Save as model file" without replaceModel
 *                                 (the export save dialog directly when even that is missing);
 *   services.weatherText / climateText   the climate file for the live radiation.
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
import { MassingPanel, mstr, type MassingDeps } from "./panel";
import { isMassingReport, worldOffset, type Vec3 } from "./placement";

const MASS_LAYERS = new Set<string>(Object.values(LAYERS));

export function massingDeps(host: AnalysisHost): MassingDeps {
  const svc = host.services;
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
    // The panel always names the file Massing.noorlink (MASSING_FILE): the host carries layer settings over when the file name matches,
    // and placement.ts recognises the massing by it. Our own replace fires onModelChange too; the
    // panel sees isMassing stay true and keeps its committed key.
    ...(svc.replaceModel ? { replaceModel: (file: File) => svc.replaceModel!(file, { keepView: true }) } : {}),
    ...(svc.clearModel ? { clearModel: () => svc.clearModel!() } : {}),
    abortCompute: () => client.abort(),
    saveModelFile: async (name, data) => {
      if (svc.saveFile) return svc.saveFile(name, data, "noorlink");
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
  tab: "model",
  title: () => mstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const deps = massingDeps(host) as MassingDeps & { client: MassClient };
    const panel = new MassingPanel(deps);
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      leavePanel: () => panel.leavePanel(),
      dispose: () => { panel.dispose(); deps.client.dispose(); },
      isRunning: () => panel.isRunning(),
      getSettings: () => panel.getSettings(),
      applySettings: (x) => panel.applySettings(x),
      onModelChange: () => panel.onModelChange(),
    };
  },
};
