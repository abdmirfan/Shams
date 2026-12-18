/**
 * EnergyPlus Weather (EPW) file reader.
 *
 * Format: EnergyPlus "Auxiliary Programs" documentation, chapter "Weather
 * Converter Program", section "EnergyPlus Weather File (EPW) Data
 * Dictionary". 8 header lines (LOCATION, DESIGN CONDITIONS, TYPICAL/EXTREME
 * PERIODS, GROUND TEMPERATURES, HOLIDAYS/DAYLIGHT SAVINGS, COMMENTS 1,
 * COMMENTS 2, DATA PERIODS), then one comma-separated row per record:
 *
 *   0 year, 1 month, 2 day, 3 hour (1..24, hour ENDING), 4 minute, 5 flags,
 *   6 dry bulb °C, 7 dew point °C, 8 RH %, 9 station pressure Pa,
 *   10 extraterrestrial horizontal Wh/m², 11 extraterrestrial direct normal,
 *   12 horizontal infrared, 13 global horizontal (GHI), 14 direct normal (DNI),
 *   15 diffuse horizontal (DHI), 16-18 illuminances lux, 19 zenith luminance,
 *   20 wind direction ° (from, clockwise from north), 21 wind speed m/s,
 *   22 total sky cover tenths, 23 opaque sky cover tenths, 24 visibility km,
 *   25 ceiling height m, 26 present weather observation, 27 present weather
 *   codes, 28 precipitable water mm, 29 aerosol optical depth, 30 snow depth cm,
 *   31 days since last snowfall, 32 albedo, 33 liquid precipitation depth mm,
 *   34 liquid precipitation quantity h.
 *
 * Missing values use per-field codes (99.9, 999, 9999, 999999 ...). As in
 * EnergyPlus, a value at or above its code is "missing"; we store NaN.
 *
 * The parser takes text, so the bundled file and a user's own EPW go through
 * exactly the same code. It keeps 8760 hours (a non-leap year): 29 February
 * of a leap-year file is dropped; sub-hourly files keep the record that ends
 * each hour.
 */

export interface EpwLocation {
  city: string;
  region: string;
  country: string;
  source: string;
  wmo: string;
  lat: number;
  lon: number;
  /** Hours from UTC. */
  tz: number;
  elevation: number;
}

/** Hourly fields kept as Float32Array(8760), NaN where the file says "missing". */
export const EPW_FIELDS = {
  dryBulb: { col: 6, missing: 99.9 },
  dewPoint: { col: 7, missing: 99.9 },
  rh: { col: 8, missing: 999 },
  pressure: { col: 9, missing: 999999 },
  extHorRad: { col: 10, missing: 9999 },
  extDirRad: { col: 11, missing: 9999 },
  horIR: { col: 12, missing: 9999 },
  ghi: { col: 13, missing: 9999 },
  dni: { col: 14, missing: 9999 },
  dhi: { col: 15, missing: 9999 },
  ghIllum: { col: 16, missing: 999999 },
  dnIllum: { col: 17, missing: 999999 },
  dhIllum: { col: 18, missing: 999999 },
  zenithLum: { col: 19, missing: 9999 },
  windDir: { col: 20, missing: 999 },
  windSpeed: { col: 21, missing: 999 },
  totalSky: { col: 22, missing: 99 },
  opaqueSky: { col: 23, missing: 99 },
  visibility: { col: 24, missing: 9999 },
  ceiling: { col: 25, missing: 99999 },
  precipWater: { col: 28, missing: 999 },
  aod: { col: 29, missing: 0.999 },
  snowDepth: { col: 30, missing: 999 },
  daysSinceSnow: { col: 31, missing: 99 },
  albedo: { col: 32, missing: 999 },
  rainDepth: { col: 33, missing: 999 },
  rainHours: { col: 34, missing: 99 },
} as const;
export type EpwField = keyof typeof EPW_FIELDS;

export const HOURS = 8760;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** First hour index (0-based) of each month in a non-leap year, plus 8760 at the end. */
export const MONTH_START: number[] = MONTH_DAYS.reduce((a, d) => (a.push(a[a.length - 1] + d * 24), a), [0]);

export type EpwData = {
  location: EpwLocation;
  /** The 8 header lines as written in the file. */
  header: string[];
  comments: string[];
  /** Year of each hour's source record (typical-year files mix years). */
  year: Uint16Array;
  /** 1..12 */
  month: Uint8Array;
  /** 1..31 */
  day: Uint8Array;
  /** 0..23: hour index; the record covers hh:00 to hh+1:00 (EPW hour hh+1). */
  hour: Uint8Array;
} & { [K in EpwField]: Float32Array };

export class EpwError extends Error {
  constructor(message: string, readonly code: "header" | "rows" | "format") {
    super(message);
    this.name = "EpwError";
  }
}

function num(s: string | undefined): number {
  if (s == null) return NaN;
  const v = Number(s.trim());
  return s.trim() === "" ? NaN : v;
}

