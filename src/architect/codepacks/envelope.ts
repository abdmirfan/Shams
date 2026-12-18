/**
 * Evaluates pack requirements against the project (DESIGN.md §6): Noor's value per row and a
 * scoped verdict ("meets" / "exceeds" for one element), or the reason there is none.
 *
 * Constructions: the panel's choice per element, defaulting to the energy engine's default set
 * (src/energy/assemble.ts DEFAULT_CONSTRUCTION_SETS "iraq-typical", repeated below and checked
 * by a test so the two cannot drift). U of an opaque construction: constructionU() (ISO 6946,
 * the same code condensation and thermal bridges use). Glazing: the library's EN 673
 * centre-of-glass U, VT and SHGC.
 */
import { CONSTRUCTIONS, constructionU, getConstruction, getMaterial, prop } from "../../materials/library";
import type { Construction } from "../../materials/types";
import { applies, checkIsHidden, inForce, type ApplyContext, type InForce } from "./applies";
import type { ConstructionChoice } from "./active";
import { HAS_VALUE, type CodePack, type Element, type Requirement } from "./types";

/** Same ids as DEFAULT_CONSTRUCTION_SETS[0] in src/energy/assemble.ts (test: codepacks.test.ts). */
export const DEFAULT_CONSTRUCTIONS: Record<Exclude<Element, "partyWall" | "roofPitched">, string> = {
  wall: "wall-brick-240",
  roof: "roof-slab",
  exposedFloor: "floor-exposed",
  groundFloor: "floor-ground-slab",
  window: "glass-single-clear",
  rooflight: "glass-single-clear",
  door: "door-timber",
};
export type ChoosableElement = keyof typeof DEFAULT_CONSTRUCTIONS;
export const CHOOSABLE: ChoosableElement[] = ["wall", "roof", "exposedFloor", "groundFloor", "window", "rooflight", "door"];
export const isGlazing = (e: Element) => e === "window" || e === "rooflight";

/** Library entries offered for an element. */
export function choicesFor(e: ChoosableElement): { id: string; names: { en: string; ar: string } }[] {
  if (isGlazing(e)) return GLAZING_IDS().map((id) => ({ id, names: getMaterial(id)!.names }));
  const ok = (c: Construction) => {
    const ex = c.exposure ?? "exterior";
    if (e === "door") return !!(c as Construction & { door?: boolean }).door;
    if ((c as Construction & { door?: boolean }).door) return false;
    if (e === "wall") return c.kind === "wall" && ex === "exterior";
    if (e === "roof") return c.kind === "roof" && ex === "exterior";
    if (e === "exposedFloor") return c.kind === "floor" && ex === "exterior";
    return c.kind === "floor" && ex === "ground";
  };
  return CONSTRUCTIONS.filter(ok).map((c) => ({ id: c.id, names: c.names }));
}
const GLAZING_IDS = () => ["glass-single-clear", "glass-single-bronze", "glass-single-green", "glass-double-clear", "glass-double-bronze", "glass-double-green", "glass-double-lowe"].filter((id) => !!getMaterial(id));

export function constructionFor(e: Element, choice: ConstructionChoice): string | null {
  if (e === "partyWall" || e === "roofPitched") return choice[e] ?? null;
  const id = choice[e] ?? DEFAULT_CONSTRUCTIONS[e];
  const known = isGlazing(e) ? !!getMaterial(id) : !!getConstruction(id);
  return known ? id : DEFAULT_CONSTRUCTIONS[e];
}

export interface NoorValue { value: number; of: string }

/** Noor's value for a row's check, or null when Noor has none. */
export function noorValue(r: Requirement, choice: ConstructionChoice): NoorValue | null {
  const el = r.applicability?.element ?? (r.check.startsWith("glazing.") ? "window" : undefined);
  if (!el) return null;
  const id = constructionFor(el, choice);
  if (!id) return null;
  if (r.check === "envelope.u") {
    if (isGlazing(el)) { const u = prop(id, "uValue"); return u == null ? null : { value: u, of: id }; }
    const c = getConstruction(id);
    if (!c) return null;
    return { value: constructionU(c).uValue, of: id };
  }
  if (r.check === "glazing.vt" || r.check === "glazing.shgc") {
    const v = prop(id, r.check === "glazing.vt" ? "vt" : "shgc");
    return v == null ? null : { value: v, of: id };
  }
  return null;
}

export type NoVerdict = "status" | "info" | "noValue" | "groundFloor" | "wholeWindow" | "needsWwr" | "superseded";

export interface RowResult {
  pack: CodePack;
  req: Requirement;
  inForce: InForce;
  noor: NoorValue | null;
  /** For a row not yet in force, the verdict it would get ("would meet / exceed from <date>"). */
  verdict: "meets" | "exceeds" | null;
  why: NoVerdict | null;
  /** The limit is transcribed but not yet checked against the official PDF: the verdict is provisional. */
  provisional: boolean;
}

/** Rounding of the comparison: Noor's U at 3 decimals against a limit printed to 2 (no false fail at 0.2600001). */
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function evaluateRow(p: CodePack, r: Requirement, ctx: ApplyContext, choice: ConstructionChoice): RowResult {
  const base = { pack: p, req: r, inForce: inForce(r, ctx.today), provisional: r.status === "transcribed-pending" };
  const noor = noorValue(r, choice);
  const no = (why: NoVerdict): RowResult => ({ ...base, noor, verdict: null, why });
  if (r.comparison === "info") return no("info");
  if (!HAS_VALUE.includes(r.status) || r.limit == null) return no("status");
  if (base.inForce === "superseded") return no("superseded");
  if (!noor) return no("noValue");
  const el = r.applicability?.element;
  if (r.check === "envelope.u" && el === "groundFloor") return no("groundFloor");
  if (r.check === "envelope.u" && el && isGlazing(el)) return no("wholeWindow");
  if (r.applicability?.wwr && ctx.wwr == null) return no("needsWwr");
  const ok = r.comparison === "max" ? r3(noor.value) <= r.limit : r3(noor.value) >= r.limit;
  return { ...base, noor, verdict: ok ? "meets" : "exceeds", why: null };
}

export interface PackReport {
  pack: CodePack;
  rows: RowResult[];
  /** Rows left out because they do not apply (building type, option, zone). */
  hidden: number;
}

export function evaluatePack(p: CodePack, ctx: ApplyContext, choice: ConstructionChoice): PackReport {
  const rows: RowResult[] = [];
  let hidden = 0;
  for (const r of p.requirements) {
    if (checkIsHidden(r.check)) continue; // its tool is hidden
    if (!applies(p, r, ctx)) { hidden++; continue; }
    rows.push(evaluateRow(p, r, ctx, choice));
  }
  return { pack: p, rows, hidden };
}
