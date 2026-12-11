/**
 * Operable blinds for annual daylight, as IES LM-83 asks (design: docs/daylight-lm83-blinds.md).
 *
 * 1. Window groups. Only exterior glass gets a blind. Which side of a glass triangle is outside is
 *    found by tracing, from 1 cm off each face, SIDE_DIRS rays into the upper part of that side's
 *    hemisphere against the opaque surfaces only (rtrace -oL, as the floor screen does): the side
 *    with more rays reaching nothing is outside. A triangle with no escaping ray on either side is
 *    interior glass (a partition, a vitrine), and one with as many on both sides is free-standing
 *    glass (a balustrade, a canopy): both stay clear glass with no blind ("base" glass, group 0).
 *    Exterior glass is grouped by its outward normal, in the north-up frame: within 45° of straight
 *    up is the roof group (skylights); otherwise one of eight 45° sectors centred on N, NE, E, … NW.
 * 2. Each group's glass is written with its own modifier names (m<i>_g<k>), so one scene serves every
 *    blind state: the materials file of a run decides which group is clear glass, closed blind or
 *    black (left out of that run's light).
 * 3. The schedule (per hour, per group) and the hourly combine live in reduce.ts.
 */
import { glassTransmissivity, modifierName, northUp, type RadModifier } from "./radscene";
import type { GlassTriangles } from "./model";

/** Group 0 = base glass (no blind); 1..8 = N, NE, E, SE, S, SW, W, NW; 9 = roof. */
export const GROUP_NAMES = ["base", "N", "NE", "E", "SE", "S", "SW", "W", "NW", "roof"] as const;
export const ROOF_GROUP = 9;
/** Rays per side of a glass triangle for the inside/outside test. */
export const SIDE_DIRS = 9;
/** Offset of the side rays' start from the glass face (m). */
const SIDE_LIFT = 0.01;
/** rtrace -oL reports a ray that meets nothing as 1e10 m. */
const MISS = 1e9;

/**
 * Shade transmittance when closed (diffuse visible transmittance of the shade alone), IES LM-83-12
 * §2.2.7 as quoted: an unknown shade 5 % diffuse with no specular part; white louvre blinds (> 80 %
 * reflectance) 20 % diffuse.
 */
export const SHADE_PRESETS = { unknown: 0.05, louvres: 0.2 } as const;
export type ShadeKind = keyof typeof SHADE_PRESETS | "custom";

/** Reflectance given to a closed window (glass and shade together): the shade adds none, as clear glass (stated). */
export const CLOSED_REFLECTANCE = 0.08;

/** Direct sun above this (lux) at a sensor counts for the trigger (LM-83). */
export const TRIGGER_LUX = 1000;
/** Share of a group's zone that must exceed TRIGGER_LUX for its blinds to close (LM-83: more than 2 %). */
export const TRIGGER_SHARE = 0.02;

/** Unit normal of triangle t (north-up), and its area (m²). */
function normalOf(p: Float64Array, t: number): { n: [number, number, number]; area: number; c: [number, number, number] } {
  const o = 9 * t;
  const ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2];
  const bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  const len = Math.hypot(nx, ny, nz);
  const c: [number, number, number] = [(p[o] + p[o + 3] + p[o + 6]) / 3, (p[o + 1] + p[o + 4] + p[o + 7]) / 3, (p[o + 2] + p[o + 5] + p[o + 8]) / 3];
  return { n: len > 0 ? [nx / len, ny / len, nz / len] : [0, 0, 0], area: len / 2, c };
}

/**
 * Ray directions on one side of a face with unit normal n: n itself and eight directions tilted 50°
 * from it, kept only where they do not point down (a window's outside ray into the ground is not a
 * test of being outside); a downward-pointing side keeps n alone.
 */
