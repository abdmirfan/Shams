/**
 * Plain-language design guidelines, each derived from numbers computed for this site and from a
 * published rule. A guideline is shown only when its numbers support it; its text (strings.ts)
 * prints the numbers it rests on and the rule's citation (RULES), so nothing is generic.
 *
 * Thresholds that decide whether a guideline is shown at all, and that are Noor's own choice
 * (not from the cited sources), are in SHOW and printed on the methods page.
 */
import type { BookletData } from "./compute";
import type { RecGroup, RecId } from "./mahoney";

export type GuidelineId =
  | "orientation" | "courtyard" | "southOverhang" | "ewScreens" | "mass" | "nightVent"
  | "evap" | "windCatcher" | "outdoorSleep" | "openings" | "airMovement" | "winterSun";

export type RuleId = "mahoney" | "olgyay57" | "olgyay63" | "givoni92mass" | "givoni92night" | "givoni92evap" | "givoni92solar" | "fathy86";

/** Full citations, printed under each guideline and on the credits page (language-neutral). */
export const RULES: Record<RuleId, string> = {
  mahoney: "United Nations, Dept. of Economic and Social Affairs (1971) Climate and House Design, Design of Low-Cost Housing and Community Facilities Vol. 1, ST/SOA/93, sales no. E.69.IV.11, Part 2 by O. Koenigsberger, C. Mahoney and M. Evans, Tables 1-5; Koenigsberger, Ingersoll, Mayhew & Szokolay (1973) Manual of Tropical Housing and Building, Part 1",
  olgyay63: "Olgyay, V. (1963) Design with Climate: Bioclimatic Approach to Architectural Regionalism, Princeton University Press (orientation from the solar radiation received by each wall)",
  olgyay57: "Olgyay, A. & Olgyay, V. (1957) Solar Control and Shading Devices, Princeton University Press (shadow-angle method)",
  givoni92mass: "Givoni, B. (1992) Comfort, climate analysis and building design guidelines, Energy and Buildings 18, 11-23, §5.2 (high mass: indoor maximum near the outdoor mean; the zone's upper limit of 34 °C is derived by Noor from that relation, not a value printed by Givoni)",
  givoni92night: "Givoni (1992) Energy and Buildings 18, §4.6.1 (high mass with night ventilation, max. temperature below about 36 °C)",
  givoni92evap: "Givoni (1992) Energy and Buildings 18, §4.7.1 (direct evaporative cooling, hot dry developing countries: WBT ≤ 24 °C, DBT ≤ 44 °C)",
  givoni92solar: "Givoni (1992) Energy and Buildings 18, Figs. 8-9; zone limits after Lamberts, Dutra & Pereira (2014)",
  fathy86: "Fathy, H. (1986) Natural Energy and Vernacular Architecture, University of Chicago Press (malqaf / wind catcher facing the prevailing wind)",
};

/** Short forms printed under each guideline (the full references are on the last page). */
export const RULE_SHORT: Record<RuleId, string> = {
  mahoney: "Mahoney tables (United Nations 1971; Koenigsberger et al. 1973)",
  olgyay63: "Olgyay 1963, orientation from wall radiation",
  olgyay57: "Olgyay & Olgyay 1957, shadow-angle method",
  givoni92mass: "Givoni 1992 §5.2, high mass (34 °C limit derived by Noor)",
  givoni92night: "Givoni 1992 §4.6.1, night ventilation (max. ≈ 36 °C)",
  givoni92evap: "Givoni 1992 §4.7.1, direct evaporative cooling (WBT ≤ 24 °C, DBT ≤ 44 °C)",
  givoni92solar: "Givoni 1992 Figs. 8-9, passive solar zone (limits after Lamberts et al. 2014)",
  fathy86: "Fathy 1986, malqaf facing the prevailing wind",
};

/** Noor's own display thresholds (stated on the methods page). */
export const SHOW = {
  /** A Givoni strategy guideline needs at least this share of the year's hours, %. */
  strategyPct: 5,
  /** Above this D/H a horizontal overhang is reported as impractical (east / west). */
  overhangRatio: 1.5,
  /** A wind catcher is suggested only when the summer prevailing sector has at least this share of hours, %. */
  windSteadyPct: 25,
  /** Example window height for the overhang depth, m. */
  windowHeight: 1.5,
};

