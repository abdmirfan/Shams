/**
 * Language-aware wording of the booklet's numbers (pure: no DOM). Numbers use Western digits in
 * both languages; in Arabic every number, unit pair or Latin code is wrapped in a left-to-right
 * isolate (U+2066 … U+2069) so the bidi algorithm never reorders "−3.5" or "08:00–16:00".
 */
import { en } from "../../i18n/en";
import { ar } from "../../i18n/ar";
import type { Strings } from "../../i18n/en";
import { RULE_SHORT, type Guideline, type GVal } from "./guidelines";
import { fill, type BStrings, AR, EN } from "./strings";

export interface Lang {
  rtl: boolean;
  S: BStrings;
  /** The app's tables (month names, compass letters, Givoni zone names). */
  A: Strings;
}

export function langFor(code: "en" | "ar"): Lang {
  return code === "ar" ? { rtl: true, S: AR, A: ar } : { rtl: false, S: EN, A: en };
}

export const LRI = "⁦", PDI = "⁩";
/** Left-to-right isolate in Arabic text; unchanged in English. */
export const iso = (L: Lang, s: string) => (L.rtl ? `${LRI}${s}${PDI}` : s);

const OPEN_ISO = /[\u2066\u2067\u2068]/g, CLOSE_ISO = /\u2069/g;
/**
 * Arabic text drawn on a page: every number run that is not already inside an isolate ("08:00",
 * "40–80 %", "−1.2", "45°", "3.2") is wrapped in a left-to-right isolate, so hard-coded numbers in
 * the string tables read as correctly as the ones filled in through num().
 *
 * The number's unit and comparison go into the same isolate, so the whole quantity is one
 * left-to-right run: "≥ 40 °م" → "⁦≥ 40 °م⁩", "{t} °م" with t isolated → "⁦44 °م⁩", "> 10 ×" →
 * "⁦> 10 ×⁩". Outside an isolate a degree sign or a comparison is neutral and takes the Arabic
 * direction: "° 44م" and a mirrored "<" were the result (laptop check of main ffad36e).
 * Spaces inside become no-break spaces (line wrapping never splits a quantity).
 */
