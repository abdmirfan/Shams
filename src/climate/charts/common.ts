import { ar } from "../../i18n/ar";
import { en, type Strings } from "../../i18n/en";
import { lang as uiLang } from "../../i18n";
import { ALL_HOURS, type HourFilter } from "../stats";
import type { ChartOptions } from "./options";

export function stringsFor(o: ChartOptions): { S: Strings; rtl: boolean } {
  const l = o.lang ?? uiLang();
  return { S: l === "ar" ? ar : en, rtl: l === "ar" };
}

const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** "Summer (Jun–Aug) · 07:00–19:00" */
export function filterLabel(f: HourFilter = ALL_HOURS, S: Strings): string {
  const C = S.climate;
  const p = f.period.startsWith("m") ? S.months[Number(f.period.slice(1)) - 1] : C.periods[f.period as keyof typeof C.periods];
  const allDay = f.startHour === 0 && f.endHour === 23;
  return `${p} · ${allDay ? C.allDay : `⁦${hh(f.startHour)}–${hh((f.endHour + 1) % 24)}⁩`}`;
}
