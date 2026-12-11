/**
 * Two-dimensional steady-state heat conduction on a rectilinear, non-uniform grid
 * (EN ISO 10211:2017 numerical model), written for Noor's thermal-bridge tool.
 *
 * Geometry: an ordered list of axis-aligned rectangles ("regions"), each either a solid
 * material (conductivity lambda, W/m·K) or an environment (air temperature theta and a
 * surface resistance Rs, m²K/W, that may depend on which way the surface faces). Later
 * regions paint over earlier ones. Space covered by no region is void: its faces are
 * adiabatic, as are the outer faces of the bounding box (ISO 10211 cut-off planes).
 *
 * Discretisation: every rectangle edge is a grid line, so each grid cell holds one material.
 * The grid is refined between those lines with a geometric grading (mesh.ts). Unknowns are the
 * temperatures at the grid nodes (vertex-centred finite volumes): each node's control volume is
 * made of the quarter cells around it, and a material interface always lies on a node line,
 * so node temperatures at interfaces and surfaces are computed directly (no extrapolation).
 * The conductance of the link between two neighbouring nodes is the sum over the (up to two)
 * half-cells beside the link of lambda · (half-cell width across the link) / (link length):
 * conduction in series across an interface is resolved exactly by the node sitting on it, which
 * is what the harmonic-mean face conductance achieves in a cell-centred scheme.
 *
 * Boundaries: a cell face between a solid cell and an environment cell is a surface. Each of
 * its two end nodes receives half the face length as a surface conductance (len/2)/Rs to the
 * environment temperature. Rs = 0 prescribes the surface temperature (Dirichlet).
 *
 * Solution: the system is symmetric positive definite (5-point stencil on the full node grid;
 * inactive and prescribed nodes are identity rows). Preconditioned conjugate gradients with a
 * modified incomplete Cholesky (MIC(0), relaxation omega = 0.95) preconditioner, to a relative
 * residual of 1e-11 by default; the heat balance (sum of all boundary heat flows) is reported so
 * callers can check it. Before solving, every solid part must reach an environment through
 * conduction links, else the problem has no unique solution and a RangeError is thrown.
 */
import { gradedLines, type MeshOptions } from "./mesh";

export interface Box { x0: number; y0: number; x1: number; y1: number }

export interface SolidRegion extends Box { kind: "solid"; mat: number }
export interface EnvRegion extends Box { kind: "env"; env: number }
export type Region = SolidRegion | EnvRegion;

export interface Material {
  /** Conductivity (W/m·K), > 0. */
  lambda: number;
  /** Material id (library id or a special id such as "window-panel"). */
  id: string;
  /** Surfaces of this material are left out of the f_Rsi minimum (dummy window panel). */
  noSurfaceCheck?: boolean;
  /** Glazing or a window frame (or its dummy panel): its surfaces take the environment's rsGlazing when set. */
  glazing?: boolean;
}

/** Surface resistance by the direction of the surface's outward normal (from the solid into the air). */
export interface SurfaceRs {
  /** Vertical surfaces (normal along x). */
  side: number;
  /** Surface facing up (normal +y): a floor seen from the room above, a roof's top. */
  up: number;
  /** Surface facing down (normal -y): a ceiling seen from the room below, a soffit. */
  down: number;
}

export interface Environment {
  /** Air (or prescribed surface) temperature, °C. */
  theta: number;
  rs: SurfaceRs;
  /** An interior (heated) space: its surfaces count for f_Rsi. */
  interior: boolean;
  /** Surface resistance on glazing materials in every direction, instead of rs (ISO 13788: 0.13 on glazing and frames in the f_Rsi run). */
  rsGlazing?: number;
}

export interface Model {
  materials: Material[];
  envs: Environment[];
  regions: Region[];
  /** Plan section (all surfaces vertical): every surface uses rs.side. */
  plan?: boolean;
}

export interface Grid {
  xs: Float64Array;
  ys: Float64Array;
  /** Per cell (i + j·nx): material index >= 0, environment -2 - env, void -1. */
  cell: Int32Array;
}

