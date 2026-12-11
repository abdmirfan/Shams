/**
 * Validation of a code-pack file (DESIGN.md §3). A pack with any error is rejected whole:
 * a half-read pack could drop the row that makes a verdict "exceeds".
 */
import { BUILDING_TYPES, ELEMENTS, HAS_VALUE, STATUSES, type CodePack, type Requirement } from "./types";

export type PackResult = { ok: true; pack: CodePack } | { ok: false; errors: string[] };

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown) => typeof x === "string" && x.trim().length > 0;
const bil = (x: unknown) => isObj(x) && str(x.en) && str(x.ar);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z0-9][a-z0-9.-]{0,79}$/;
const CHECK = /^[a-z0-9][a-zA-Z0-9.]{0,63}$/;

function checkRequirement(r: unknown, i: number, optionIds: Map<string, Set<string>>, e: (m: string) => void) {
  const at = (m: string) => e(`requirements[${i}]${isObj(r) && str(r.id) ? ` (${r.id})` : ""}: ${m}`);
  if (!isObj(r)) return at("not an object");
  if (!(typeof r.id === "string" && ID.test(r.id))) at("id must be lowercase letters, digits, '.' or '-'");
  if (!(typeof r.check === "string" && CHECK.test(r.check))) at("check key missing or malformed");
  for (const k of ["code", "edition", "clause", "quantity", "licence"] as const) if (!str(r[k])) at(`${k} missing`);
  if (typeof r.unit !== "string") at("unit missing (use \"\" for none)");
  if (!bil(r.label)) at("label needs en and ar");
  if (!["max", "min", "info"].includes(r.comparison as string)) at("comparison must be max, min or info");
  if (!STATUSES.includes(r.status as never)) at(`unknown status "${String(r.status)}"`);
  const s = r.source;
  if (!isObj(s) || !str(s.title) || !(typeof s.url === "string" && /^https?:\/\//.test(s.url)) || !(typeof s.accessed === "string" && DATE.test(s.accessed))) at("source needs title, http(s) url and accessed date");
  else if (s.page != null && !str(s.page)) at("source.page must be text");
  if (r.limit !== null && !(typeof r.limit === "number" && Number.isFinite(r.limit))) at("limit must be a number or null");
  const valued = HAS_VALUE.includes(r.status as never);
  if (valued) {
    if (!str(r.verifiedBy)) at(`a ${String(r.status)} row needs verifiedBy (who transcribed or checked it, and how)`);
    if (r.comparison !== "info" && typeof r.limit !== "number") at(`a ${String(r.status)} max/min row needs a numeric limit`);
    if (!isObj(s) || !str(s.page)) at(`a ${String(r.status)} row needs source.page (page / table)`);
  } else {
    if (r.limit !== null) at("only verified or transcribed-pending rows may carry a limit (use candidate for an unconfirmed reading)");
    if (r.verifiedBy !== null) at("verifiedBy must be null on a row with no transcribed value");
  }
  if (r.candidate !== undefined) {
    const c = r.candidate;
    if (!isObj(c) || !(c.value === null || (typeof c.value === "number" && Number.isFinite(c.value))) || !str(c.seen)) at("candidate needs value (number or null) and seen");
    if (valued) at("a row with a transcribed value has no candidate");
  }
  if (r.note !== undefined && !str(r.note)) at("note must be text");
  const a = r.applicability;
  if (a === undefined) return;
  if (!isObj(a)) return at("applicability must be an object");
  if (a.element !== undefined && !ELEMENTS.includes(a.element as never)) at(`unknown element "${String(a.element)}"`);
  if (a.buildingTypes !== undefined && !(Array.isArray(a.buildingTypes) && a.buildingTypes.length && a.buildingTypes.every((b) => BUILDING_TYPES.includes(b)))) at("buildingTypes must list dwelling / nonDwelling");
  if (a.zones !== undefined && !(isObj(a.zones) && a.zones.system === "ashrae169" && Array.isArray(a.zones.list) && a.zones.list.length && a.zones.list.every((z) => typeof z === "string" && /^[0-8][ABC]?$/.test(z)))) at("zones must be { system: ashrae169, list: [\"1B\", ...] }");
  if (a.options !== undefined) {
    if (!Array.isArray(a.options) || !a.options.length) at("options must be a list of { id, values }");
    else for (const o of a.options as unknown[]) {
      if (!isObj(o) || !str(o.id) || !Array.isArray(o.values) || !o.values.length) { at("options entry must be { id, values }"); continue; }
      const known = optionIds.get(o.id as string);
      if (!known) at(`option "${String(o.id)}" is not declared in the pack's options`);
      else for (const v of o.values as unknown[]) if (!known.has(v as string)) at(`option value "${String(v)}" is not declared`);
    }
  }
  if ((a as Record<string, unknown>).option !== undefined) at("use applicability.options (a list), not option");
  if (a.wwr !== undefined) {
    const w = a.wwr;
    const okN = (x: unknown) => x === undefined || (typeof x === "number" && x >= 0 && x <= 100);
    if (!isObj(w) || !okN(w.min) || !okN(w.max) || (w.min === undefined && w.max === undefined)) at("wwr must be { min?, max? } in %");
    else if (typeof w.min === "number" && typeof w.max === "number" && w.min > w.max) at("wwr min must not exceed max");
    else if (typeof w.min === "number" && w.min === w.max && (w.minExclusive || w.maxExclusive)) at("wwr range is empty");
    else for (const [flag, bound] of [["minExclusive", "min"], ["maxExclusive", "max"]] as const) {
      if (w[flag] !== undefined && typeof w[flag] !== "boolean") at(`wwr.${flag} must be true or false`);
      else if (w[flag] !== undefined && w[bound] === undefined) at(`wwr.${flag} needs wwr.${bound}`);
    }
  }
  for (const k of ["effectiveFrom", "effectiveUntil"] as const) if (a[k] !== undefined && !(typeof a[k] === "string" && DATE.test(a[k] as string))) at(`${k} must be YYYY-MM-DD`);
  if (typeof a.effectiveFrom === "string" && typeof a.effectiveUntil === "string" && a.effectiveFrom >= a.effectiveUntil) at("effectiveFrom must be before effectiveUntil");
  if (a.jurisdiction !== undefined && !str(a.jurisdiction)) at("jurisdiction must be text");
}

export function validatePack(x: unknown): PackResult {
  const errors: string[] = [];
  const e = (m: string) => errors.push(m);
  if (!isObj(x)) return { ok: false, errors: ["not an object"] };
  if (x.format !== "noor-codepack") e("format must be \"noor-codepack\"");
  if (x.formatVersion !== 1) e(`unsupported formatVersion ${String(x.formatVersion)}`);
  if (!(typeof x.id === "string" && /^[a-z0-9-]{1,40}$/.test(x.id))) e("id malformed");
  if (!(typeof x.packVersion === "string" && /^\d{4}\.\d{1,2}(\.\d+)?$/.test(x.packVersion))) e("packVersion must look like 2026.12");
  if (!bil(x.name)) e("name needs en and ar");
  if (!bil(x.summary)) e("summary needs en and ar");
  if (x.climateZones !== undefined && x.climateZones !== "ashrae169") e("unknown climateZones system");
  const optionIds = new Map<string, Set<string>>();
  if (x.options !== undefined) {
    if (!Array.isArray(x.options)) e("options must be a list");
    else for (const o of x.options) {
      if (!isObj(o) || !str(o.id) || !bil(o.label) || !Array.isArray(o.values) || !o.values.length || !o.values.every((v) => isObj(v) && str(v.id) && bil(v.label))) { e("option malformed"); continue; }
      const ids = new Set((o.values as { id: string }[]).map((v) => v.id));
      if (!ids.has(o.default as string)) e(`option ${o.id}: default is not one of its values`);
      optionIds.set(o.id as string, ids);
    }
  }
  if (!Array.isArray(x.requirements)) e("requirements must be a list");
  else {
    const seen = new Set<string>();
    x.requirements.forEach((r, i) => {
      checkRequirement(r, i, optionIds, e);
      const id = isObj(r) ? (r.id as string) : "";
      if (seen.has(id)) e(`duplicate requirement id ${id}`);
      seen.add(id);
    });
  }
  return errors.length ? { ok: false, errors } : { ok: true, pack: x as unknown as CodePack };
}

/** Status counts of a pack (panel header, sources file). */
export function statusCounts(reqs: readonly Requirement[]): Record<Requirement["status"], number> {
  const c = { verified: 0, "transcribed-pending": 0, "needs-purchase": 0, "not-transcribed": 0, "source-unavailable": 0 };
  for (const r of reqs) c[r.status]++;
  return c;
}
