/**
 * The pre-check cards: one per credit or option, each with the requirement (paraphrased,
 * with its clause), Noor's computed value, the verdict in scoped wording, what was
 * assumed and what Noor did not check. Pure (no DOM, no i18n import).
 *
 * Wording rule (confirmed with the owner): "compliant" is used only for one credit and
 * option, e.g. "LEED v4.1 Daylight, Option 1: compliant, 2 points"; never for a whole
 * building or a rating, and never plainly while a requirement is unchecked: until the user
 * confirms glare control, the LEED card reads "compliant pending glare control". EDGE gives an input sheet, never a verdict. Iraqi code 501 and
 * BREEAM Hea 01 are "not available" until their tables are transcribed and verified.
 */
import type { ComplianceInput } from "./adapter";
import { dfTargets, nearestTableA3, provision, LEVELS, type EvMed, type Level, type ProvisionResult } from "./en17037";
import { edgeSheet, type SheetRow } from "./edge";
import { leedDaylight, LEED_DEFAULT_LIMITS, type LeedLimits, type LeedProjectType, type LeedResult } from "./leed";
import { fill, type PStrings } from "./strings";

export type CardId = "leed" | "en17037" | "breeam" | "edge" | "iraq501";
export type CardStatus = "compliant" | "compliantPending" | "notCompliant" | "level" | "belowMinimum" | "notAvailable" | "needsInput" | "export";

export interface Card {
  id: CardId;
  title: string;
  status: CardStatus;
  verdict: string;
  requirement: string[];
  computed: string[];
  table?: { head: string[]; rows: string[][] };
  assumed: string[];
  notChecked: string[];
}

export interface CardContext {
  projectType: LeedProjectType;
  /** Site latitude, degrees. */
  lat: number;
  climateLabel: string;
  ev: EvMed | null;
  /** The user confirmed the LEED glare-control requirement (devices and the response for ASE > 10 %). */
  glareChecked?: boolean;
  /** The project uses a future weather file (E_v,d,med still comes from the present-day file). */
  futureInUse?: boolean;
  /** LEED thresholds (from the active code packs, src/architect/codepacks/wire.ts); default: leed.ts. */
  leedLimits?: LeedLimits;
}

/** Number + unit kept as one left-to-right run inside Arabic text. */
export const iso = (s: string) => `⁦${s}⁩`;
const pct = (x: number) => iso(`${(100 * x).toFixed(1)} %`);

function points(n: number, T: PStrings) {
  return n === 1 ? T.point1 : n === 2 ? T.point2 : fill(T.pointsN, { n });
}

export function leedCard(input: ComplianceInput, ctx: CardContext, T: PStrings): { card: Card; result: LeedResult | null } {
  const requirement = ctx.projectType === "healthcare" ? [...T.leedReq.slice(0, 1), T.leedReqHealthcare, ...T.leedReq.slice(2)] : T.leedReq;
  const base = { id: "leed" as const, title: T.leedTitle, requirement, notChecked: T.leedNotChecked };
  const a = input.annual;
  if (!a || !a.spaces.some((s) => s.regularlyOccupied && s.area > 0)) {
    return { card: { ...base, status: "needsInput", verdict: fill(T.needs, { what: T.leedNeeds }), computed: [], assumed: [] }, result: null };
  }
  const r = leedDaylight(a, ctx.projectType, ctx.leedLimits ?? LEED_DEFAULT_LIMITS);
  const why = r.provisional.map((k) => fill(T.leedProvisionalWhy[k], { h: a.workPlaneHeight.toFixed(3), s: a.occupancy.start, e: a.occupancy.end }));
  const tail = why.length ? fill(T.leedProvisional, { why: why.join("; ") }) : "";
  const glare = !!ctx.glareChecked;
  const verdict = r.points > 0
    ? fill(glare ? (r.exemplary ? T.leedCompliantExemplary : T.leedCompliant) : (r.exemplary ? T.leedPendingExemplary : T.leedPending), { points: points(r.points, T) }) + tail
    : fill(T.leedNotCompliant, { sda: pct(r.avgSda) }) + tail;
  const computed = [
    fill(T.leedAvg, { sda: pct(r.avgSda), area: iso(`${r.area.toFixed(1)} m²`), n: r.spaces.length }),
    fill(T.leedPerSpace, { k: r.spaces.filter((s) => Math.round(s.sda * 1e4) >= 5500).length, n: r.spaces.length }),
    r.aseOver.length ? fill(T.leedAseOver, { list: r.aseOver.map((s) => `${s.name} (${pct(s.ase)})`).join(", ") }) : T.leedAseNone,
    a.source,
  ];
  const table = { head: [T.colSpace, T.colArea, T.colSda, T.colAse], rows: r.spaces.map((s) => [s.name, s.area.toFixed(1), pct(s.sda), pct(s.ase)]) };
  const status: CardStatus = r.points > 0 ? (glare ? "compliant" : "compliantPending") : "notCompliant";
  return { card: { ...base, status, verdict, computed, table, assumed: [...T.leedAssumed, ...(glare ? [T.leedGlareConfirmed] : []), ...why] }, result: r };
}