export interface Solution {
  grid: Grid;
  /** Node temperatures (i + j·(nx+1)), NaN for nodes that touch no solid. */
  T: Float64Array;
  /** Heat flow from each environment into the solid (W/m), per environment. */
  envFlow: number[];
  /** Sum of envFlow relative to the sum of their absolute values (should be ~0). */
  balance: number;
  iterations: number;
  residual: number;
  nodes: number;
  /** Surface nodes: node index, environment, solid material of the surface, Rs used. */
  surfaces: SurfaceNode[];
}

export interface SurfaceNode { node: number; env: number; mat: number }

const EPS = 1e-9;
export const VOID = -1;
export const envCode = (e: number) => -2 - e;
export const isEnv = (c: number) => c <= -2;
export const envOf = (c: number) => -2 - c;

/** Grid lines through every region edge, refined by mesh.ts. */
export function buildGrid(model: Model, opts: MeshOptions): Grid {
  const xsBase: number[] = [], ysBase: number[] = [];
  for (const r of model.regions) {
    if (!(r.x1 > r.x0 && r.y1 > r.y0)) throw new RangeError("empty region");
    xsBase.push(r.x0, r.x1);
    ysBase.push(r.y0, r.y1);
  }
  const xs = Float64Array.from(gradedLines(xsBase, opts));
  const ys = Float64Array.from(gradedLines(ysBase, opts));
  const nx = xs.length - 1, ny = ys.length - 1;
  const cell = new Int32Array(nx * ny).fill(VOID);
  // Paint regions in order: find the index ranges of cells whose centre lies inside.
  const lo = (a: Float64Array, v: number) => { let k = 0; while (k < a.length && a[k] < v - EPS) k++; return k; };
  for (const r of model.regions) {
    const i0 = lo(xs, r.x0), i1 = lo(xs, r.x1), j0 = lo(ys, r.y0), j1 = lo(ys, r.y1);
    const code = r.kind === "solid" ? r.mat : envCode(r.env);
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) cell[i + j * nx] = code;
  }
  return { xs, ys, cell };
}

export interface SolveOptions extends MeshOptions {
  tol?: number;
  maxIter?: number;
  /** Override of the environments (same count), e.g. Rsi = 0.25 for the f_Rsi run. */
  envs?: Environment[];
  /** Reuse a grid built by buildGrid for this model. */
  grid?: Grid;
  /** Starting temperatures (a Solution's T on the same grid), e.g. the psi run for the f_Rsi run. */
  start?: Float64Array;
}

