/**
 * From Noor's model to what Radiance needs: modifiers from the library materials, the scene text in
 * pieces, and the sensors of a floor grid. No DOM; the UI thread calls it with a `between()` hook that
 * yields to the event loop, so building the text of a big model never blocks for more than a slice.
 *
 * Modifiers: an opaque material becomes plastic with its visible reflectance (and specularity and
 * roughness when the library has them), a glazing material becomes glass with its visible
 * transmittance. A property the material lacks takes the stated generic default (materials/scene.ts
 * effectiveValue); those materials are reported (`defaulted`) so the panel and the CSV can say so.
 * Triangles with the same modifier values share one modifier.
 *
 * Glass modelled as a solid (front and back face a few millimetres apart, as most exports do) would be
 * two panes in series to Radiance; thinGlass (glass.ts) finds those solids and writes one face of each,
 * so every window is one pane with its glazing's Tn, and reports what it left out and what it could not
 * decide (`glass`).
 */
import type * as THREE from "three";
import { getMaterial } from "../materials/library";
import { effectiveValue, materialTrianglesSliced, type MaterialTriangles } from "../materials/scene";
import type { PropertyKey } from "../materials/types";
import { emptyGlassReport, thinGlass, type ThinGlassReport } from "./glass";
import { northUp, sceneChunks, type RadModifier } from "./radscene";

export interface DefaultedMaterial {
  id: string;
  name: { en: string; ar: string };
  /** The property that came from the generic default. */
  property: "visRefl" | "vt";
  value: number;
}

export interface RadModel {
  modifiers: RadModifier[];
  /** Scene text pieces of about 1 MB, north-up: the opaque surfaces first, then the glass from `glassFrom` on. */
  scene: string[];
  /** Index of the first glass-only piece of `scene` (scene.length when there is no glass). */
  glassFrom: number;
  /** The glass triangles written (thin-glass faces left out), north-up, for window groups (blinds.ts). */
  glassTris: GlassTriangles;
  /** Triangles written to the scene. */
  triangles: number;
  /** Triangles with no area, left out. */
  skipped: number;
  defaulted: DefaultedMaterial[];
  /** Thin glass solids written as one pane, and glass that may still be crossed twice. */
  glass: ThinGlassReport;
}

