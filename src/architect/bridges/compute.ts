/**
 * One thermal-bridge calculation (runs in the worker, worker.ts; in place in Node tests):
 * build the junction's section, solve it twice and derive
 *  - L2D = Phi / (theta_i - theta_e), the 2-D thermal coupling coefficient (W/m·K), with the
 *    ISO 6946 surface resistances (EN ISO 10211:2017 clause 10.3 / ISO 14683);
 *  - psi = L2D - sum(U_j l_j) in the external and in the internal dimension system;
 *  - f_Rsi = (theta_si,min - theta_e) / (theta_i - theta_e), the lowest inside-surface
 *    temperature factor with Rsi = 0.25 m²K/W on every inside surface (ISO 10211 clause 11,
 *    ISO 13788 4.4.1);
 *  - the mesh check of ISO 10211 clause 6.2 (heat flow with the grid halved in each direction
 *    differs by less than 1 %) and the heat balance;
 *  - a raster of the temperature field, the material edges and isotherms for the picture.
 */
import { buildGrid, nodeXY, solve, temperatureAt, type Environment, type Solution } from "./solver";
import { MESH_NORMAL, refined, type MeshOptions } from "./mesh";
import { buildJunction, THETA_E, THETA_I, type Flank, type JunctionInput, type JunctionType } from "./junctions";
import { RSI_MOULD, RSI_MOULD_GLAZING } from "./layers";

export interface BridgeJob {
  input: JunctionInput;
  mesh?: MeshOptions;
  /** Also solve on a mesh twice as coarse to report the ISO 10211 6.2 mesh check (default true). */
  meshCheck?: boolean;
  /** Raster cells across the picture's longer side (default 120). */
  raster?: number;
}

export interface Plot {
  view: { x0: number; y0: number; x1: number; y1: number };
  nx: number;
  ny: number;
  /** Temperatures (°C) of the raster cells, row by row from the bottom; NaN = air. */
  temps: number[];
  /** Material and surface edges in the view: x0, y0, x1, y1 per segment. */
  edges: number[];
  /** Isotherms: level (°C) and segments (x0, y0, x1, y1 ...). */
  isotherms: { level: number; seg: number[] }[];
}