export function solve(model: Model, opts: SolveOptions): Solution {
  const grid = opts.grid ?? buildGrid(model, opts);
  const envs = opts.envs ?? model.envs;
  const { xs, ys, cell } = grid;
  const nx = xs.length - 1, ny = ys.length - 1, NX = nx + 1, N = NX * (ny + 1);
  for (const m of model.materials) if (!(m.lambda > 0)) throw new RangeError(`conductivity of ${m.id} must be > 0`);
  const cellAt = (i: number, j: number) => (i < 0 || j < 0 || i >= nx || j >= ny ? VOID : cell[i + j * nx]);
  // Link conductances: east (k -> k+1) and north (k -> k+NX).
  const ge = new Float64Array(N), gn = new Float64Array(N);
  const diag = new Float64Array(N), rhs = new Float64Array(N);
  const active = new Uint8Array(N);
  // Dirichlet: sum of prescribed values and their count per node.
  const dirSum = new Float64Array(N), dirCnt = new Uint16Array(N), dirEnv = new Int32Array(N).fill(-1);
  // Robin: conductance to each environment, kept per node for the heat-flow sums.
  const robin: { node: number; env: number; g: number; mat: number }[] = [];
  for (let j = 0; j < ny; j++) {
    const dy = ys[j + 1] - ys[j];
    for (let i = 0; i < nx; i++) {
      const c = cell[i + j * nx];
      if (c < 0) continue;
      const dx = xs[i + 1] - xs[i];
      const lam = model.materials[c].lambda;
      const k00 = i + j * NX, k10 = k00 + 1, k01 = k00 + NX, k11 = k01 + 1;
      active[k00] = active[k10] = active[k01] = active[k11] = 1;
      const gx = (lam * dy) / 2 / dx, gy = (lam * dx) / 2 / dy;
      ge[k00] += gx; ge[k01] += gx; gn[k00] += gy; gn[k10] += gy;
      // Surfaces of this cell towards environment cells.
      const face = (nb: number, a: number, b: number, len: number, dir: "side" | "up" | "down") => {
        if (!isEnv(nb)) return;
        const e = envOf(nb);
        const env = envs[e];
        const rs = env.rsGlazing != null && model.materials[c].glazing ? env.rsGlazing : model.plan ? env.rs.side : env.rs[dir];
        if (rs <= 0) {
          for (const k of [a, b]) { dirSum[k] += env.theta; dirCnt[k]++; dirEnv[k] = e; }
        } else {
          robin.push({ node: a, env: e, g: len / 2 / rs, mat: c }, { node: b, env: e, g: len / 2 / rs, mat: c });
        }
      };
      face(cellAt(i - 1, j), k00, k01, dy, "side");
      face(cellAt(i + 1, j), k10, k11, dy, "side");
      face(cellAt(i, j - 1), k00, k10, dx, "down");
      face(cellAt(i, j + 1), k01, k11, dx, "up");
    }
  }
  for (const r of robin) { diag[r.node] += r.g; rhs[r.node] += r.g * envs[r.env].theta; }
  const fixed = new Uint8Array(N), T = new Float64Array(N);
  for (let k = 0; k < N; k++) if (dirCnt[k]) { fixed[k] = 1; T[k] = dirSum[k] / dirCnt[k]; }
  // Assemble: diagonal from links; links to fixed nodes go to the right-hand side.
  for (let k = 0; k < N; k++) {
    const g1 = ge[k], g2 = gn[k];
    if (g1) {
      diag[k] += g1; diag[k + 1] += g1;
      if (fixed[k + 1] && !fixed[k]) rhs[k] += g1 * T[k + 1];
      if (fixed[k] && !fixed[k + 1]) rhs[k + 1] += g1 * T[k];
    }
    if (g2) {
      diag[k] += g2; diag[k + NX] += g2;
      if (fixed[k + NX] && !fixed[k]) rhs[k] += g2 * T[k + NX];
      if (fixed[k] && !fixed[k + NX]) rhs[k + NX] += g2 * T[k];
    }
  }
  // Matrix used by CG: off-diagonals -ge/-gn between two free nodes; identity rows elsewhere.
  const free = (k: number) => active[k] && !fixed[k];
  const ae = new Float64Array(N), an = new Float64Array(N), ad = new Float64Array(N), b = new Float64Array(N);
  let anyFree = false;
  for (let k = 0; k < N; k++) {
    if (!free(k)) { ad[k] = 1; b[k] = 0; continue; }
    anyFree = true;
    ad[k] = diag[k]; b[k] = rhs[k];
    if (ge[k] && free(k + 1)) ae[k] = -ge[k];
    if (gn[k] && free(k + NX)) an[k] = -gn[k];
  }
  // A free node that only touches adiabatic faces and fixed nodes still has diag > 0 (links to fixed nodes).
  for (let k = 0; k < N; k++) if (free(k) && !(ad[k] > 0)) throw new RangeError("a solid region has no boundary condition (no surface to an environment)");
  // A solid island with no surface to any environment (floating) gives a singular, consistent
  // system that CG would return unchanged: find it by a flood fill from the boundary nodes.
  {
    const reached = new Uint8Array(N), stack: number[] = [];
    for (const r of robin) if (!reached[r.node]) { reached[r.node] = 1; stack.push(r.node); }
    for (let k = 0; k < N; k++) if (fixed[k] && !reached[k]) { reached[k] = 1; stack.push(k); }
    while (stack.length) {
      const k = stack.pop()!;
      const go = (g: number, o: number) => { if (g && !reached[o]) { reached[o] = 1; stack.push(o); } };
      go(ge[k], k + 1);
      if (k >= 1) go(ge[k - 1], k - 1);
      go(gn[k], k + NX);
      if (k >= NX) go(gn[k - NX], k - NX);
    }
    for (let k = 0; k < N; k++) if (free(k) && !reached[k]) throw new RangeError("a solid region has no boundary condition (no surface to an environment)");
  }
  let iterations = 0, residual = 0;
  const x = new Float64Array(N);
  if (anyFree) {
    // Start from the mean environment temperature.
    const t0 = envs.reduce((s, e) => s + e.theta, 0) / Math.max(1, envs.length);
    const st = opts.start && opts.start.length === N ? opts.start : null;
    for (let k = 0; k < N; k++) if (free(k)) x[k] = st && Number.isFinite(st[k]) ? st[k] : t0;
    const r = pcg(ad, ae, an, b, x, NX, opts.tol ?? 1e-11, opts.maxIter ?? 20000);
    iterations = r.iterations; residual = r.residual;
  }
  for (let k = 0; k < N; k++) {
    if (fixed[k]) continue;
    T[k] = active[k] ? x[k] : NaN;
  }
  // Heat flows into the solid from each environment.
  const envFlow = new Array(envs.length).fill(0);
  for (const r of robin) envFlow[r.env] += r.g * (envs[r.env].theta - T[r.node]);
  // Prescribed nodes: the heat they deliver is the net conduction out of them into free/other nodes.
  for (let k = 0; k < N; k++) {
    if (!fixed[k]) continue;
    let q = 0;
    const link = (g: number, other: number) => { if (g) q += g * (T[k] - T[other]); };
    if (k + 1 < N) link(ge[k], k + 1);
    if (k - 1 >= 0) link(ge[k - 1], k - 1);
    if (k + NX < N) link(gn[k], k + NX);
    if (k - NX >= 0) link(gn[k - NX], k - NX);
    envFlow[dirEnv[k]] += q;
  }
  const abs = envFlow.reduce((s, v) => s + Math.abs(v), 0);
  const balance = abs > 0 ? envFlow.reduce((s, v) => s + v, 0) / abs : 0;
  let nodes = 0;
  for (let k = 0; k < N; k++) if (active[k]) nodes++;
  const seen = new Set<string>();
  const surfaces: SurfaceNode[] = [];
  for (const r of robin) {
    const key = `${r.node}:${r.env}:${r.mat}`;
    if (seen.has(key)) continue;
    seen.add(key);
    surfaces.push({ node: r.node, env: r.env, mat: r.mat });
  }
  return { grid, T, envFlow, balance, iterations, residual, nodes, surfaces };
}