/** A month list (1-12) or a compass direction (degrees) is formatted by the language; numbers are already rounded. */
export type GVal = number | { months: number[] } | { deg: number } | { gt: number };

/** Extra sentences a guideline adds when its numbers call for them (strings.ts extras). */
export type ExtraId = "orientationMahoney" | "overhangTrade" | "winterSunOk" | "winterSunLow" | "winterSunNoShade";
/** Other titles than the guideline's own (strings.ts altTitles). */
export type AltTitleId = "massLightRoof";

/** Mahoney recommendation groups a guideline may restate (test: no guideline cites a rule of another subject). */
export const GUIDE_REC_GROUPS: Partial<Record<GuidelineId, RecGroup[]>> = {
  orientation: ["layout"], courtyard: ["layout"], mass: ["walls", "roofs"], outdoorSleep: ["sleeping"], openings: ["openings"], airMovement: ["air"],
};
/** Below this winter-noon sunlit share the booklet does not claim the fixed overhang lets winter sun in. */
export const WINTER_SUN_OK = 0.5;

export interface Guideline {
  id: GuidelineId;
  vars: Record<string, GVal>;
  rules: RuleId[];
  /** Mahoney recommendation numbers the guideline restates (printed with the rule). */
  recs?: RecId[];
  /** Sentences appended to the text. */
  extra?: ExtraId[];
  /** Another title than the default. */
  title?: AltTitleId;
}

const r0 = (v: number) => Math.round(v);
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const sumMonths = (a: number[], months: number[]) => months.reduce((s, m) => s + a[m - 1], 0);
const SUMMER = [6, 7, 8], WINTER = [12, 1, 2];

