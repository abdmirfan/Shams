/**
 * Glass on the rays of outdoor comfort (U1, review S7), worker side. Glass is left out of the opaque
 * occluder that answers the sky and sun visibility, and traced here instead, as tree crowns are:
 * a sun or sky-patch ray passes the glass's solar transmittance τ_sol for each pane it crosses (the
 * ground and wall cells' sun and sky, the persons' direct sun and diffuse sky). For longwave and for
 * what a person sees first, glass is opaque: it joins the closest hits (withGlass), at its own
 * surface temperature.
 *
 * A glazing unit is often drawn as two sheets a few centimetres apart, or as a thin solid (two
 * faces): faces of glass within GLASS_UNIT of the last one counted along the ray count once.
 */
import * as THREE from "three";
import { buildContext } from "../analysis/context";
import { packOccluder } from "../analysis/sunhours";
import { makeClosestHit, type ClosestHit } from "./mrtrays";

/** World triangles of the model's glass (9 floats each) and the solar transmittance of each. */
export interface GlassSet { positions: Float32Array; tau: Float32Array }

/** Faces of glass closer than this (m) along a ray are one glazing unit. */
export const GLASS_UNIT = 0.1;

export interface GlassIndex {
  hit: ClosestHit;
  /** τ_sol per packed triangle slot. */
  tau: Float32Array;
}

/** The glass's closest-hit caster and τ per slot; null without glass. */
export function buildGlassIndex(g: GlassSet | null | undefined): GlassIndex | null {
  if (!g || !g.positions.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(g.positions.slice(), 3));
  const bvh = buildContext([geo]);
  const occ = packOccluder(bvh);
  // The BVH reorders the (made) index: vertex v of the merged non-indexed geometry is in triangle ⌊v/3⌋.
  const index = bvh.geometry.index!.array, slots = occ.tris.length / 9, tau = new Float32Array(slots);
  for (let s = 0; s < slots; s++) tau[s] = g.tau[Math.floor(index[3 * s] / 3)];
  return { hit: makeClosestHit(occ), tau };
}

/** Product of τ_sol of the glazing units a ray crosses before `tMax` (1 with no glass on the way). */
export function glassTransmit(gi: GlassIndex | null, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax = Infinity): number {
  if (!gi) return 1;
  let tau = 1, at = 0, last = -Infinity;
  for (let k = 0; k < 32; k++) {
    const t = gi.hit(ox + dx * at, oy + dy * at, oz + dz * at, dx, dy, dz);
    if (t === Infinity || at + t >= tMax) break;
    const here = at + t;
    if (here - last > GLASS_UNIT) { tau *= gi.tau[gi.hit.triangle![0]]; last = here; }
    if (tau === 0) break;
    at = here + 1e-4;
  }
  return tau;
}

/** A closest-hit caster over the opaque model and the glass together (normal and triangle of the nearer). */
export function withGlass(opaque: ClosestHit, gi: GlassIndex | null): ClosestHit {
  if (!gi) return opaque;
  const normal = new Float64Array(3);
  const f: ClosestHit = (ox, oy, oz, dx, dy, dz) => {
    const a = opaque(ox, oy, oz, dx, dy, dz), b = gi.hit(ox, oy, oz, dx, dy, dz);
    const src = b < a ? gi.hit.normal! : opaque.normal;
    if (src) normal.set(src);
    return Math.min(a, b);
  };
  f.normal = normal;
  return f;
}

/** True when the first thing a ray meets, before `tOpaque`, is glass. */
export function glassFirst(gi: GlassIndex | null, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tOpaque: number): boolean {
  return !!gi && gi.hit(ox, oy, oz, dx, dy, dz) < tOpaque;
}
