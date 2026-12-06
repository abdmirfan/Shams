/**
 * Tile planner for large image exports.
 *
 * A big image is drawn as a grid of tiles with camera.setViewOffset. Each
 * tile is rendered with an overlap margin on every side and only its core is
 * kept, so screen-space effects (ambient occlusion and its denoise blur) see
 * the same neighbourhood as in a single render and show no seams.
 *
 * Every tile is rendered into a buffer of the same size (core + 2 x margin),
 * so the renderer and its post-processing targets are allocated once. Edge
 * tiles simply render a little beyond the image; those pixels are thrown away.
 */

export interface Tile {
  col: number;
  row: number;
  /** Core rectangle in the output image (pixels kept). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Rectangle rendered, in output-image pixels (may extend past the image edges). */
  rx: number;
  ry: number;
  rw: number;
  rh: number;
  /** Where the core starts inside the rendered rectangle. */
  cropX: number;
  cropY: number;
}

export interface TilePlan {
  width: number;
  height: number;
  /** One render, no tiling. */
  single: boolean;
  cols: number;
  rows: number;
  margin: number;
  /** Render buffer size for every tile. */
  bufferW: number;
  bufferH: number;
  tiles: Tile[];
  /** Row bands (y, h) of the output, one per tile row: strips are encoded as they finish. */
  strips: { y: number; h: number }[];
}

export interface TileOptions {
  /** Largest image drawn in one render (GPU limits, memory). */
  singleMax: number;
  /** Largest render buffer for a tile, margins included. */
  tileMax: number;
  /** Overlap margin in pixels on each side of a tile's core. */
  margin: number;
}

/** Splits n into k near-equal integer parts; returns the k+1 boundaries. */
function splits(n: number, k: number): number[] {
  const b: number[] = [];
  for (let i = 0; i <= k; i++) b.push(Math.floor((i * n) / k));
  return b;
}

export function planTiles(width: number, height: number, o: TileOptions): TilePlan {
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  if (W <= o.singleMax && H <= o.singleMax) {
    return {
      width: W, height: H, single: true, cols: 1, rows: 1, margin: 0, bufferW: W, bufferH: H,
      tiles: [{ col: 0, row: 0, x: 0, y: 0, w: W, h: H, rx: 0, ry: 0, rw: W, rh: H, cropX: 0, cropY: 0 }],
      strips: [{ y: 0, h: H }],
    };
  }
  // The margin may not eat most of the tile: keep at least half of it as core.
  const margin = Math.max(0, Math.min(Math.round(o.margin), Math.floor(o.tileMax / 4)));
  const coreMax = o.tileMax - 2 * margin;
  const cols = Math.ceil(W / coreMax);
  const rows = Math.ceil(H / coreMax);
  const xs = splits(W, cols);
  const ys = splits(H, rows);
  let maxW = 0;
  let maxH = 0;
  for (let i = 0; i < cols; i++) maxW = Math.max(maxW, xs[i + 1] - xs[i]);
  for (let j = 0; j < rows; j++) maxH = Math.max(maxH, ys[j + 1] - ys[j]);
  const bufferW = maxW + 2 * margin;
  const bufferH = maxH + 2 * margin;
  const tiles: Tile[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = xs[i], y = ys[j];
      tiles.push({
        col: i, row: j, x, y, w: xs[i + 1] - x, h: ys[j + 1] - y,
        rx: x - margin, ry: y - margin, rw: bufferW, rh: bufferH, cropX: margin, cropY: margin,
      });
    }
  }
  return {
    width: W, height: H, single: false, cols, rows, margin, bufferW, bufferH, tiles,
    strips: ys.slice(0, -1).map((y, j) => ({ y, h: ys[j + 1] - y })),
  };
}