export function deriveGuidelines(b: Omit<BookletData, "guidelines">): Guideline[] {
  const out: Guideline[] = [];
  const M = b.mahoney, recs = new Set(M.recs), T = M.totals;
  const rad = b.radiation.monthly;
  const sum = { N: sumMonths(rad.N, SUMMER), E: sumMonths(rad.E, SUMMER), S: sumMonths(rad.S, SUMMER), W: sumMonths(rad.W, SUMMER) };
  const win = { N: sumMonths(rad.N, WINTER), E: sumMonths(rad.E, WINTER), S: sumMonths(rad.S, WINTER), W: sumMonths(rad.W, WINTER) };
  const g = b.givoni, pct = (h: number) => (g.total ? (100 * h) / g.total : 0);

  // Orientation: from the wall radiation itself (Olgyay 1963). Mahoney is cited only when its
  // schedule gives recommendation 1 (east-west axis) for this site.
  if (sum.W > sum.S && sum.E > sum.S && win.S > win.E && win.S > win.W) {
    const m1 = recs.has(1);
    out.push({
      id: "orientation", vars: { sW: r0(sum.W), sE: r0(sum.E), sS: r0(sum.S), sN: r0(sum.N), wS: r0(win.S), wE: r0(win.E), wW: r0(win.W), A1: T.A1, A3: T.A3 },
      rules: m1 ? ["olgyay63", "mahoney"] : ["olgyay63"], ...(m1 ? { recs: [1 as RecId], extra: ["orientationMahoney" as ExtraId] } : {}),
    });
  }
  if (recs.has(2)) out.push({ id: "courtyard", vars: { A1: T.A1, A3: T.A3 }, rules: ["mahoney"], recs: [2] });

  const sh = b.shading;
  const cap = (r: number): GVal => (r > 10 ? { gt: 10 } : r1(r));
  if (sh.facades.S) {
    const s = sh.facades.S;
    const trade = s.ratio90 < s.ratio - 0.05;
    out.push({
      id: "southOverhang",
      vars: {
        months: { months: sh.months }, hours: s.hours, ratio: r2(s.ratio), depth: r2(s.ratio * SHOW.windowHeight), h: SHOW.windowHeight, vsa: r0(s.vsaMin), decAlt: r0(sh.decNoonAlt), sunlit: r0(100 * sh.southWinterSunlit),
        ratio90: r2(s.ratio90), depth90: r2(s.ratio90 * SHOW.windowHeight), sunlit90: r0(100 * sh.southWinterSunlit90),
      },
      rules: ["olgyay57", "mahoney"], ...(trade ? { extra: ["overhangTrade" as ExtraId] } : {}),
    });
  }
  const e = sh.facades.E, w = sh.facades.W;
  if (e && w && Math.max(e.ratio, w.ratio) > SHOW.overhangRatio) {
    out.push({ id: "ewScreens", vars: { rE: cap(e.ratio), rW: cap(w.ratio), vsaE: r0(e.vsaMin), vsaW: r0(w.vsaMin), sW: r0(sum.W), sS: r0(sum.S), months: { months: sh.months } }, rules: ["olgyay57"] });
  }

  if (T.A1 >= 3) {
    const ranges = M.months.filter((m) => m.indicators.A1).map((m) => m.range);
    const wallRec: RecId = recs.has(13) ? 13 : 12, roofRec: RecId = recs.has(15) ? 15 : 14;
    out.push({
      id: "mass",
      vars: { A1: T.A1, range: r1(ranges.reduce((a, x) => a + x, 0) / ranges.length), massPct: r0(pct(g.strategy.mass)), wallRec, roofRec },
      rules: ["mahoney", "givoni92mass"], recs: [wallRec, roofRec], ...(roofRec === 14 ? { title: "massLightRoof" as AltTitleId } : {}),
    });
  }

  if (pct(g.strategy.massNight) >= SHOW.strategyPct) {
    const tooHot = b.months.flatMap((m, i) => (m.tDailyMax > 36 ? [i + 1] : []));
    out.push({ id: "nightVent", vars: { pct: r0(pct(g.strategy.massNight)), hours: g.strategy.massNight, hot: { months: tooHot }, nHot: tooHot.length }, rules: ["givoni92night"] });
  }

  if (pct(g.strategy.evapDirect) >= SHOW.strategyPct) {
    out.push({ id: "evap", vars: { pct: r0(pct(g.strategy.evapDirect)), hours: g.strategy.evapDirect, over44: b.extremes.h44 }, rules: ["givoni92evap"] });
    const sw = b.wind.find((x) => x.season === "summer");
    if (sw && sw.prevailingPct >= SHOW.windSteadyPct) {
      out.push({ id: "windCatcher", vars: { dir: { deg: sw.prevailingDeg }, dirPct: r0(sw.prevailingPct), shamal: r0(sw.shamalPct), speed: r1(sw.rose.meanSpeed) }, rules: ["fathy86", "givoni92evap"] });
    }
  }

  if (recs.has(16)) {
    out.push({ id: "outdoorSleep", vars: { A2: T.A2, months: { months: M.months.flatMap((m, i) => (m.indicators.A2 ? [i + 1] : [])) } }, rules: ["mahoney"], recs: [16] });
  }

  const open = ([9, 10, 11] as RecId[]).find((r) => recs.has(r))!;
  out.push({ id: "openings", vars: { rec: open, A1: T.A1, A3: T.A3 }, rules: ["mahoney"], recs: [open] });

  if (recs.has(6) || recs.has(7)) {
    out.push({ id: "airMovement", vars: { rec: recs.has(6) ? 6 : 7, H1: T.H1, H2: T.H2 }, rules: ["mahoney"], recs: [recs.has(6) ? 6 : 7] });
  }

  if (T.A3 >= 2 || pct(g.strategy.passiveSolar) >= SHOW.strategyPct) {
    // What the fixed south overhang does to the winter sun decides the last sentence (never a
    // claim the overhang numbers contradict).
    const tail: ExtraId = !sh.facades.S ? "winterSunNoShade" : sh.southWinterSunlit >= WINTER_SUN_OK ? "winterSunOk" : "winterSunLow";
    out.push({
      id: "winterSun",
      vars: { A3: T.A3, solarPct: r0(pct(g.strategy.passiveSolar)), wS: r0(win.S), wE: r0(win.E), wW: r0(win.W), wN: r0(win.N), months: { months: M.months.flatMap((m, i) => (m.day === "C" ? [i + 1] : [])) }, sunlit: r0(100 * sh.southWinterSunlit), ratio: r2(sh.facades.S?.ratio ?? 0), decAlt: r0(sh.decNoonAlt) },
      rules: ["mahoney", "givoni92solar"], extra: [tail],
    });
  }
  return out;
}
