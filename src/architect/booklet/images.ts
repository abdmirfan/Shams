/**
 * Pictures of the building study for the booklet, drawn by the app's own 3D export renderer
 * (src/export/render.ts renderView: the viewport's renderer and display mode, offscreen, tiled).
 *
 * Each result map is drawn as the tools draw theirs (pool.draw smooth arrays + resultMaterial with
 * the map's legend) into a temporary group, and photographed from two corners with a parallel
 * (axonometric) camera: from the south-west (south and west façades) and from the north-east
 * (north and east façades), so every façade is seen once. The cover view shows the model alone
 * with the sun path. Everything else in the scene that is not the model, its trees or the sun
 * path (other panels' results, previews, pick overlays) is hidden while the pictures are taken
 * and restored afterwards.
 */
import * as THREE from "three";
import type { SunHoursPool } from "../../analysis";
import { drawGeometry } from "../../analysis/prepare";
import { abortError, nextTask, renderView, type RenderEnv } from "../../export/render";
import { resultMaterial } from "../../viewport/resultmaterial";
import { studyMap, type BuildingStudy, type StudyMap } from "./building";

import { IMAGE_ASPECT, MAP_KEYS, VIEW_BEARING, VIEW_ELEVATION, VIEWS, viewBearings, type StudyImages, type ViewKey } from "./views";

export * from "./views";
export { compassToModel, planCamera } from "./cameras";
import { compassToModel, planCamera } from "./cameras";

/**
 * Parallel camera looking at `box` from a compass bearing and elevation, framed with a margin, at
 * the given aspect (width / height). Z is up.
 */
export function axoCamera(box: THREE.Box3, bearingDeg: number, northDeg: number, aspect: number, elevationDeg = VIEW_ELEVATION, margin = 0.06): THREE.OrthographicCamera {
  const centre = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1);
  const [hx, hy] = compassToModel(bearingDeg, northDeg);
  const el = (elevationDeg * Math.PI) / 180;
  const dir = new THREE.Vector3(hx * Math.cos(el), hy * Math.cos(el), Math.sin(el)).normalize();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, radius * 8);
  cam.up.set(0, 0, 1);
  cam.position.copy(centre).addScaledVector(dir, radius * 3);
  cam.lookAt(centre);
  cam.updateMatrixWorld(true);
  // Extents of the box corners on the camera's right / up axes.
  const inv = cam.matrixWorldInverse;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(inv);
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let hw = ((x1 - x0) / 2) * (1 + margin), hh = ((y1 - y0) / 2) * (1 + margin);
  if (hw / hh < aspect) hw = hh * aspect; else hh = hw / aspect;
  Object.assign(cam, { left: cx - hw, right: cx + hw, top: cy + hh, bottom: cy - hh });
  cam.updateProjectionMatrix();
  return cam;
}

/** Screen angle (radians clockwise from up) of true north in a camera's picture, for the north arrow. */
export function northOnScreen(cam: THREE.Camera, northDeg: number): number {
  const [x, y] = compassToModel(0, northDeg);
  const o = new THREE.Vector3().project(cam), p = new THREE.Vector3(x, y, 0).project(cam);
  // Normalised device coordinates run −1..1 on both axes: scale x by the picture's width / height.
  const c = cam as THREE.OrthographicCamera;
  const aspect = c.isOrthographicCamera ? (c.right - c.left) / (c.top - c.bottom) : (cam as THREE.PerspectiveCamera).aspect ?? 1;
  return Math.atan2((p.x - o.x) * aspect, p.y - o.y);
}

/** Meshes of one map, drawn as the tools draw theirs (smooth colours, ground cells lifted a hair); a surfaces-only map leaves the ground grid out. */
async function mapMeshes(pool: SunHoursPool, study: BuildingStudy, map: StudyMap, lift: number, signal?: AbortSignal): Promise<THREE.Group> {
  const idx = study.grids.map((_, i) => i).filter((i) => !map.surfacesOnly || study.grids[i].kind !== "ground");
  const grids = idx.map((i) => study.grids[i]);
  const arrays = await pool.draw(grids, idx.map((i) => map.values[i]), true, { signal });
  const g = new THREE.Group();
  grids.forEach((grid, i) => {
    const mesh = new THREE.Mesh(drawGeometry(arrays[i]), resultMaterial(map.legend));
    mesh.userData.noAO = true;
    if (grid.kind === "ground") mesh.position.z = lift;
    g.add(mesh);
  });
  return g;
}

