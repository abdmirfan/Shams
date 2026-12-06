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

export function sheetLayout(w: number, h: number, hasMap: boolean, rtl = false): SheetLayout {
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
      stats = { x: cx, y, w: colW, h: 30 * u };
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
