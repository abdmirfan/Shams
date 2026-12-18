/**
 * Offscreen render of the 3D view at any pixel size.
 *
 * Draws with the viewport's own renderer and display pipeline (composer with
 * GTAO, tone mapping and dither, then the direct-draw overlays: results,
 * grid, sun path), so an export looks like the screen. Images larger than
 * the GPU allows (or than is sensible for memory) are drawn in tiles with
 * camera.setViewOffset; tiles overlap by a margin wider than the ambient
 * occlusion radius and are cropped, so AO shows no seams (see tiles.ts).
 *
 * Tiles are grouped in rows ("strips"); each finished strip is handed to the
 * caller (PNG stream, JPEG canvas or PDF band), so memory stays bounded.
 * The function yields to the browser after every tile and can be cancelled.
 *
 * Exports always draw lines, labels and shadows for a light backdrop
 * (setCaptureLight), whatever the UI theme, as the project thumbnail does.
 */
import * as THREE from "three";
import type { Viewport } from "../viewport/viewport";
import { setCaptureLight } from "../theme";
import { paintBackground, type GradientStops } from "./draw2d";
import { planTiles } from "./tiles";
import { FatLines, lineScale, MIN_LINE_SCALE } from "./lines";
import { exportLabels, sunPathShown } from "../viewport/sunpath";
import { startReadback, type PendingReadback } from "./readback";

export type ExportCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera;

export interface RenderEnv {
  vp: Viewport;
  /** True when the display mode draws through the composer (Rendered, Arctic: AO). */
  usesComposer: boolean;
  /** The sun-path group (shown or hidden per export). */
  sunPath: THREE.Object3D;
  /** Other reference drawings with text and lines (the site wind rose): sharper labels and print line weights too. */
  extras?: THREE.Object3D[];
}

export interface ViewJob {
  width: number;
  height: number;
  /** Camera to draw with. Default: the viewport camera, widened to the export's aspect. */
  camera?: ExportCamera;
  showGrid: boolean;
  showSunPath: boolean;
  /** Leave out the model's context objects (userData.role "context"), and so their shadows. */
  hideContext?: boolean;
  /** Result meshes to show or hide while drawing (default: as they are). */
  results?: { root: THREE.Object3D; visible: boolean } | null;
  /** "none" keeps the alpha channel (transparent PNG). */
  background: "none" | "white" | GradientStops;
  /** 2D overlays in output pixels, drawn on every strip; `project` maps a model point to output pixels. */
  overlay?: (ctx: CanvasRenderingContext2D, project: (p: THREE.Vector3) => { x: number; y: number }) => void;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Called with each finished strip (rows y..y+h of the image), top to bottom. */
  onStrip: (canvas: HTMLCanvasElement, y: number, h: number) => Promise<void> | void;
}

export function abortError() {
  return new DOMException("Export cancelled", "AbortError");
}

export const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));

/** Largest buffer the GPU can render into and read back. */
export function gpuMaxSize(r: THREE.WebGLRenderer): number {
  const gl = r.getContext();
  const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | number[];
  return Math.min(r.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, dims[0], dims[1]);
}

/**
 * Tile limits: single renders up to 2048 px (was 4096; the composer's float targets
 * with 4x MSAA cost ~32 bytes a pixel, so AO modes stop at 2048 px).
 */
export function tileLimit(r: THREE.WebGLRenderer, usesComposer: boolean) {
  // 2048 px in every mode: the copy out of the GPU is asynchronous (readback.ts), but the draw of
  // one tile is still one step, and WebGL1 keeps the one-step copy (64 MB for a 4096 px tile).
  void usesComposer;
  return Math.min(gpuMaxSize(r), 2048);
}

interface SavedCamera {
  restore(): void;
}

