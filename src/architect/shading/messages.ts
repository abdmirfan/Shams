/**
 * Text the panel builds from results (pure: no DOM, no current-language lookup, so both
 * languages are testable in Node). RTL rule: every number with its unit is one isolated
 * left-to-right run (U+2066 ... U+2069); words stay in the paragraph's own direction, so an
 * Arabic date range reads right to left (review should-fix 7).
 */
import { fromDayOfYear } from "../../solar/time";
import type { WindowFrame } from "./frame";
import { toLocalDir } from "./frame";
import type { CutoffPeriod, SunSample } from "./period";
import type { DeviceKind, SizeOutcome } from "./settings";
import { MAX_SIZE } from "./settings";
import { shadowAngles } from "./sizing";
import { fill, type AStrings } from "./strings";

export const iso = (s: string | number) => `⁦${s}⁩`;
export const pctIso = (f: number) => iso(`${Math.round(f * 100)} %`);
/** A share as a percentage that never rounds a partial share to 0 % or 100 % (review A6.1). */
export const sharePctIso = (f: number) => iso(`${f >= 1 ? 100 : f <= 0 ? 0 : Math.min(99, Math.max(1, Math.round(f * 100)))} %`);
const r2 = (v: number) => (Math.round(v * 100) / 100).toString();
const r3 = (v: number) => (Math.round(v * 1000) / 1000).toString();
/** A length in metres, isolated: "1.25 m" / "1.25 م". */
export const mIso = (T: AStrings, v: number, digits = 2) => iso(`${digits === 3 ? r3(v) : r2(v)} ${T.unitM}`);
export const degIso = (v: number) => iso(`${Math.round(v)}°`);

/** hh:mm, with 24:00 kept as the end of the day. */
export function hhmm(hours: number): string {
  if (!Number.isFinite(hours)) return "—";
  const total = Math.round(hours * 60);
  if (total === 1440) return "24:00";
  const h = Math.floor(total / 60) % 24, m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "1 May – 30 Sep, 09:00–17:00 solar time". */
export function periodText(T: AStrings, c: CutoffPeriod): string {
  return `${iso(c.startDay)} ${T.months[c.startMonth - 1]} – ${iso(c.endDay)} ${T.months[c.endMonth - 1]}${T.comma}${iso(`${hhmm(c.startHour)}–${hhmm(c.endHour)}`)} ${c.timeBase === "clock" ? T.timeClock : T.timeSolar}`;
}

/** A sample's date and time in its period's own time base (solar or clock), labelled with the base. */
export function whenText(T: AStrings, smp: SunSample, timeBase: CutoffPeriod["timeBase"]): string {
  const doy = smp.doy ?? Math.floor(smp.hoy / 24), hour = smp.hour ?? smp.hoy - doy * 24;
  const md = fromDayOfYear(doy);
  return `${iso(md.day)} ${T.months[md.month - 1]} ${iso(hhmm(hour))} ${timeBase === "clock" ? T.timeClock : T.timeSolar}`;
}

/** Suggestion key for a device that misses the goal, by where the worst sun comes from. Never the device already chosen. */
export function suggestKey(kind: DeviceKind, side: boolean): keyof AStrings["suggest"] | null {
  const k = (side ? "side" : "front") + kind.charAt(0).toUpperCase() + kind.slice(1);
  return k in { sideOverhang: 1, sideFins: 1, sideEggcrate: 1, sideLouvresH: 1, sideLouvresV: 1, frontOverhang: 1, frontFins: 1, frontEggcrate: 1, frontLouvresH: 1, frontLouvresV: 1 }
    ? (k as keyof AStrings["suggest"]) : null;
}

/**
 * The "Size it" message: the sizes (with a practicality note), or why the goal is not met, how
 * much of the period the largest size covers, and a suggestion that fits the device and the
 * direction of the worst sun (review B3, should-fix 6).
 */
export function sizeMessage(T: AStrings, out: SizeOutcome, kind: DeviceKind, frame: WindowFrame, timeBase: CutoffPeriod["timeBase"]): { text: string; warn: boolean } {
  const r = out.result!, d = out.settings.devices;
  const max = mIso(T, MAX_SIZE, 1);
  if (r.met) {
    let text = kind === "eggcrate" ? fill(T.sizedEgg, { depth: mIso(T, d.depth, 3), fin: mIso(T, d.depth * d.finRatio, 3) })
      : out.needExt ? fill(T.sizedExt, { depth: mIso(T, d.depth, 3), left: mIso(T, d.extLeft, 3), right: mIso(T, d.extRight, 3) })
      : fill(T.sized, { depth: mIso(T, d.depth, 3) });
    // Louvres are sized with their frame (review A6.4): say so, so the depth is not read as blades alone.
    if (kind === "louvresH" || kind === "louvresV") text += " " + fill(kind === "louvresH" ? T.sizedFrameH : T.sizedFrameV, { depth: mIso(T, d.depth, 3) });
    if (out.large) text += " " + T.sizedLarge;
    return { text, warn: out.large === true };
  }
  const share = r.check.front ? 1 - r.check.sunlitShare : 1;
  const tail = fill(T.notMetShare, { max, pct: sharePctIso(share) });
  if (out.reason === "extensions" && out.needExt) {
    return { text: `${fill(T.notMetExt, { left: mIso(T, out.needExt.left), right: mIso(T, out.needExt.right), max })} ${tail}`, warn: true };
  }
  const w = r.check.worstSample;
  if (!w) return { text: tail, warn: true };
  const { hsa, vsa } = shadowAngles(toLocalDir(frame, w.vec));
  const side = Math.abs(hsa) >= 30;
  const key = suggestKey(kind, side);
  const suggest = key ? T.suggest[key] : "";
  const when = whenText(T, w, timeBase);
  const why = side ? fill(T.notMetSide, { max, when, hsa: degIso(Math.abs(hsa)) })
    : fill(T.notMetFront, { max, when, hsa: degIso(Math.abs(hsa)), vsa: degIso(vsa) });
  return { text: `${why} ${tail} ${suggest}`.trim(), warn: true };
}