export function en17037Card(input: ComplianceInput, ctx: CardContext, T: PStrings): { card: Card; results: ProvisionResult[] } {
  const base = { id: "en17037" as const, title: T.enTitle, requirement: T.enReq, notChecked: T.enNotChecked };
  const computed: string[] = [];
  const near = nearestTableA3(ctx.lat);
  if (ctx.ev) {
    computed.push(fill(T.enEvMed, { lux: iso(Math.round(ctx.ev.lux).toString()), label: ctx.climateLabel }), ctx.ev.from === "illuminance" ? T.enEvFromIllum : T.enEvFromIrr);
    const d = dfTargets(ctx.ev.lux);
    const f = (x: number) => x.toFixed(1);
    computed.push(fill(T.enTargets, { mt: f(d.minimum.target), mm: f(d.minimum.minimum), dt: f(d.medium.target), dm: f(d.medium.minimum), ht: f(d.high.target), hm: f(d.high.minimum) }));
    if (ctx.ev.from === "irradiance" && /era5/i.test(ctx.climateLabel)) computed.push(T.enEra5Low);
  } else computed.push(T.enNoEv);
  computed.push(fill(T.enNearest, { lat: ctx.lat.toFixed(2), city: near.city, clat: near.lat.toFixed(2), lux: iso(String(near.evMed)) }));
  // Sensitivity: the same targets with the nearest Table A.3 value beside this site's derived one.
  const dn = dfTargets(near.evMed);
  const f1 = (x: number) => x.toFixed(1);
  computed.push(fill(T.enSensitivity, { city: near.city, lux: iso(String(near.evMed)), mt: f1(dn.minimum.target), mm: f1(dn.minimum.minimum), dt: f1(dn.medium.target), dm: f1(dn.medium.minimum), ht: f1(dn.high.target), hm: f1(dn.high.minimum) }));
  if (ctx.futureInUse) computed.push(T.enFutureNotUsed);
  const p = input.provision;
  if (!p || !p.spaces.length) return { card: { ...base, status: "needsInput", verdict: fill(T.needs, { what: T.enNeeds }), computed, assumed: T.enAssumed }, results: [] };
  const results = p.spaces.map((s) => provision(s, ctx.ev?.lux ?? null));
  const usable = results.filter((r) => r.method !== "none");
  computed.push(p.source);
  const name = (l: Level | null) => (l ? T.enLevels[l] : T.enBelow);
  if (!usable.length) return { card: { ...base, status: "needsInput", verdict: fill(T.needs, { what: T.enNeeds }), computed, assumed: T.enAssumed }, results };
  const order = (l: Level | null) => (l ? LEVELS.indexOf(l) : LEVELS.length);
  const low = usable.reduce((a, b) => (order(b.level) > order(a.level) ? b : a));
  const best = usable.reduce((a, b) => (order(b.level) < order(a.level) ? b : a));
  const k = usable.filter((r) => r.level === best.level).length;
  let verdict = fill(T.enLevel, { level: name(best.level), k, n: usable.length, low: `${low.name}: ${name(low.level)}` });
  // Daylight-factor spaces re-rated with the Table A.3 value: shown beside the verdict, never instead of it.
  const dfSpaces = p.spaces.filter((_, i) => results[i].method === "df");
  if (dfSpaces.length && ctx.ev) {
    const alt = dfSpaces.map((s) => provision(s, near.evMed));
    const altLow = alt.reduce((a, b) => (order(b.level) > order(a.level) ? b : a));
    computed.push(fill(T.enSensitivityLevels, { city: near.city, low: `${altLow.name}: ${name(altLow.level)}`, k: alt.filter((r) => r.level === altLow.level).length, n: alt.length }));
    verdict += fill(T.enVerdictSensitivity, { city: near.city, level: name(altLow.level) });
  }
  const table = {
    head: [T.colSpace, T.colLevel, T.colShares],
    rows: results.map((r) => [r.name, r.method === "none" ? T.enNoData : name(r.level), r.method === "none" ? "" : `${pct(r.shares.medium.target)} / ${pct(r.shares.medium.minimum)}`]),
  };
  return { card: { ...base, status: low.level ? "level" : "belowMinimum", verdict, computed, table, assumed: T.enAssumed }, results };
}

export function breeamCard(T: PStrings): Card {
  return { id: "breeam", title: T.breeamTitle, status: "notAvailable", verdict: T.breeamVerdict, requirement: [], computed: [], assumed: [], notChecked: T.breeamWhy };
}

export function iraqCard(T: PStrings): Card {
  return { id: "iraq501", title: T.iraqTitle, status: "notAvailable", verdict: T.iraqVerdict, requirement: [], computed: [], assumed: [], notChecked: T.iraqWhy };
}

export function edgeCard(input: ComplianceInput, T: PStrings): { card: Card; rows: SheetRow[] } {
  const rows = edgeSheet(input.edge ?? {});
  const k = rows.filter((r) => r.from !== "blank").length;
  return {
    card: {
      id: "edge", title: T.edgeTitle, status: "export", verdict: T.edgeVerdict, requirement: T.edgeReq,
      computed: [fill(T.edgeFilled, { k, n: rows.length })],
      table: { head: [T.colField, T.colValue, T.colSource], rows: rows.map((r) => [`${r.code ? `${r.code} ` : ""}${r.field}`, r.value ? `${r.value}${r.unit ? ` ${r.unit}` : ""}` : "", T.sources[r.from]]) },
      assumed: [], notChecked: T.edgeNotChecked,
    },
    rows,
  };
}

export function allCards(input: ComplianceInput, ctx: CardContext, T: PStrings): { cards: Card[]; edgeRows: SheetRow[] } {
  const e = edgeCard(input, T);
  return { cards: [leedCard(input, ctx, T).card, en17037Card(input, ctx, T).card, breeamCard(T), e.card, iraqCard(T)], edgeRows: e.rows };
}