/**
 * PCG with IC(0) on the 5-point matrix given by its diagonal ad, east coupling ae[k] (k, k+1)
 * and north coupling an[k] (k, k+NX). Solves in place into x. For the 5-point pattern, IC(0)
 * keeps only the diagonal of the factor: M = (D + L) D⁻¹ (D + Lᵀ),
 * d_k = a_kk - ae[k-1]² / d_{k-1} - an[k-NX]² / d_{k-NX}.
 */
export function pcg(ad: Float64Array, ae: Float64Array, an: Float64Array, b: Float64Array, x: Float64Array, NX: number, tol: number, maxIter: number, omega = 0.95): { iterations: number; residual: number } {
  const N = ad.length;
  const d = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    let v = ad[k];
    if (k >= 1 && ae[k - 1]) v -= (ae[k - 1] * (ae[k - 1] + omega * an[k - 1])) / d[k - 1];
    if (k >= NX && an[k - NX]) v -= (an[k - NX] * (an[k - NX] + omega * ae[k - NX])) / d[k - NX];
    d[k] = v > 1e-14 * ad[k] ? v : ad[k];
  }
  const mul = (v: Float64Array, out: Float64Array) => {
    for (let k = 0; k < N; k++) out[k] = ad[k] * v[k];
    for (let k = 0; k + 1 < N; k++) { const a = ae[k]; if (a) { out[k] += a * v[k + 1]; out[k + 1] += a * v[k]; } }
    for (let k = 0; k + NX < N; k++) { const a = an[k]; if (a) { out[k] += a * v[k + NX]; out[k + NX] += a * v[k]; } }
  };
  const prec = (r: Float64Array, z: Float64Array) => {
    // Forward: (D + L) y = r.
    for (let k = 0; k < N; k++) {
      let v = r[k];
      if (k >= 1) v -= ae[k - 1] * z[k - 1];
      if (k >= NX) v -= an[k - NX] * z[k - NX];
      z[k] = v / d[k];
    }
    // Scale by D: w = D y; backward (D + Lᵀ) z = w  ->  z_k = y_k - (ae[k] z_{k+1} + an[k] z_{k+NX}) / d_k.
    for (let k = N - 1; k >= 0; k--) {
      let v = 0;
      if (k + 1 < N) v += ae[k] * z[k + 1];
      if (k + NX < N) v += an[k] * z[k + NX];
      z[k] -= v / d[k];
    }
  };
  const r = new Float64Array(N), z = new Float64Array(N), p = new Float64Array(N), q = new Float64Array(N);
  mul(x, q);
  let bn = 0;
  for (let k = 0; k < N; k++) { r[k] = b[k] - q[k]; bn += b[k] * b[k]; }
  bn = Math.sqrt(bn) || 1;
  prec(r, z);
  p.set(z);
  let rz = 0;
  for (let k = 0; k < N; k++) rz += r[k] * z[k];
  let it = 0, res = 0;
  for (; it < maxIter; it++) {
    let rn = 0;
    for (let k = 0; k < N; k++) rn += r[k] * r[k];
    res = Math.sqrt(rn) / bn;
    if (res < tol) break;
    mul(p, q);
    let pq = 0;
    for (let k = 0; k < N; k++) pq += p[k] * q[k];
    const alpha = rz / pq;
    for (let k = 0; k < N; k++) { x[k] += alpha * p[k]; r[k] -= alpha * q[k]; }
    prec(r, z);
    let rz2 = 0;
    for (let k = 0; k < N; k++) rz2 += r[k] * z[k];
    const beta = rz2 / rz;
    rz = rz2;
    for (let k = 0; k < N; k++) p[k] = z[k] + beta * p[k];
  }
  if (!(res < tol)) throw new Error(`solver did not converge (residual ${res.toExponential(2)} after ${it} iterations)`);
  return { iterations: it, residual: res };
}