export function sideDirections(n: readonly number[]): [number, number, number][] {
  // Tangent frame.
  const a = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let ux = a[1] * n[2] - a[2] * n[1], uy = a[2] * n[0] - a[0] * n[2], uz = a[0] * n[1] - a[1] * n[0];
  const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
  const vx = n[1] * uz - n[2] * uy, vy = n[2] * ux - n[0] * uz, vz = n[0] * uy - n[1] * ux;
  const out: [number, number, number][] = [[n[0], n[1], n[2]]];
  const tilt = (50 * Math.PI) / 180, ct = Math.cos(tilt), st = Math.sin(tilt);
  for (let k = 0; k < SIDE_DIRS - 1; k++) {
    const phi = (2 * Math.PI * k) / (SIDE_DIRS - 1), cp = Math.cos(phi), sp = Math.sin(phi);
    out.push([ct * n[0] + st * (cp * ux + sp * vx), ct * n[1] + st * (cp * uy + sp * vy), ct * n[2] + st * (cp * uz + sp * vz)]);
  }
  return out;
}

/** rtrace input: for each glass triangle, SIDE_DIRS rays from the front side, then SIDE_DIRS from the back. */
export function sideRays(g: GlassTriangles): string {
  const lines: string[] = [];
  for (let t = 0; t < g.count; t++) {
    const { n, c } = normalOf(g.positions, t);
    for (const sgn of [1, -1]) {
      const m = [sgn * n[0], sgn * n[1], sgn * n[2]];
      const o = [c[0] + SIDE_LIFT * m[0], c[1] + SIDE_LIFT * m[1], c[2] + SIDE_LIFT * m[2]];
      for (const d of sideDirections(m)) {
        // A direction pointing down (below -0.05) is replaced by the normal, so every side has SIDE_DIRS rays.
        const dd = d[2] < -0.05 && m[2] > -0.5 ? m : d;
        lines.push(`${+o[0].toPrecision(9)} ${+o[1].toPrecision(9)} ${+o[2].toPrecision(9)} ${+dd[0].toPrecision(7)} ${+dd[1].toPrecision(7)} ${+dd[2].toPrecision(7)}`);
      }
    }
  }
  return lines.join("\n") + "\n";
}

/** Window group of every glass triangle from the side-ray distances (rtrace -oL, one value per ray). */
export function windowGroups(g: GlassTriangles, distances: ArrayLike<number>): Uint8Array {
  if (distances.length !== 2 * SIDE_DIRS * g.count) throw new Error(`side rays: ${distances.length} distances for ${g.count} glass triangles`);
  const group = new Uint8Array(g.count);
  for (let t = 0; t < g.count; t++) {
    const { n, area } = normalOf(g.positions, t);
    if (!(area > 0)) continue;
    let front = 0, back = 0;
    for (let k = 0; k < SIDE_DIRS; k++) {
      if (distances[2 * SIDE_DIRS * t + k] >= MISS) front++;
      if (distances[2 * SIDE_DIRS * t + SIDE_DIRS + k] >= MISS) back++;
    }
    if (front === back) continue; // interior (0, 0) or free-standing: base glass, no blind
    const out = front > back ? n : [-n[0], -n[1], -n[2]];
    group[t] = groupOfNormal(out);
  }
  return group;
}

/** Group of an outward normal (north-up: +Y north, +X east). */
export function groupOfNormal(n: readonly number[]): number {
  if (n[2] >= Math.cos(Math.PI / 4)) return ROOF_GROUP;
  const az = (Math.atan2(n[0], n[1]) * 180) / Math.PI; // 0 = north, 90 = east
  const sector = Math.round((((az % 360) + 360) % 360) / 45) % 8;
  return 1 + sector;
}

/** Name of the modifier of glass modifier i in group k. */
export const groupModifierName = (i: number, k: number) => `${modifierName(i)}_g${k}`;

/** The glass, written with one modifier per (glass modifier, group). Small: glass only. */
export function groupedGlassText(g: GlassTriangles, group: Uint8Array): string {
  const out: string[] = ["# Noor daylight glass, one modifier per window group"];
  const p = g.positions;
  for (let t = 0; t < g.count; t++) {
    const { area } = normalOf(p, t);
    if (!(area * 2 >= 1e-8)) continue; // degenerate, as sceneChunks leaves out
    const o = 9 * t;
    let line = `${groupModifierName(g.modifier[t], group[t])} polygon q${t} 0 0 9`;
    for (let k = 0; k < 9; k++) line += ` ${+p[o + k].toPrecision(9)}`;
    out.push(line);
  }
  return out.join("\n") + "\n";
}

