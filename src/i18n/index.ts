import { ar } from "./ar";
import { en, type Strings } from "./en";

export type Lang = "en" | "ar";
const tables: Record<Lang, Strings> = { en, ar };
let current: Lang = ((typeof localStorage !== "undefined" ? localStorage.getItem("shams.lang") : null) as Lang) || "en";
const listeners = new Set<() => void>();

export const t = (): Strings => tables[current];
export const lang = () => current;
export function setLang(l: Lang) {
  current = l;
  localStorage.setItem("shams.lang", l);
  document.documentElement.lang = l;
  document.documentElement.dir = l === "ar" ? "rtl" : "ltr";
  listeners.forEach((f) => f());
}
export const onLang = (f: () => void) => listeners.add(f);
export const fmt = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