export function parseEpw(text: string): EpwData {
  // Strip a UTF-8 BOM and split on any newline style.
  const lines = text.replace(/^﻿/, "").split(/\r\n|\n|\r/);
  if (lines.length < 9 || !/^LOCATION\s*,/i.test(lines[0])) throw new EpwError("Not an EPW file: the first line must start with LOCATION.", "header");
  const header = lines.slice(0, 8);
  const L = lines[0].split(",");
  const location: EpwLocation = {
    city: (L[1] ?? "").trim(),
    region: (L[2] ?? "").trim(),
    country: (L[3] ?? "").trim(),
    source: (L[4] ?? "").trim(),
    wmo: (L[5] ?? "").trim(),
    lat: num(L[6]),
    lon: num(L[7]),
    tz: num(L[8]),
    elevation: num(L[9]),
  };
  if (![location.lat, location.lon, location.tz].every(Number.isFinite)) throw new EpwError("The LOCATION line has no valid latitude, longitude or time zone.", "header");
  const comments = header.filter((l) => /^COMMENTS/i.test(l)).map((l) => l.replace(/^COMMENTS\s*\d*\s*,/i, "").trim());
  const dp = header.find((l) => /^DATA PERIODS/i.test(l))?.split(",");
  const perHour = Math.max(1, Math.round(num(dp?.[2])) || 1);

  const out = {
    location, header, comments,
    year: new Uint16Array(HOURS), month: new Uint8Array(HOURS), day: new Uint8Array(HOURS), hour: new Uint8Array(HOURS),
  } as EpwData;
  const fields = Object.entries(EPW_FIELDS) as [EpwField, { col: number; missing: number }][];
  for (const [k] of fields) out[k] = new Float32Array(HOURS).fill(NaN);
  const filled = new Uint8Array(HOURS);

  let rows = 0;
  for (let li = 8; li < lines.length; li++) {
    const line = lines[li];
    if (!line.trim()) continue;
    const c = line.split(",");
    if (c.length < 22) throw new EpwError(`Line ${li + 1} has ${c.length} fields; an EPW data row has 35.`, "format");
    const month = Math.round(num(c[1])), day = Math.round(num(c[2])), hr = Math.round(num(c[3]));
    const minute = Math.round(num(c[4]));
    if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31 && hr >= 1 && hr <= 24)) throw new EpwError(`Line ${li + 1}: date or hour out of range.`, "format");
    rows++;
    if (month === 2 && day === 29) continue; // leap day: keep a 365-day year
    if (day > MONTH_DAYS[month - 1]) throw new EpwError(`Line ${li + 1}: ${month}/${day} is not a date.`, "format");
    // Sub-hourly: keep the record that ends the hour (minute 60, or 0 in some writers).
    if (perHour > 1 && !(minute === 60 || minute === 0)) continue;
    const idx = MONTH_START[month - 1] + (day - 1) * 24 + (hr - 1);
    out.year[idx] = Math.round(num(c[0])) || 0;
    out.month[idx] = month;
    out.day[idx] = day;
    out.hour[idx] = hr - 1;
    for (const [k, f] of fields) {
      const v = num(c[f.col]);
      out[k][idx] = Number.isFinite(v) && v < f.missing ? v : NaN;
    }
    // EPW: 360 and 0 both mean north. Keep 0..360 as written; binning wraps.
    filled[idx] = 1;
  }
  let missingHours = 0;
  for (let i = 0; i < HOURS; i++) if (!filled[i]) missingHours++;
  if (missingHours) throw new EpwError(`The file has ${rows} data rows but ${missingHours} hours of the year are missing. A full hourly year is needed.`, "rows");
  return out;
}

/** Average of a field over a range of hours, skipping missing values. */
export function meanOf(a: Float32Array, from = 0, to = a.length): number {
  let s = 0, n = 0;
  for (let i = from; i < to; i++) if (!Number.isNaN(a[i])) { s += a[i]; n++; }
  return n ? s / n : NaN;
}

/**
 * Release label for result headers, e.g. "Baghdad ERA5 2026.2" for our own
 * files (the release is written in COMMENTS 2), else "<city> <source>".
 */
export function epwLabel(d: EpwData): string {
  const rel = d.comments.join(" ").match(/climate data release\s+(\d{4}\.\d+[a-z]?)/i)?.[1];
  const city = d.location.city || "EPW";
  if (rel && /ERA5/i.test(d.location.source)) return `${city} ERA5 ${rel}`;
  return `${city} ${d.location.source}`.trim();
}

/**
 * Label as shown in the UI. In Arabic the English city name is left out of an ERA5 label
 * ("Baghdad ERA5 2026.2d" -> "ERA5 2026.2d"), as the Site panel already does; the city is named
 * elsewhere on the screen in Arabic. Other labels (a user's own EPW) are shown unchanged.
 */
export function climateLabelFor(label: string, language: "en" | "ar"): string {
  if (language !== "ar") return label;
  const m = label.match(/^.*?\s(ERA5 \d{4}\.\d+[a-z]?)$/);
  return m ? m[1] : label;
}
