/** Built-in sites: the 18 governorate capitals of Iraq. */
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

/**
 * The 18 governorate capitals of Iraq, same coordinates as tools/climate/config.py
 * (city centre, elevation approximate). Baghdad first: it is the default.
 * A city's climate file may not be installed yet; see src/climate/builtin.ts.
 */
export const SITES: Site[] = [
  { id: "baghdad", name: { en: "Baghdad", ar: "بغداد" }, lat: 33.3152, lon: 44.3661, tz: 3, elevation: 34, climateRelease: "2026.2" },
  { id: "basra", name: { en: "Basra", ar: "البصرة" }, lat: 30.5085, lon: 47.7804, tz: 3, elevation: 5, climateRelease: "2026.2" },
  { id: "mosul", name: { en: "Mosul", ar: "الموصل" }, lat: 36.345, lon: 43.145, tz: 3, elevation: 223, climateRelease: "2026.2" },
  { id: "erbil", name: { en: "Erbil", ar: "أربيل" }, lat: 36.1912, lon: 44.0092, tz: 3, elevation: 414, climateRelease: "2026.2" },
  { id: "sulaymaniyah", name: { en: "Sulaymaniyah", ar: "السليمانية" }, lat: 35.5613, lon: 45.4355, tz: 3, elevation: 882, climateRelease: "2026.2" },
  { id: "duhok", name: { en: "Duhok", ar: "دهوك" }, lat: 36.8669, lon: 42.9503, tz: 3, elevation: 565, climateRelease: "2026.2" },
  { id: "kirkuk", name: { en: "Kirkuk", ar: "كركوك" }, lat: 35.4681, lon: 44.3922, tz: 3, elevation: 350, climateRelease: "2026.2" },
  { id: "baqubah", name: { en: "Baqubah", ar: "بعقوبة" }, lat: 33.7466, lon: 44.6437, tz: 3, elevation: 45, climateRelease: "2026.2" },
  { id: "ramadi", name: { en: "Ramadi", ar: "الرمادي" }, lat: 33.4258, lon: 43.2992, tz: 3, elevation: 50, climateRelease: "2026.2" },
  { id: "tikrit", name: { en: "Tikrit", ar: "تكريت" }, lat: 34.6071, lon: 43.6782, tz: 3, elevation: 110, climateRelease: "2026.2" },
  { id: "hillah", name: { en: "Hillah", ar: "الحلة" }, lat: 32.4637, lon: 44.4196, tz: 3, elevation: 34, climateRelease: "2026.2" },
  { id: "karbala", name: { en: "Karbala", ar: "كربلاء" }, lat: 32.616, lon: 44.0249, tz: 3, elevation: 35, climateRelease: "2026.2" },
  { id: "najaf", name: { en: "Najaf", ar: "النجف" }, lat: 32.0259, lon: 44.3462, tz: 3, elevation: 60, climateRelease: "2026.2" },
  { id: "diwaniyah", name: { en: "Diwaniyah", ar: "الديوانية" }, lat: 31.9929, lon: 44.925, tz: 3, elevation: 20, climateRelease: "2026.2" },
  { id: "kut", name: { en: "Kut", ar: "الكوت" }, lat: 32.5128, lon: 45.8182, tz: 3, elevation: 20, climateRelease: "2026.2" },
  { id: "amarah", name: { en: "Amarah", ar: "العمارة" }, lat: 31.8356, lon: 47.1447, tz: 3, elevation: 10, climateRelease: "2026.2" },
  { id: "nasiriyah", name: { en: "Nasiriyah", ar: "الناصرية" }, lat: 31.0439, lon: 46.2575, tz: 3, elevation: 5, climateRelease: "2026.2" },
  { id: "samawah", name: { en: "Samawah", ar: "السماوة" }, lat: 31.3099, lon: 45.2803, tz: 3, elevation: 10, climateRelease: "2026.2" },
];

export const DEFAULT_SITE = SITES[0];

/** Sites for a picker: Baghdad first, then the rest alphabetically in the given language. */
export function sortedSites(lang: "en" | "ar"): Site[] {
  const rest = SITES.filter((s) => s.id !== DEFAULT_SITE.id).sort((a, b) => a.name[lang].localeCompare(b.name[lang], lang));
  return [DEFAULT_SITE, ...rest];
}

export function siteById(id: string | null | undefined): Site | undefined {
  return SITES.find((s) => s.id === id);
}

const NEW_SITE_KEY = "shams.newProjectCity";

/** City chosen on the Projects screen for the next new project (Baghdad if none). */
export function newProjectSite(): Site {
  try {
    return siteById(localStorage.getItem(NEW_SITE_KEY)) ?? DEFAULT_SITE;
  } catch {
    return DEFAULT_SITE;
  }
}
export function setNewProjectSite(id: string) {
  try {
    localStorage.setItem(NEW_SITE_KEY, id);
  } catch { /* storage unavailable: the choice just is not remembered */ }
}