export interface BridgeResult {
  type: JunctionType;
  L2D: number;
  psiExt: number;
  psiInt: number;
  flanks: Flank[];
  fRsi: number;
  /** Where the lowest inside-surface temperature is (m, model coordinates). */
  fRsiAt: [number, number];
  /** Heat-flow balance of the main run (relative; ~1e-10). */
  balance: number;
  nodes: number;
  iterations: number;
  /** Relative change of L2D between the coarse (n/2) and the used mesh; null when not checked. */
  meshChange: number | null;
  /** The same change in psi, W/(m·K) (psi moves by the change of L2D: the flanks are the same); null when not checked. */
  meshPsiChange: number | null;
  ms: number;
  info?: Record<string, number>;
  plot: Plot;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Heat flow from the interior environments (W/m). */
function interiorFlow(s: Solution, envs: Environment[]): number {
  return s.envFlow.reduce((a, q, e) => a + (envs[e].interior ? q : 0), 0);
}

export function runBridge(job: BridgeJob): BridgeResult {
  const t0 = now();
  const jm = buildJunction(job.input);
  const mesh = job.mesh ?? MESH_NORMAL;
  const model = jm.model;
  const grid = buildGrid(model, mesh);
  const main = solve(model, { ...mesh, grid });
  const dT = THETA_I - THETA_E;
  const L2D = interiorFlow(main, model.envs) / dT;
  const psi = (k: "lExt" | "lInt") => L2D - jm.flanks.reduce((s, f) => s + f.U * f[k], 0);
  // Surface-temperature run: Rsi = 0.25 on every inside surface, 0.13 on glazing and frames (the window panel).
  const mouldEnvs = model.envs.map((e) => (e.interior ? { ...e, rs: { side: RSI_MOULD, up: RSI_MOULD, down: RSI_MOULD }, rsGlazing: RSI_MOULD_GLAZING } : e));
  const mould = solve(model, { ...mesh, grid, envs: mouldEnvs, start: main.T });
  let fRsi = Infinity, at: [number, number] = [0, 0];
  for (const sn of mould.surfaces) {
    if (!mouldEnvs[sn.env].interior || model.materials[sn.mat].noSurfaceCheck) continue;
    const f = (mould.T[sn.node] - THETA_E) / dT;
    if (f < fRsi) { fRsi = f; at = nodeXY(grid, sn.node); }
  }
  let meshChange: number | null = null, meshPsiChange: number | null = null;
  if (job.meshCheck !== false) {
    const coarse = solve(model, refined(mesh, 0.5));
    const L2 = interiorFlow(coarse, model.envs) / dT;
    meshChange = Math.abs(L2D - L2) / Math.abs(L2D);
    meshPsiChange = Math.abs(L2D - L2);
  }
  const plot = makePlot(main, jm.view, job.raster ?? 120);
  return {
    type: job.input.type, L2D, psiExt: psi("lExt"), psiInt: psi("lInt"), flanks: jm.flanks,
    fRsi, fRsiAt: at, balance: main.balance, nodes: main.nodes, iterations: main.iterations + mould.iterations,
    meshChange, meshPsiChange, ms: now() - t0, info: jm.info, plot,
  };
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Raster, edges and isotherms of the solution inside the view window. */
export function makePlot(s: Solution, view: Plot["view"], across: number): Plot {
  const W = view.x1 - view.x0, H = view.y1 - view.y0;
  const h = Math.max(W, H) / across;
  const nx = Math.max(2, Math.round(W / h)), ny = Math.max(2, Math.round(H / h));
  const dx = W / nx, dy = H / ny;
  const temps: number[] = new Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = temperatureAt(s, view.x0 + (i + 0.5) * dx, view.y0 + (j + 0.5) * dy);
    temps[i + j * nx] = Number.isFinite(v) ? Math.round(v * 100) / 100 : NaN;
  }
  // Edges between cells of different kind (material, air, void), clipped to the view and merged.
  const { xs, ys, cell } = s.grid;
  const gx = xs.length - 1, gy = ys.length - 1;
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= gx || j >= gy ? -1 : cell[i + j * gx]);
  const solidish = (c: number) => c >= 0;
  const edges: number[] = [];
  const inX = (x: number) => x >= view.x0 - 1e-9 && x <= view.x1 + 1e-9;
  const inY = (y: number) => y >= view.y0 - 1e-9 && y <= view.y1 + 1e-9;
  // Vertical edges at x = xs[i], merged along j.
  for (let i = 0; i <= gx; i++) {
    if (!inX(xs[i])) continue;
    let start = -1;
    for (let j = 0; j <= gy; j++) {
      const a = j < gy ? at(i - 1, j) : -1, b = j < gy ? at(i, j) : -1;
      const on = j < gy && a !== b && (solidish(a) || solidish(b));
      if (on && start < 0) start = j;
      if (!on && start >= 0) {
        const y0 = Math.max(ys[start], view.y0), y1 = Math.min(ys[j], view.y1);
        if (y1 > y0) edges.push(r4(xs[i]), r4(y0), r4(xs[i]), r4(y1));
        start = -1;
      }
    }
  }
  for (let j = 0; j <= gy; j++) {
    if (!inY(ys[j])) continue;
    let start = -1;
    for (let i = 0; i <= gx; i++) {
      const a = i < gx ? at(i, j - 1) : -1, b = i < gx ? at(i, j) : -1;
      const on = i < gx && a !== b && (solidish(a) || solidish(b));
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        const x0 = Math.max(xs[start], view.x0), x1 = Math.min(xs[i], view.x1);
        if (x1 > x0) edges.push(r4(x0), r4(ys[j]), r4(x1), r4(ys[j]));
        start = -1;
      }
    }
  }
  // Isotherms by marching squares on the raster cell centres.
  const isotherms: Plot["isotherms"] = [];
  for (let level = 2; level < 20; level += 2) {
    const seg: number[] = [];
    for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
      const v = [temps[i + j * nx], temps[i + 1 + j * nx], temps[i + 1 + (j + 1) * nx], temps[i + (j + 1) * nx]];
      if (v.some((t) => !Number.isFinite(t))) continue;
      const X = [i, i + 1, i + 1, i], Y = [j, j, j + 1, j + 1];
      const pts: number[] = [];
      for (let e = 0; e < 4; e++) {
        const a = v[e], b = v[(e + 1) % 4];
        if ((a < level) !== (b < level)) {
          const u = (level - a) / (b - a);
          const x = X[e] + u * (X[(e + 1) % 4] - X[e]), y = Y[e] + u * (Y[(e + 1) % 4] - Y[e]);
          pts.push(r4(view.x0 + (x + 0.5) * dx), r4(view.y0 + (y + 0.5) * dy));
        }
      }
      // Two crossings: one segment; four (saddle): two segments in order.
      for (let p = 0; p + 3 < pts.length; p += 4) seg.push(pts[p], pts[p + 1], pts[p + 2], pts[p + 3]);
    }
    if (seg.length) isotherms.push({ level, seg });
  }
  return { view, nx, ny, temps, edges, isotherms };
}
