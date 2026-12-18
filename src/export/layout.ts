/**
 * Studio sheet layout (millimetres, origin top-left). Pure; mirrored for
 * Arabic so the reading order runs right to left (main view on the right).
 *
 * Landscape: title bar across the top; the main 3D view on the left two
 * thirds; a column with the sun-hours map, its statistics, the method note
 * and credits, and the title block at the bottom.
 * Portrait: the main view across the top half; below it the map and its
 * statistics on one side, notes and the title block on the other.
 */

import * as THREE from "three";

export interface Rect { x: number; y: number; w: number; h: number }

export interface SheetLayout {
  /** Page size, mm. */
  w: number;
  h: number;
  /** Design unit: 1 on A3, scales text and spacing with the paper. */
  u: number;
  margin: number;
  title: Rect;
  view: Rect;
  map: Rect | null;
  stats: Rect | null;
  notes: Rect;
  titleBlock: Rect;
}

export function sheetLayout(w: number, h: number, hasMap: boolean, rtl = false, statRows = 7): SheetLayout {
  const u = Math.max(0.85, Math.min(w, h) / 297);
  const m = 10 * u;
  const gap = 6 * u;
  const titleH = 14 * u;
  const top = m + titleH + 6 * u; // room for image captions above the images
  const bottom = h - m;
  const tbH = 44 * u;
  let view: Rect, map: Rect | null = null, stats: Rect | null = null, notes: Rect, titleBlock: Rect;

  if (w >= h) {
    const colW = Math.min(Math.max((w - 2 * m - gap) * 0.34, 90 * u), w - 2 * m - gap - 100 * u);
    view = { x: m, y: top, w: w - 2 * m - gap - colW, h: bottom - top };
    const cx = m + view.w + gap;
    titleBlock = { x: cx, y: bottom - tbH, w: colW, h: tbH };
    let y = top;
    if (hasMap) {
      const mh = Math.min(colW * 0.78, (bottom - top) * 0.46);
      map = { x: cx, y, w: colW, h: mh };
      y += mh + 3 * u;
      stats = { x: cx, y, w: colW, h: Math.max(30, 6 + 3.6 * statRows) * u }; // title + one 3.6 u row per statistic
      y += stats.h + 2 * u;
    }
    notes = { x: cx, y, w: colW, h: Math.max(0, titleBlock.y - 3 * u - y) };
  } else {
    view = { x: m, y: top, w: w - 2 * m, h: (bottom - top) * 0.5 };
    const y1 = view.y + view.h + gap + 6 * u;
    const colW = (w - 2 * m - gap) / 2;
    const rx = m + colW + gap;
    titleBlock = { x: rx, y: bottom - tbH, w: colW, h: tbH };
    if (hasMap) {
      const mh = Math.min(colW * 0.85, (bottom - y1) * 0.62);
      map = { x: m, y: y1, w: colW, h: mh };
      stats = { x: m, y: y1 + mh + 3 * u, w: colW, h: Math.max(0, bottom - (y1 + mh + 3 * u)) };
      notes = { x: rx, y: y1 - 6 * u, w: colW, h: Math.max(0, titleBlock.y - 3 * u - (y1 - 6 * u)) };
    } else {
      notes = { x: m, y: y1 - 6 * u, w: colW, h: bottom - (y1 - 6 * u) };
    }
  }
  const title = { x: m, y: m, w: w - 2 * m, h: titleH };
  const flip = (r: Rect | null): Rect | null => (r && rtl ? { ...r, x: w - r.x - r.w } : r);
  return {
    w, h, u, margin: m, title,
    view: flip(view)!, map: flip(map), stats: flip(stats), notes: flip(notes)!, titleBlock: flip(titleBlock)!,
  };
}

/** Top-down orthographic camera, true north up, fitted around a box with a small margin. */
export function mapCamera(box: THREE.Box3, northDir: THREE.Vector3, aspect: number, reserveEnd = 0, rtl = false): THREE.OrthographicCamera {
  const c = box.getCenter(new THREE.Vector3());
  const n = new THREE.Vector3(northDir.x, northDir.y, 0).normalize();
  const e = new THREE.Vector3(n.y, -n.x, 0); // east = north turned 90 deg clockwise (seen from above)
  let hw = 0, hh = 0;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) {
    const d = new THREE.Vector3(x - c.x, y - c.y, 0);
    hw = Math.max(hw, Math.abs(d.dot(e)));
    hh = Math.max(hh, Math.abs(d.dot(n)));
  }
  // reserveEnd: share of the width kept free at the end side for the legend.
  const half = Math.max(hh, hw / (aspect * (1 - reserveEnd)), 1) * 1.1;
  const shift = e.clone().multiplyScalar(reserveEnd * half * aspect * (rtl ? -1 : 1));
  c.add(shift);
  const depth = Math.max(box.max.z - box.min.z, 1);
  const span = Math.max(half * aspect, half, depth) * 20;
  const cam = new THREE.OrthographicCamera(-half * aspect, half * aspect, half, -half, 0.01, span * 2);
  cam.up.copy(n);
  cam.position.set(c.x, c.y, box.max.z + span);
  cam.lookAt(c.x, c.y, c.z);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}
