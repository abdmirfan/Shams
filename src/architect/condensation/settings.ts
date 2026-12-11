/** Settings of the condensation check (saved in the project under ProjectState.analyses). */
import { getConstruction } from "../../materials/library";

export const DEFAULT_CONSTRUCTION = "wall-brick-240";
export type HumidityClass = 1 | 2 | 3 | 4 | 5;

export interface CondensationSettings {
  v: 1;
  construction: string;
  humidityClass: HumidityClass;
  /** Interior air-conditioned in summer (24 C at 50 %); off = never cooled. */
  cooled: boolean;
}

export function defaultSettings(): CondensationSettings {
  return { v: 1, construction: DEFAULT_CONSTRUCTION, humidityClass: 2, cooled: true };
}

/** Bounds-checked settings from anything (old project, hand-edited file): bad fields fall back to the default. */
export function normalizeSettings(s: unknown, known: (id: string) => boolean = (id) => !!getConstruction(id)): CondensationSettings {
  const d = defaultSettings();
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  const hc = Number(o.humidityClass);
  return {
    v: 1,
    construction: typeof o.construction === "string" && known(o.construction) ? o.construction : d.construction,
    humidityClass: Number.isInteger(hc) && hc >= 1 && hc <= 5 ? (hc as HumidityClass) : d.humidityClass,
    cooled: typeof o.cooled === "boolean" ? o.cooled : d.cooled,
  };
}