export interface GlassTriangles {
  /** 9 floats per triangle, metres, north-up frame. */
  positions: Float64Array;
  /** Modifier index per triangle. */
  modifier: Uint16Array;
  count: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const PIECE_BYTES = 1 << 20;
const STEP_BYTES = 1 << 17;

/** Modifier of each palette material and the list of distinct modifiers. */
export function modifiersOf(palette: string[]): { modifiers: RadModifier[]; ofMaterial: number[]; defaulted: DefaultedMaterial[] } {
  const modifiers: RadModifier[] = [];
  const index = new Map<string, number>();
  const defaulted: DefaultedMaterial[] = [];
  const val = (id: string, key: PropertyKey) => effectiveValue(id, key);
  const ofMaterial = palette.map((id) => {
    const mat = getMaterial(id);
    let m: RadModifier;
    let key: string;
    if (mat?.category === "glazing" || id === "generic-window") {
      const e = val(id, "vt");
      const vt = clamp(e?.value ?? 0.7, 0.01, 0.99);
      if (!e || e.fromDefault) defaulted.push({ id, name: mat?.names ?? { en: id, ar: id }, property: "vt", value: vt });
      m = { kind: "glass", transmittance: vt };
      key = `g${vt.toFixed(4)}`;
    } else {
      const e = val(id, "visRefl");
      const rho = clamp(e?.value ?? 0.5, 0, 1);
      if (!e || e.fromDefault) defaulted.push({ id, name: mat?.names ?? { en: id, ar: id }, property: "visRefl", value: rho });
      const spec = clamp(val(id, "specularity")?.value ?? 0, 0, 1), rough = clamp(val(id, "roughness")?.value ?? 0, 0, 1);
      m = { kind: "plastic", reflectance: rho, ...(spec || rough ? { specularity: spec, roughness: rough } : {}) };
      key = `p${rho.toFixed(4)}/${spec.toFixed(3)}/${rough.toFixed(3)}`;
    }
    let i = index.get(key);
    if (i === undefined) { i = modifiers.length; index.set(key, i); modifiers.push(m); }
    return i;
  });
  return { modifiers, ofMaterial, defaulted };
}

/** The Radiance model of a triangle set (from materialTriangles). `check` lets the UI yield between slices. */
export async function radModelFromTriangles(tris: MaterialTriangles, northDeg: number, check: () => Promise<void> = async () => {}): Promise<RadModel> {
  const { modifiers, ofMaterial, defaulted } = modifiersOf(tris.palette);
  const modifier = new Uint16Array(tris.count);
  for (let t = 0; t < tris.count; t++) modifier[t] = ofMaterial[tris.material[t]];
  // The thin glass solid check (nothing to do without glass).
  const isGlass = modifiers.map((m) => m.kind === "glass");
  let glass = { skip: null as Uint8Array | null, report: emptyGlassReport() };
  if (isGlass.some(Boolean)) glass = await thinGlass(tris.positions, tris.count, modifier, isGlass, check);
  // Opaque surfaces first, then the glass in pieces of its own: a study with window groups (blinds.ts)
  // writes the glass again with a modifier per group and leaves these glass pieces out.
  const opaqueSkip = new Uint8Array(tris.count), glassSkip = new Uint8Array(tris.count);
  let glassCount = 0;
  for (let t = 0; t < tris.count; t++) {
    const g = isGlass[modifier[t]];
    opaqueSkip[t] = g || glass.skip?.[t] ? 1 : 0;
    glassSkip[t] = !g || glass.skip?.[t] ? 1 : 0;
    if (!glassSkip[t]) glassCount++;
  }
  const scene: string[] = [];
  let skipped = 0;
  const pieces = async (skip: Uint8Array) => {
    const gen = sceneChunks({ positions: tris.positions, modifier, count: tris.count, skip }, northDeg, STEP_BYTES);
    let acc: string[] = [], size = 0;
    for (;;) {
      const r = gen.next();
      if (r.done) { skipped += r.value.skipped; break; }
      acc.push(r.value); size += r.value.length;
      if (size >= PIECE_BYTES) { scene.push(acc.join("")); acc = []; size = 0; }
      await check();
    }
    if (acc.length) scene.push(acc.join(""));
  };
  await pieces(opaqueSkip);
  const glassFrom = scene.length;
  await pieces(glassSkip);
  // The glass triangles themselves (north-up), for the window groups.
  const { c, s } = northUp(northDeg);
  const gp = new Float64Array(9 * glassCount), gm = new Uint16Array(glassCount);
  for (let t = 0, j = 0; t < tris.count; t++) {
    if (glassSkip[t]) continue;
    for (let k = 0; k < 3; k++) {
      const o = 9 * t + 3 * k, x = tris.positions[o], y = tris.positions[o + 1];
      gp[9 * j + 3 * k] = c * x - s * y; gp[9 * j + 3 * k + 1] = s * x + c * y; gp[9 * j + 3 * k + 2] = tris.positions[o + 2];
    }
    gm[j++] = modifier[t];
  }
  return {
    modifiers, scene, glassFrom, glassTris: { positions: gp, modifier: gm, count: glassCount },
    triangles: tris.count - skipped - glass.report.dropped, skipped, defaulted, glass: glass.report,
  };
}

/** The Radiance model of the whole model root: every triangle, analysis and context. */
export async function buildRadModel(root: THREE.Object3D, northDeg: number, check: () => Promise<void> = async () => {}): Promise<RadModel> {
  const tris = await materialTrianglesSliced(root, check);
  if (!tris.count) throw new Error("The model has no triangles");
  return radModelFromTriangles(tris, northDeg, check);
}

/** Sensors of a floor grid: the cell centres lifted by `height` along +Z, facing up. Positions in model axes. */
export function floorSensors(centroids: ArrayLike<number>, count: number, height: number): { points: Float64Array; normals: Float64Array } {
  const points = new Float64Array(3 * count), normals = new Float64Array(3 * count);
  for (let i = 0; i < count; i++) {
    points[3 * i] = centroids[3 * i]; points[3 * i + 1] = centroids[3 * i + 1]; points[3 * i + 2] = centroids[3 * i + 2] + height;
    normals[3 * i + 2] = 1;
  }
  return { points, normals };
}