function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    (o as THREE.Mesh).geometry?.dispose();
    ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.();
  });
}

/** Hides the other panels' results and overlays (every scene group but the model's, the overlay root's trees and sun path, and `keep`); returns the undo. */
function isolate(env: RenderEnv, keep: THREE.Object3D): () => void {
  const vp = env.vp, saved: [THREE.Object3D, boolean][] = [];
  const hide = (o: THREE.Object3D) => { saved.push([o, o.visible]); o.visible = false; };
  for (const o of vp.scene.children) {
    if (o === vp.modelRoot || o === vp.overlayRoot || o === vp.grid || o === keep) continue;
    // Other panels' results and overlays are groups; lights, the ground plane and the sun's target are not.
    if (o.userData.directDraw || o.type === "Group") hide(o);
  }
  for (const o of vp.overlayRoot.children) if (o !== env.sunPath && o.name !== "trees") hide(o);
  // The climate dots ride in the sun path's group (site overlays); the booklet's sun path is the plain one.
  const dots = env.sunPath.getObjectByName("sunpath-data");
  if (dots) hide(dots);
  return () => { for (const [o, v] of saved) o.visible = v; };
}

async function shoot(env: RenderEnv, cam: THREE.OrthographicCamera, w: number, h: number, results: THREE.Object3D | null, sunPath: boolean, signal?: AbortSignal): Promise<HTMLCanvasElement> {
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d")!;
  await renderView(env, {
    width: w, height: h, camera: cam, showGrid: false, showSunPath: sunPath, background: "white", signal,
    results: results ? { root: results, visible: true } : null,
    onStrip: (canvas, y) => { ctx.drawImage(canvas, 0, y); },
  });
  return out;
}

/** Bounds of the analysis: the model and the result cells (the ground grid reaches past the model). */
export function studyBox(model: THREE.Object3D, study: BuildingStudy): THREE.Box3 {
  const box = new THREE.Box3().setFromObject(model);
  for (const g of study.grids) {
    const c = g.centroids;
    for (let i = 0; i < c.length; i += 3) box.expandByPoint(new THREE.Vector3(c[i], c[i + 1], c[i + 2]));
  }
  return box;
}

/**
 * What the maps frame: the analysed building's own surfaces (context layers get no cells) with
 * the ground around them, so a building among large neighbours is not lost in the picture.
 * Falls back to the whole study.
 */
export function focusBox(model: THREE.Object3D, study: BuildingStudy): THREE.Box3 {
  const all = studyBox(model, study);
  const b = new THREE.Box3();
  for (const g of study.grids) {
    if (g.kind === "ground") continue;
    const c = g.centroids;
    for (let i = 0; i < c.length; i += 3) b.expandByPoint(new THREE.Vector3(c[i], c[i + 1], c[i + 2]));
  }
  if (b.isEmpty()) return all;
  const size = b.getSize(new THREE.Vector3());
  const pad = Math.max(0.3 * Math.max(size.x, size.y), 6);
  b.min.x -= pad; b.min.y -= pad; b.max.x += pad; b.max.y += pad;
  b.min.z = Math.min(b.min.z, all.min.z);
  return b.intersect(all);
}

/** Hides the context layers (meshes and edges); returns the undo. */
function hideContext(model: THREE.Object3D): () => void {
  const saved: THREE.Object3D[] = [];
  model.traverse((o) => { if (o.userData.role === "context" && o.visible) { saved.push(o); o.visible = false; } });
  return () => { for (const o of saved) o.visible = true; };
}