/** Widens the camera to a new aspect so it still shows everything the screen shows. */
function fitAspect(cam: ExportCamera, aspect: number): SavedCamera {
  if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) {
    const c = cam as THREE.PerspectiveCamera;
    const fov = c.fov, a0 = c.aspect;
    if (aspect < a0) c.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * (a0 / aspect)));
    c.aspect = aspect;
    c.updateProjectionMatrix();
    return { restore: () => { c.fov = fov; c.aspect = a0; c.clearViewOffset(); c.updateProjectionMatrix(); } };
  }
  const c = cam as THREE.OrthographicCamera;
  const { left, right, top, bottom } = c;
  const hh = (top - bottom) / 2, hw = (right - left) / 2, a0 = hw / hh;
  const cy = (top + bottom) / 2, cx = (left + right) / 2;
  const nh = aspect >= a0 ? hh : hw / aspect;
  c.top = cy + nh; c.bottom = cy - nh;
  c.left = cx - nh * aspect; c.right = cx + nh * aspect;
  c.updateProjectionMatrix();
  return { restore: () => { Object.assign(c, { left, right, top, bottom }); c.clearViewOffset(); c.updateProjectionMatrix(); } };
}

/** Ambient-occlusion reach in output pixels: tiles overlap by at least this much. */
function aoMarginPx(vp: Viewport, cam: ExportCamera, H: number): number {
  const radius = Math.max(vp.sceneRadius * 0.04, 0.4); // as in display.ts
  let ppu: number;
  if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) {
    const c = cam as THREE.PerspectiveCamera;
    // Nearest likely geometry: half-way to the target (closer surfaces get a bigger radius).
    const d = Math.max(c.position.distanceTo(vp.nav.target) * 0.5, c.near * 10);
    ppu = H / (2 * d * Math.tan(THREE.MathUtils.degToRad(c.fov / 2)));
  } else {
    const c = cam as THREE.OrthographicCamera;
    ppu = (H * c.zoom) / (c.top - c.bottom);
  }
  // + the denoise blur (radius 8 px at 1x, more on large buffers) and a safety band.
  return Math.ceil(radius * ppu * 1.25 + 32);
}

