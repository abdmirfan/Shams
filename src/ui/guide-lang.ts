/** The guide window's own language: independent of the app language, remembered, default = app language. */
export type GuideLang = "en" | "ar";
export const GUIDE_LANG_KEY = "shams.guideLang";

export function resolveGuideLang(stored: string | null | undefined, appLang: GuideLang): GuideLang {
  return stored === "en" || stored === "ar" ? stored : appLang;
}
export const otherGuideLang = (l: GuideLang): GuideLang => (l === "ar" ? "en" : "ar");
/** Label of the toggle: the language it switches to, written in that language. */
export const guideToggleLabel = (current: GuideLang) => (current === "ar" ? "English" : "العربية");
