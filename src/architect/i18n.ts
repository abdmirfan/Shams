/**
 * Strings of the architect tools in the current language (English or Arabic).
 * The tables live in shading/strings.ts (pure data, testable without a DOM);
 * this file only picks one with lang() from src/i18n.
 */
import { lang } from "../i18n";
import { AR, EN, fill, type AStrings } from "./shading/strings";

export type { AStrings };
export { fill };

/** Panel strings in the current language. */
export function astr(): AStrings {
  return lang() === "ar" ? AR : EN;
}
