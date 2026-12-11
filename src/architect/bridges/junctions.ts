/**
 * Parametric 2-D sections of typical Iraqi junctions, built from library constructions
 * (as ModelLayer stacks from layers.ts) and the user's dimensions. Each builder returns the
 * solver model (rectangles of materials and air spaces), the flanking elements with their U
 * and their lengths in the external and internal dimension systems, and a view window for the
 * picture. Coordinates in metres; x grows from the outside face of the wall inwards, y up.
 *
 * Model rules (EN ISO 10211:2017): cut-off planes at CUT = 1.5 m (>= 1 m and >= 3 times the
 * flanking element's thickness) from the junction, adiabatic; the floor between two heated
 * storeys is not a flanking element (no heat loss through it). Interior air 20 °C, exterior 0 °C.
 *
 * Dimension systems (ISO 13789 / ISO 14683): external = lengths on the outside faces, storey
 * heights floor-to-floor (the slab edge counted in the wall); internal = lengths between the
 * finished inside faces, floor and slab thicknesses left out. Window junctions are the same in
 * both systems.
 */
import type { Environment, Model, Region } from "./solver";
import { RSE, RSI_CEILING, RSI_FLOOR, RSI_SIDE, thicknessOf, uOf, type ModelLayer } from "./layers";

export const CUT = 1.5;
/** Interior and exterior air temperatures of every model (°C). */
export const THETA_I = 20, THETA_E = 0;

export type JunctionType = "slab" | "balcony" | "roof" | "window" | "corner" | "ground";
export const JUNCTION_TYPES: JunctionType[] = ["slab", "balcony", "roof", "window", "corner", "ground"];
export type Lintel = "concrete" | "steel" | "none";

export interface JunctionInput {
  type: JunctionType;
  /** Wall layers outside first (insulation already inserted). */
  wall: ModelLayer[];
  /** Roof layers, top (outside) first. */
  roof: ModelLayer[];
  /** Intermediate floor layers, lower face first. */
  floor: ModelLayer[];
  /** Ground floor layers, lower face first. */
  groundFloor: ModelLayer[];
  /** EPS/XPS conductivity for the slab-edge insulation (W/m·K) and its thickness (m, 0 = none). */
  insLambda: number;
  edgeInsulation: number;
  parapet: number;
  lintel: Lintel;
  lintelHeight: number;
  /** Distance of the window frame's outer face from the wall's outer face (m). */
  windowSetback: number;
  balconyDepth: number;
  thermalBreak: boolean;
  /** Floor width B (m) of the building for the ground model. */
  floorWidth: number;
  groundLambda: number;
  /** Library conductivities of reinforced concrete (concrete lintel), steel (steel lintel) and plain concrete (foundation wall), W/m·K. */
  rcLambda: number;
  steelLambda: number;
  plainLambda: number;
}

export interface Flank {
  key: "wall" | "roof" | "window" | "floor";
  U: number;
  lExt: number;
  lInt: number;
}

export interface JunctionModel {
  model: Model;
  flanks: Flank[];
  view: { x0: number; y0: number; x1: number; y1: number };
  /** Extra numbers to show (ground: U_g by ISO 13370). */
  info?: Record<string, number>;
}

/** Dummy window panel: ISO 10077-2's insulating panel, lambda 0.035 W/m·K, frame depth 70 mm. */
export const PANEL_LAMBDA = 0.035, PANEL_DEPTH = 0.07;
/** Equivalent conductivity assumed for a load-bearing balcony thermal break, 80 mm thick (W/m·K; Noor's stated assumption). */
export const BREAK_LAMBDA = 0.15, BREAK_WIDTH = 0.08;
/** IPE 100 steel lintel beams: height, flange width, flange and web thickness (m). */
const IPE = { h: 0.1, b: 0.055, tf: 0.0057, tw: 0.0041 };
/** Ground model: finished floor 0.15 m above outside ground, foundation 0.8 m deep. */
export const FLOOR_RAISE = 0.15, FOUNDATION_DEPTH = 0.8;

