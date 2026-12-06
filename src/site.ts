/** Built-in sites. v1 ships Baghdad only; the picker is ready for more. */
export interface Site {
  id: string;
  name: { en: string; ar: string };
  lat: number;
  lon: number;
  /** Hours east of UTC (Iraq: +3, no daylight saving since 2008). */
  tz: number;
  elevation: number;
  /** Bundled climate file release (built from ERA5). */
  climateRelease?: string;
}

export const SITES: Site[] = [
  { id: "baghdad", name: { en: "Baghdad", ar: "بغداد" }, lat: 33.3152, lon: 44.3661, tz: 3, elevation: 34, climateRelease: "2026.2" },
];

export const DEFAULT_SITE = SITES[0];