export async function renderView(env: RenderEnv, job: ViewJob): Promise<void> {
  const { vp } = env;
  // Large models: every display chunk on the GPU first, or the image would miss parts of the model.
  await vp.displayReady();
  const r = vp.renderer;
  const W = Math.round(job.width), H = Math.round(job.height);
  const cam = job.camera ?? vp.camera;
  const saved = job.camera ? null : fitAspect(cam, W / H);
  cam.clearViewOffset();
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();

  // Model point -> output pixel, for overlays (full frame, no tile offset).
  const projM = cam.projectionMatrix.clone();
  const viewM = cam.matrixWorldInverse.clone();
  const project = (p: THREE.Vector3) => {
    const v = p.clone().applyMatrix4(viewM).applyMatrix4(projM);
    return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
  };

  const limit = tileLimit(r, env.usesComposer);
  const margin = env.usesComposer ? aoMarginPx(vp, cam, H) : 0;
  const plan = planTiles(W, H, { singleMax: limit, tileMax: limit, margin });

  // Freeze the on-screen loop: the canvas is ours until the export ends.
  const draw = vp.renderOverride ?? ((rr: THREE.WebGLRenderer, s: THREE.Scene, c: THREE.Camera) => rr.render(s, c));
  const override = vp.renderOverride;
  vp.renderOverride = () => {};
  const gridVisible = vp.grid.visible;
  const sunPathVisible = env.sunPath.visible;
  const resultsVisible = job.results?.root.visible;
  vp.grid.visible = job.showGrid;
  env.sunPath.visible = sunPathShown(job.showSunPath); // off while another drawing (the domes) stands in its place
  if (job.results) job.results.root.visible = job.results.visible;
  const hiddenContext: THREE.Object3D[] = [];
  if (job.hideContext) {
    vp.modelRoot.traverse((o) => {
      if (o.visible && o.userData.role === "context") { o.visible = false; hiddenContext.push(o); }
    });
  }
  const dither = W * H <= 16e6; // banding is invisible on print-size images; skip the cost there
  // Print line weights: edges, grid and sun path scale with the export's
  // pixel ratio (WebGL lines are always 1 px), and sun-path labels get a
  // sharper texture (no card behind them).
  const k = lineScale(W, H, vp.container.clientWidth, vp.container.clientHeight);
  const fat = k >= MIN_LINE_SCALE
    ? new FatLines(vp.scene, [{ root: vp.modelRoot, weight: 1 }, { root: vp.grid, weight: 0.75 }, { root: env.sunPath, weight: 1 }, ...(env.extras ?? []).map((root) => ({ root, weight: 1 }))], k)
    : null;
  const labels = exportLabels(env.sunPath, k);
  const extraLabels = (env.extras ?? []).map((root) => exportLabels(root, k));
  const resultLabels = job.results ? exportLabels(job.results.root, k) : null; // text in a result drawing (the domes' compass)
  let done = 0;
  try {
    setCaptureLight(true);
    vp.setExportSize({ w: plan.bufferW, h: plan.bufferH });
    fat?.setResolution(plan.bufferW, plan.bufferH);
    for (const strip of plan.strips) {
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = strip.h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      if (job.background !== "none") await paintBackground(ctx, W, H, strip.y, strip.h, job.background, dither, nextTask);
      for (const t of plan.tiles) {
        if (t.y !== strip.y) continue;
        if (job.signal?.aborted) throw abortError();
        setCaptureLight(true); // an autosave thumbnail may have switched it off between tiles
        if (plan.single) cam.clearViewOffset();
        else cam.setViewOffset(W, H, t.rx, t.ry, t.rw, t.rh);
        cam.updateProjectionMatrix();
        fat?.apply();
        labels.apply();
        extraLabels.forEach((l) => l.apply());
        resultLabels?.apply();
        if (fat) {
          r.setRenderTarget(null);
          r.clearStencil();
        }
        let pending: PendingReadback;
        try {
          draw(r, vp.scene, cam);
          // Start the copy in the same task as the draw (the WebGL canvas does not keep its
          // pixels); the GPU-to-CPU transfer then finishes without blocking (readback.ts).
          pending = startReadback(r, { x: t.cropX, y: t.cropY, w: t.w, h: t.h }, ctx, t.x, t.y - strip.y, nextTask);
        } finally {
          fat?.restore();
          labels.restore();
          extraLabels.forEach((l) => l.restore());
          resultLabels?.restore();
        }
        await pending();
        job.onProgress?.(++done, plan.tiles.length);
        await nextTask();
      }
      if (job.overlay) {
        ctx.save();
        ctx.translate(0, -strip.y);
        job.overlay(ctx, project);
        ctx.restore();
      }
      if (job.signal?.aborted) throw abortError();
      await job.onStrip(canvas, strip.y, strip.h);
      canvas.width = canvas.height = 0; // free the strip now, not at the next GC
    }
  } finally {
    fat?.dispose();
    labels.dispose();
    extraLabels.forEach((l) => l.dispose());
    resultLabels?.dispose();
    vp.grid.visible = gridVisible;
    env.sunPath.visible = sunPathVisible;
    if (job.results && resultsVisible != null) job.results.root.visible = resultsVisible;
    for (const o of hiddenContext) o.visible = true;
    if (saved) saved.restore();
    else {
      cam.clearViewOffset();
      cam.updateProjectionMatrix();
    }
    vp.renderOverride = override;
    vp.setExportSize(null);
    setCaptureLight(false);
    vp.invalidateShadows();
  }
}

/** Tile count for a job (for progress before the render starts). */
export function tileCount(env: RenderEnv, W: number, H: number): number {
  const limit = tileLimit(env.vp.renderer, env.usesComposer);
  return planTiles(W, H, { singleMax: limit, tileMax: limit, margin: env.usesComposer ? 96 : 0 }).tiles.length;
}