class Builder {
  materials: Model["materials"] = [];
  regions: Region[] = [];
  private index = new Map<string, number>();
  mat(id: string, lambda: number, noSurfaceCheck = false): number {
    const key = `${id}|${lambda}|${noSurfaceCheck}`;
    let k = this.index.get(key);
    if (k == null) { k = this.materials.length; this.materials.push({ id, lambda, noSurfaceCheck }); this.index.set(key, k); }
    return k;
  }
  solid(mat: number, x0: number, y0: number, x1: number, y1: number) {
    if (x1 - x0 > 1e-9 && y1 - y0 > 1e-9) this.regions.push({ kind: "solid", mat, x0, y0, x1, y1 });
  }
  env(env: number, x0: number, y0: number, x1: number, y1: number) {
    if (x1 - x0 > 1e-9 && y1 - y0 > 1e-9) this.regions.push({ kind: "env", env, x0, y0, x1, y1 });
  }
  layer(l: ModelLayer) { return this.mat(l.material, l.lambda); }
  /** Vertical stack of wall layers from x0 over y0..y1 (outside first). */
  wallX(wall: ModelLayer[], x0: number, y0: number, y1: number) {
    let x = x0;
    for (const l of wall) { this.solid(this.layer(l), x, y0, x + l.thickness, y1); x += l.thickness; }
  }
  /** Horizontal stack of layers from y0 upwards (lower face first) over x0..x1. */
  stackY(layers: ModelLayer[], y0: number, x0: number, x1: number) {
    let y = y0;
    for (const l of layers) { this.solid(this.layer(l), x0, y, x1, y + l.thickness); y += l.thickness; }
  }
  model(envs: Environment[], plan = false): Model { return { materials: this.materials, envs, regions: this.regions, plan }; }
}

const EXT: Environment = { theta: THETA_E, rs: { side: RSE, up: RSE, down: RSE }, interior: false };
const INT: Environment = { theta: THETA_I, rs: { side: RSI_SIDE, up: RSI_FLOOR, down: RSI_CEILING }, interior: true };
const INT_SIDE: Environment = { theta: THETA_I, rs: { side: RSI_SIDE, up: RSI_SIDE, down: RSI_SIDE }, interior: true };

/** Index of the load-bearing layer: the thickest concrete or masonry layer (else the thickest). */
export function structuralIndex(layers: ModelLayer[], prefer = /^concrete|^brick|^block|^stone|^limestone/): number {
  let best = -1;
  layers.forEach((l, i) => { if (prefer.test(l.material) && (best < 0 || l.thickness > layers[best].thickness)) best = i; });
  if (best >= 0) return best;
  layers.forEach((l, i) => { if (best < 0 || l.thickness > layers[best].thickness) best = i; });
  return best;
}

const RC = /^concrete/;
const offsetOf = (layers: ModelLayer[], i: number) => thicknessOf(layers.slice(0, i));

/** Concrete layer of a slab stack (lower face first): [y0, y1] and the layer. */
function slabCore(layers: ModelLayer[]): { y0: number; y1: number; layer: ModelLayer; index: number } {
  const i = structuralIndex(layers, RC);
  const y0 = offsetOf(layers, i);
  return { y0, y1: y0 + layers[i].thickness, layer: layers[i], index: i };
}

function check(inp: JunctionInput) {
  const pos = (v: number, what: string) => { if (!(v > 0)) throw new RangeError(`${what} must be > 0`); };
  pos(thicknessOf(inp.wall), "wall thickness");
}

/** Intermediate floor through the wall (slab edge), optionally with a balcony cantilever. */
function slabJunction(inp: JunctionInput, balcony: boolean): JunctionModel {
  const b = new Builder();
  const W = inp.wall, t = thicknessOf(W), F = inp.floor, f = thicknessOf(F);
  const s = structuralIndex(W), xs0 = offsetOf(W, s);
  const core = slabCore(F);
  const D = balcony ? inp.balconyDepth : 0;
  const yTop = f + CUT, yBot = -CUT;
  // Air first, solids over them.
  b.env(0, -D - 0.05, yBot, 0, yTop);
  b.env(1, t, yBot, t + CUT, 0);
  b.env(1, t, f, t + CUT, yTop);
  b.wallX(W, 0, yBot, yTop);
  b.stackY(F, 0, t, t + CUT);
  const rc = b.layer(core.layer);
  if (!balcony) {
    // The slab runs through the structural and inner layers to the outer layers (render, ETICS),
    // with optional insulation on its edge.
    const e = Math.min(inp.edgeInsulation, Math.max(0, t - xs0 - 0.05));
    b.solid(rc, xs0 + e, core.y0, t, core.y1);
    if (e > 0) b.solid(b.mat("edge-insulation", inp.insLambda), xs0, core.y0, xs0 + e, core.y1);
  } else {
    // The slab runs through the whole wall and out as a balcony with the floor's finishes on top.
    b.stackY(F, 0, -D, 0);
    b.solid(rc, -D, core.y0, t, core.y1);
    // Finishes above the slab inside the wall line belong to the wall above.
    if (inp.thermalBreak) b.solid(b.mat("thermal-break", BREAK_LAMBDA), -BREAK_WIDTH, core.y0, 0, core.y1);
  }
  const U = uOf(W, RSI_SIDE, RSE);
  const view = { x0: -Math.min(D, 0.7) - 0.12, y0: -0.6, x1: t + 0.6, y1: f + 0.6 };
  return { model: b.model([EXT, INT]), flanks: [{ key: "wall", U, lExt: 2 * CUT + f, lInt: 2 * CUT }], view };
}

