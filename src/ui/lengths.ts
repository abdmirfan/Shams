/**
 * Lengths shown to the user follow the model file's unit (mm, cm, m, in, ft),
 * so a model drawn in millimetres reads in millimetres. Metres when no model
 * is open or the file stores no unit and the guess is metres. Every
 * calculation stays in metres; only display and input are converted.
 */
import { UNIT_SCALE, type Units } from "../import/types";
import { t } from "../i18n";

let unit: Units = "m";

export function setDisplayUnit(u: Units | undefined) { unit = u ?? "m"; }
export function displayUnit(): Units { return unit; }

/** Keeps a number and its sign (for example "180.3°") in reading order inside Arabic text. */
export const ltr = (s: string) => `\u2066${s}\u2069`;

/** Unit symbol in the UI language ("m" / "م"); in and ft stay as they are. */
export function unitSymbol(u: Units = unit): string {
  const T = t() as unknown as Record<string, unknown>;
  return typeof T[u] === "string" ? (T[u] as string) : u;
}

/** Metres -> number in the display unit. */
export const fromMetres = (m: number) => m / UNIT_SCALE[unit];
/** Number typed in the display unit -> metres. */
export const toMetres = (v: number) => v * UNIT_SCALE[unit];

/** A length in metres as text in the display unit, without the unit symbol. */
export function lenNum(m: number): string {
  const v = fromMetres(m);
  const digits = unit === "mm" ? 0 : unit === "cm" ? (Math.abs(v) < 10 ? 1 : 0) : Math.abs(v) < 10 ? 2 : 1;
  return Number(v.toFixed(digits)).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** A length in metres as text with the unit symbol, e.g. "51.0 m", "51,000 mm". */
export const len = (m: number) => `${lenNum(m)} ${unitSymbol()}`;