/** Index of the interval [a[i], a[i+1]] holding v (clamped). */
function interval(a: Float64Array, v: number): number {
  let lo = 0, hi = a.length - 2;
  if (v <= a[0]) return 0;
  if (v >= a[a.length - 1]) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid] <= v) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/**
 * Temperature at a point by bilinear interpolation of the node temperatures of the cell that holds it.
 * A point on a grid line uses its node values directly; NaN outside the solid.
 */
export function temperatureAt(s: Solution, x: number, y: number): number {
  const { xs, ys, cell } = s.grid;
  const nx = xs.length - 1, NX = nx + 1;
  const i = interval(xs, x), j = interval(ys, y);
  // A point on a cell edge may sit next to an environment cell: try the neighbours too.
  const cands: [number, number][] = [[i, j]];
  if (Math.abs(x - xs[i]) < EPS && i > 0) cands.push([i - 1, j]);
  if (Math.abs(x - xs[i + 1]) < EPS && i + 1 < nx) cands.push([i + 1, j]);
  for (const [ci, cj] of [...cands]) {
    if (Math.abs(y - ys[cj]) < EPS && cj > 0) cands.push([ci, cj - 1]);
    if (Math.abs(y - ys[cj + 1]) < EPS && cj + 1 < ys.length - 1) cands.push([ci, cj + 1]);
  }
  for (const [ci, cj] of cands) {
    if (cell[ci + cj * nx] < 0) continue;
    const u = (x - xs[ci]) / (xs[ci + 1] - xs[ci]), v = (y - ys[cj]) / (ys[cj + 1] - ys[cj]);
    const k = ci + cj * NX;
    const T = s.T;
    return (1 - u) * (1 - v) * T[k] + u * (1 - v) * T[k + 1] + (1 - u) * v * T[k + NX] + u * v * T[k + NX + 1];
  }
  return NaN;
}

/** Coordinates of node k. */
export function nodeXY(g: Grid, k: number): [number, number] {
  const NX = g.xs.length;
  return [g.xs[k % NX], g.ys[Math.floor(k / NX)]];
}