/** Roof slab bearing on the wall, with an optional parapet. */
function roofJunction(inp: JunctionInput): JunctionModel {
  const b = new Builder();
  const W = inp.wall, t = thicknessOf(W), R = inp.roof.slice().reverse(), r = thicknessOf(R);
  const s = structuralIndex(W), xs0 = offsetOf(W, s);
  const core = slabCore(R);
  const p = Math.max(0, inp.parapet);
  const yBot = -CUT, top = r + p;
  b.env(0, -0.05, yBot, 0, top + 0.05);
  b.env(0, -0.05, r, t + CUT, top + 0.05);
  b.env(1, t, yBot, t + CUT, 0);
  // Wall up to the top of the slab, or to the parapet's top.
  const wallTop = p > 0 ? top : core.y1;
  b.wallX(W, 0, yBot, wallTop);
  // Roof build-up: inside the room, and (no parapet) over the wall's inner layers up to the outer layers.
  b.stackY(R, 0, t, t + CUT);
  const rc = b.layer(core.layer);
  const e = Math.min(inp.edgeInsulation, Math.max(0, t - xs0 - 0.05));
  b.solid(rc, xs0 + e, core.y0, t, core.y1);
  if (e > 0) b.solid(b.mat("edge-insulation", inp.insLambda), xs0, core.y0, xs0 + e, core.y1);
  if (p === 0) {
    // Layers above the slab (membrane, fill, tiles) continue over the wall head to the outer layers,
    // and the outer layers (render) run up to the roof's top.
    const above = R.slice(core.index + 1);
    b.stackY(above, core.y1, xs0, t);
    let x = 0;
    for (const l of W.slice(0, s)) { b.solid(b.layer(l), x, core.y1, x + l.thickness, r); x += l.thickness; }
  }
  const Uw = uOf(W, RSI_SIDE, RSE), Ur = uOf(R, RSI_CEILING, RSE);
  return {
    model: b.model([EXT, INT]),
    flanks: [
      { key: "wall", U: Uw, lExt: CUT + r, lInt: CUT },
      { key: "roof", U: Ur, lExt: CUT + t, lInt: CUT },
    ],
    view: { x0: -0.12, y0: -0.6, x1: t + 0.6, y1: top + 0.12 },
  };
}

/** Window head with a lintel (vertical section), or the jamb/reveal without one (plan section). */
function windowJunction(inp: JunctionInput): JunctionModel {
  const b = new Builder();
  const W = inp.wall, t = thicknessOf(W);
  const s = structuralIndex(W), xs0 = offsetOf(W, s), xs1 = xs0 + W[s].thickness;
  const ws = Math.min(Math.max(0, inp.windowSetback), t - PANEL_DEPTH), we = ws + PANEL_DEPTH;
  b.env(0, -0.05, 0, 0, CUT);
  b.env(0, -0.05, -CUT, ws, 0);
  b.env(1, we, -CUT, t + 0.05, 0);
  b.env(1, t, 0, t + 0.05, CUT);
  b.wallX(W, 0, 0, CUT);
  if (inp.lintel === "concrete") {
    b.solid(b.mat("concrete-reinforced", inp.rcLambda), xs0, 0, xs1, Math.max(0.05, inp.lintelHeight));
  } else if (inp.lintel === "steel") {
    const st = b.mat("steel", inp.steelLambda);
    for (const x0 of [xs0, xs1 - IPE.b]) {
      b.solid(st, x0, 0, x0 + IPE.b, IPE.tf);
      b.solid(st, x0, IPE.h - IPE.tf, x0 + IPE.b, IPE.h);
      const xm = x0 + IPE.b / 2 - IPE.tw / 2;
      b.solid(st, xm, IPE.tf, xm + IPE.tw, IPE.h - IPE.tf);
    }
  }
  b.solid(b.mat("window-panel", PANEL_LAMBDA, true), ws, -CUT, we, 0);
  const Uw = uOf(W, RSI_SIDE, RSE);
  const Up = 1 / (RSI_SIDE + PANEL_DEPTH / PANEL_LAMBDA + RSE);
  return {
    model: b.model([EXT, INT_SIDE], inp.lintel === "none"),
    flanks: [
      { key: "wall", U: Uw, lExt: CUT, lInt: CUT },
      { key: "window", U: Up, lExt: CUT, lInt: CUT },
    ],
    view: { x0: -0.12, y0: -0.4, x1: t + 0.12, y1: 0.5 },
  };
}