/** What a run does with each group's glass. */
export interface GroupState {
  /** The group whose glass is clear (open blinds); the others are black. -1 = none (the base run). */
  open: number;
  /** The open group is a closed blind instead: diffuse transmittance of the shade alone. */
  closedShade?: number;
  /** Opaque surfaces black (direct-only runs). */
  black?: boolean;
}

const num = (x: number) => String(+x.toPrecision(9));

/**
 * The group modifiers of a run, appended after the plain modifiers (modifierText): base glass (group 0)
 * is always clear glass; the open group clear glass, or a closed blind (trans: diffuse transmittance
 * Tn × shade, no specular part, reflectance CLOSED_REFLECTANCE); every other group black.
 */
export function groupModifierText(mods: RadModifier[], groups: readonly number[], st: GroupState): string {
  const out: string[] = [`# window groups: ${st.open < 0 ? "all closed off (base)" : `${GROUP_NAMES[st.open]} ${st.closedShade != null ? "closed" : "open"}`}`];
  mods.forEach((m, i) => {
    if (m.kind !== "glass") return;
    const tn = m.transmittance ?? NaN;
    const t = glassTransmissivity(tn);
    for (const k of [0, ...groups]) {
      const name = groupModifierName(i, k);
      if (k === 0 || (k === st.open && st.closedShade == null)) out.push(`void glass ${name} 0 0 3 ${num(t)} ${num(t)} ${num(t)}`);
      else if (k === st.open) out.push(closedBlind(name, tn * st.closedShade!));
      else out.push(`void plastic ${name} 0 0 5 0 0 0 0 0`);
    }
  });
  return out.join("\n") + "\n";
}

/**
 * A closed blind with its glass as one diffuser: total diffuse transmittance T, diffuse reflectance
 * CLOSED_REFLECTANCE, nothing specular. Radiance trans: transmitted = C·trans, reflected = C·(1 − trans)
 * (spec 0, tspec 0), so C = ρ + T and trans = T / (ρ + T).
 */
export function closedBlind(name: string, T: number): string {
  if (!(T > 0 && T < 1)) throw new Error(`closed blind transmittance ${T} must be in (0, 1)`);
  const C = CLOSED_REFLECTANCE + T, tr = T / C;
  return `void trans ${name} 0 0 7 ${num(C)} ${num(C)} ${num(C)} 0 0 ${num(tr)} 0`;
}

/** Groups present (1..9, sorted) among the glass triangles. */
export function groupsPresent(group: Uint8Array): number[] {
  const seen = new Set<number>();
  for (const k of group) if (k > 0) seen.add(k);
  return [...seen].sort((a, b) => a - b);
}

/**
 * Zone of every sensor: the group of its nearest exterior glass triangle (by centroid), 0 when there is
 * none. Sensors and glass in the north-up frame. LM-83 operates blinds per façade's analysis area; Noor
 * takes the sensors a window group is the nearest exterior glass of as that area (stated on Methods).
 */
export function sensorZones(sensorsNorthUp: ArrayLike<number>, g: GlassTriangles, group: Uint8Array): Uint8Array {
  const cs: number[] = [], gs: number[] = [];
  for (let t = 0; t < g.count; t++) {
    if (!group[t]) continue;
    const { c } = normalOf(g.positions, t);
    cs.push(c[0], c[1], c[2]); gs.push(group[t]);
  }
  const n = sensorsNorthUp.length / 3, zone = new Uint8Array(n);
  if (!gs.length) return zone;
  for (let s = 0; s < n; s++) {
    const x = sensorsNorthUp[3 * s], y = sensorsNorthUp[3 * s + 1], z = sensorsNorthUp[3 * s + 2];
    let best = Infinity, bg = 0;
    for (let j = 0; j < gs.length; j++) {
      const dx = cs[3 * j] - x, dy = cs[3 * j + 1] - y, dz = cs[3 * j + 2] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; bg = gs[j]; }
    }
    zone[s] = bg;
  }
  return zone;
}

/** Rotation helper re-exported for callers that put sensors in the north-up frame. */
export { northUp };