export function isoNums(s: string): string {
  s = glueQuantities(s);
  let out = "", depth = 0, i = 0;
  const NUM = new RegExp(String.raw`(?:${CMP}[ \u00a0]?)?[−\-+]?\d[\d.,:]*(?:[–\-][−\-]?\d[\d.,:]*)*(?:[ \u00a0]?${UNIT})?`, "y");
  while (i < s.length) {
    const c = s[i];
    if (c === "\u2066" || c === "\u2067" || c === "\u2068") { depth++; out += c; i++; continue; }
    if (c === "\u2069") { depth = Math.max(0, depth - 1); out += c; i++; continue; }
    if (depth === 0 && /[−\-+\d<>≤≥]/.test(c)) {
      NUM.lastIndex = i;
      const m = NUM.exec(s);
      // A sign alone (a dash between words) is not a number.
      if (m && /\d/.test(m[0]) && !/[A-Za-z\d]/.test(s[i - 1] ?? "")) {
        out += `${LRI}${m[0].replace(/ /g, "\u00a0")}${PDI}`;
        i += m[0].length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

/** Comparison signs and units that belong with a number. */
const CMP = "[<>≤≥]";
const UNIT = "(?:°م|°C|°|%|×)";
/**
 * Moves a comparison just before an isolate, and a unit just after it, inside the isolate:
 * "≥ ⁦40⁩" → "⁦≥ 40⁩", "⁦44⁩ °م" → "⁦44 °م⁩".
 */
export function glueQuantities(s: string): string {
  return s
    .replace(new RegExp(`(${CMP})[ \u00a0]?\u2066`, "g"), (_m, op: string) => `\u2066${op}\u00a0`)
    .replace(new RegExp(`\u2069([ \u00a0]?)(${UNIT})`, "g"), (_m, sp: string, u: string) => `${sp ? "\u00a0" : ""}${u}\u2069`);
}
/** Closes isolates a cut (truncation) left open. */
export function closeIsolates(s: string): string {
  const open = (s.match(OPEN_ISO) ?? []).length - (s.match(CLOSE_ISO) ?? []).length;
  return open > 0 ? s + PDI.repeat(open) : s;
}

/** Fixed decimals, Western digits, true minus sign. */
export function nf(v: number, d = 0): string {
  if (!Number.isFinite(v)) return "–";
  const s = v.toFixed(d);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s.replace(/^-/, "−");
}
export const num = (L: Lang, v: number, d = 0) => iso(L, nf(v, d));
export const pct = (L: Lang, v: number, d = 0) => iso(L, `${nf(v, d)}\u00a0%`);

export const monthName = (L: Lang, m: number) => L.A.months[m - 1];

/** Months 1-12 as ranges: [5,6,7,8,9,10] → "May–Oct"; wraps over the new year ([12,1,2] → "Dec–Feb"). */
export function monthList(L: Lang, months: number[]): string {
  if (!months.length) return "–";
  const set = new Set(months);
  if (set.size === 12) return L.A.months[0] + "–" + L.A.months[11];
  // Start a run where the previous month is not in the set.
  const runs: [number, number][] = [];
  for (let m = 1; m <= 12; m++) {
    if (!set.has(m) || set.has(((m + 10) % 12) + 1)) continue;
    let e = m;
    while (set.has((e % 12) + 1)) e = (e % 12) + 1;
    runs.push([m, e]);
  }
  return runs.map(([a, b]) => (a === b ? monthName(L, a) : `${monthName(L, a)}–${monthName(L, b)}`)).join(L.S.listSep);
}

/** Compass word for a direction in degrees (16 points). */
export const compass = (L: Lang, deg: number) => L.S.compass[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
/** Compass letters (app's wind rose labels). */
export const compassShort = (L: Lang, deg: number) => L.A.climate.wind.dirs[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

/** "14:00–15:00" for an hour record. */
export const hourRange = (L: Lang, h: number) => iso(L, `${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00`);
/** "14:30" from decimal hours. */
export function clock(L: Lang, hours: number): string {
  if (!Number.isFinite(hours)) return "–";
  const t = Math.round(hours * 60);
  return iso(L, `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
}

function val(L: Lang, v: GVal): string {
  if (typeof v === "number") return num(L, v, Number.isInteger(v) ? 0 : Math.abs(v * 10 - Math.round(v * 10)) < 1e-9 ? 1 : 2);
  if ("months" in v) return monthList(L, v.months);
  if ("gt" in v) return iso(L, `>\u00a0${nf(v.gt)}`);
  return compass(L, v.deg);
}

/** Title, text and rule line of a guideline in a language. */
export function guidelineText(L: Lang, g: Guideline): { title: string; text: string; rule: string } {
  const T = L.S.guides[g.id];
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(g.vars)) vars[k] = val(L, v);
  // A Mahoney recommendation number in vars ("rec", "wallRec", ...) also gives its words ("recText", "wallRecText").
  for (const [k, v] of Object.entries(g.vars)) if (/(^r|R)ec$/.test(k) && typeof v === "number") vars[`${k}Text`] = L.S.recs[v as keyof BStrings["recs"]];
  const recs = (g.recs ?? []).map((n) => fill(L.S.mahoneyRec, { n: num(L, n) }));
  const rule = [...recs, ...g.rules.map((r) => iso(L, RULE_SHORT[r]))].join("; ");
  const text = [fill(T.text, vars), ...(g.extra ?? []).map((x) => fill(L.S.extras[x], vars))].join(" ");
  return { title: fill(g.title ? L.S.altTitles[g.title] : T.title, vars), text, rule };
}