/** External corner of two walls of the same construction (plan section). */
function cornerJunction(inp: JunctionInput): JunctionModel {
  const b = new Builder();
  const W = inp.wall, t = thicknessOf(W), end = t + CUT;
  b.env(0, -0.05, -0.05, 0, end);
  b.env(0, -0.05, -0.05, end, 0);
  b.env(1, t, t, end, end);
  let a = 0;
  for (const l of W) {
    const m = b.layer(l), c = a + l.thickness;
    b.solid(m, a, a, c, end);
    b.solid(m, a, a, end, c);
    a = c;
  }
  const U = uOf(W, RSI_SIDE, RSE);
  return { model: b.model([EXT, INT_SIDE], true), flanks: [{ key: "wall", U, lExt: 2 * end, lInt: 2 * CUT }], view: { x0: -0.12, y0: -0.12, x1: t + 0.7, y1: t + 0.7 } };
}

/**
 * U of a slab on ground, ISO 13370 (uninsulated or evenly insulated slab): equivalent thickness
 * dt = w + lambda (Rsi + Rf + Rse); dt < B': U = 2 lambda ln(pi B'/dt + 1) / (pi B' + dt), else
 * U = lambda / (0.457 B' + dt). For a long strip of width B, B' = A / (P/2) = B.
 */
export function slabOnGroundU(lambda: number, B: number, w: number, Rf: number): number {
  const dt = w + lambda * (RSI_FLOOR + Rf + RSE);
  return dt < B ? (2 * lambda * Math.log((Math.PI * B) / dt + 1)) / (Math.PI * B + dt) : lambda / (0.457 * B + dt);
}

/**
 * Ground-floor slab edge, simplified: steady 2-D, homogeneous ground of conductivity lambda_g
 * extending 2.5 B sideways and down (ISO 10211's ground block, B = floor width), half the floor
 * modelled (symmetry plane at B/2), finished floor FLOOR_RAISE above the outside ground,
 * foundation wall of plain concrete down to FOUNDATION_DEPTH, no footing, no water table, no
 * periodic (annual) effect. psi_g = L2D - U_w l_w - U_g l_f with U_g by ISO 13370 (ISO 14683 convention).
 */
function groundJunction(inp: JunctionInput): JunctionModel {
  const b = new Builder();
  const W = inp.wall, t = thicknessOf(W), G = inp.groundFloor, g = thicknessOf(G);
  const B = inp.floorWidth, far = 2.5 * B, half = B / 2;
  const yFloor = FLOOR_RAISE, yb = yFloor - g, top = yFloor + CUT;
  b.env(0, -far, 0, 0, top);
  b.env(1, t, yFloor, t + half, top);
  const ground = b.mat("ground", inp.groundLambda);
  b.solid(ground, -far, -far, 0, 0);
  b.solid(ground, 0, -far, t + half, Math.min(0, yb));
  b.solid(ground, t, 0, t + half, yb); // fill under a raised floor
  b.solid(b.mat("concrete-plain", inp.plainLambda), 0, -FOUNDATION_DEPTH, t, 0);
  b.wallX(W, 0, 0, top);
  b.stackY(G, yb, t, t + half);
  const Uw = uOf(W, RSI_SIDE, RSE);
  const Rf = G.reduce((s, l) => s + l.R, 0);
  const Ug = slabOnGroundU(inp.groundLambda, B, t, Rf);
  return {
    model: b.model([EXT, INT]),
    flanks: [
      { key: "wall", U: Uw, lExt: top - yb, lInt: CUT },
      { key: "floor", U: Ug, lExt: half + t, lInt: half },
    ],
    view: { x0: -0.7, y0: -1.0, x1: t + 0.8, y1: yFloor + 0.6 },
    info: { Ug },
  };
}

export function buildJunction(inp: JunctionInput): JunctionModel {
  check(inp);
  switch (inp.type) {
    case "slab": return slabJunction(inp, false);
    case "balcony": return slabJunction(inp, true);
    case "roof": return roofJunction(inp);
    case "window": return windowJunction(inp);
    case "corner": return cornerJunction(inp);
    case "ground": return groundJunction(inp);
  }
}