/** Context meshes drawn see-through (their edges stay), so they never hide the building; returns the undo. */
function ghostContext(model: THREE.Object3D): { undo: () => void; any: boolean } {
  const ghost = new THREE.MeshBasicMaterial({ color: 0xaeb5bf, transparent: true, opacity: 0.18, depthWrite: false });
  const saved: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.isEdges || m.userData.role !== "context") return;
    saved.push([m, m.material]);
    m.material = ghost;
  });
  return { any: saved.length > 0, undo: () => { for (const [m, mat] of saved) m.material = mat; ghost.dispose(); } };
}

/**
 * Renders every study picture at `widthPx` (height from IMAGE_ASPECT) and the cover view at
 * `coverPx`. Calls onProgress(done, total) after each picture. Restores the scene on success,
 * failure and cancel.
 */
export async function renderStudyImages(o: {
  env: RenderEnv;
  pool: SunHoursPool;
  model: THREE.Object3D;
  study: BuildingStudy;
  north: number;
  widthPx: number;
  cover: { w: number; h: number };
  /** Compass bearing the building's front faces: every picture looks at it (absent: south-west / north-east views). */
  front?: number | null;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}): Promise<StudyImages> {
  const { env, study } = o;
  const vp = env.vp;
  const w = Math.max(64, Math.round(o.widthPx)), h = Math.max(48, Math.round(w / IMAGE_ASPECT));
  const box = focusBox(o.model, study);
  const bear = o.front == null ? { ...VIEW_BEARING } : viewBearings(o.front);
  const cams = { sw: axoCamera(box, bear.sw, o.north, w / h), ne: axoCamera(box, bear.ne, o.north, w / h) };
  const root = new THREE.Group();
  root.name = "booklet-results";
  root.userData.directDraw = true;
  root.visible = false;
  vp.scene.add(root);
  const restore = isolate(env, root);
  let ghost: ReturnType<typeof ghostContext> | null = null;
  const keys = MAP_KEYS.filter((k) => studyMap(study, k));
  const total = keys.length * VIEWS.length + 2;
  let done = 0;
  const maps = {} as StudyImages["maps"];
  try {
    const lift = vp.sceneRadius * 2e-4;
    ghost = ghostContext(o.model);
    const ghosted = ghost.any;
    for (const key of keys) {
      if (o.signal?.aborted) throw abortError();
      const g = await mapMeshes(o.pool, study, studyMap(study, key)!, lift, o.signal);
      root.clear();
      root.add(g);
      try {
        const shots = (maps[key] = {} as Record<ViewKey, HTMLCanvasElement>);
        for (const v of VIEWS) {
          shots[v] = await shoot(env, cams[v], w, h, root, false, o.signal);
          o.onProgress?.(++done, total);
          await nextTask();
        }
      } finally {
        root.remove(g);
        disposeGroup(g);
      }
    }
    ghost.undo();
    ghost = null;
    // Cover: the whole model (context included) with its sun path, from the south-west.
    const coverBox = studyBox(o.model, study).union(new THREE.Box3().setFromObject(env.sunPath));
    const cw = Math.max(64, Math.round(o.cover.w)), ch = Math.max(48, Math.round(o.cover.h));
    const coverCam = axoCamera(coverBox, bear.sw, o.north, cw / ch, 25, 0.03);
    const cover = await shoot(env, coverCam, cw, ch, null, true, o.signal);
    o.onProgress?.(++done, total);
    // Plan of the building alone, north up, for the middle of the booklet's wind roses.
    let plan: HTMLCanvasElement | null = null;
    const planCam = planCamera(study, o.north);
    if (planCam) {
      const px = Math.max(128, Math.min(1200, Math.round(o.cover.w * 0.6)));
      const show = hideContext(o.model);
      try { plan = await shoot(env, planCam, px, px, null, false, o.signal); } finally { show(); }
    }
    return { maps, cover, plan, ghosted, bearing: bear, north: { sw: northOnScreen(cams.sw, o.north), ne: northOnScreen(cams.ne, o.north) } };
  } finally {
    ghost?.undo();
    restore();
    vp.scene.remove(root);
    disposeGroup(root);
    vp.requestRender();
  }
}
