/**
 * Solar position from the NOAA Solar Calculator equations
 * (based on Meeus, "Astronomical Algorithms"). Our own implementation.
 * Accuracy (NOAA): ~0.0167 deg for latitudes within +-72 deg, years 1800-2100.
 *
 * Conventions: azimuth clockwise from true north (0 = N, 90 = E),
 * altitude above the horizon, including NOAA's atmospheric refraction model.
 */

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export interface SunPosition {
  /** Apparent altitude (deg), refraction included. */
  altitude: number;
  /** Altitude without refraction (deg). */
  trueAltitude: number;
  /** Azimuth clockwise from true north (deg). */
  azimuth: number;
  /** Solar declination (deg). */
  declination: number;
  /** Equation of time (minutes). */
  equationOfTime: number;
  /** Sun-earth distance (AU). */
  radiusVector: number;
}

/** Julian day from a UTC timestamp in milliseconds. */
export function julianDay(utcMs: number): number {
  return utcMs / 86400000 + 2440587.5;
}

interface Core { decl: number; eot: number; r: number }

function core(jd: number): Core {
  const jc = (jd - 2451545) / 36525;
  const l0 = mod(280.46646 + jc * (36000.76983 + jc * 0.0003032), 360);
  const m = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const mr = m * RAD;
  const c = Math.sin(mr) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
    + Math.sin(2 * mr) * (0.019993 - 0.000101 * jc) + Math.sin(3 * mr) * 0.000289;
  const trueLong = l0 + c;
  const trueAnom = m + c;
  const r = (1.000001018 * (1 - e * e)) / (1 + e * Math.cos(trueAnom * RAD));
  const omega = 125.04 - 1934.136 * jc;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const meanObl = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obl = meanObl + 0.00256 * Math.cos(omega * RAD);
  const decl = Math.asin(Math.sin(obl * RAD) * Math.sin(appLong * RAD)) * DEG;
  const y = Math.tan((obl / 2) * RAD) ** 2;
  const l0r = l0 * RAD;
  const eot = 4 * DEG * (y * Math.sin(2 * l0r) - 2 * e * Math.sin(mr)
    + 4 * e * y * Math.sin(mr) * Math.cos(2 * l0r)
    - 0.5 * y * y * Math.sin(4 * l0r) - 1.25 * e * e * Math.sin(2 * mr));
  return { decl, eot, r };
}

/** NOAA's refraction correction (deg) for a true elevation in degrees. */
export function refraction(elev: number): number {
  if (elev > 85) return 0;
  const te = Math.tan(elev * RAD);
  let arcsec: number;
  if (elev > 5) arcsec = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  else if (elev > -0.575) arcsec = 1735 + elev * (-518.2 + elev * (103.4 + elev * (-12.79 + elev * 0.711)));
  else arcsec = -20.772 / te;
  return arcsec / 3600;
}

/** Sun position for a UTC instant (ms since epoch) at latitude/longitude (deg, east positive). */
export function sunPosition(utcMs: number, lat: number, lon: number): SunPosition {
  const { decl, eot, r } = core(julianDay(utcMs));
  const d = new Date(utcMs);
  const minutes = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 + d.getUTCMilliseconds() / 60000;
  const tst = mod(minutes + eot + 4 * lon, 1440);
  const ha = tst / 4 < 0 ? tst / 4 + 180 : tst / 4 - 180;
  const latr = lat * RAD, dr = decl * RAD, har = ha * RAD;
  const cosz = clamp(Math.sin(latr) * Math.sin(dr) + Math.cos(latr) * Math.cos(dr) * Math.cos(har), -1, 1);
  const zen = Math.acos(cosz) * DEG;
  const trueAlt = 90 - zen;
  const az = mod(Math.atan2(Math.sin(har), Math.cos(har) * Math.sin(latr) - Math.tan(dr) * Math.cos(latr)) * DEG + 180, 360);
  return { altitude: trueAlt + refraction(trueAlt), trueAltitude: trueAlt, azimuth: az, declination: decl, equationOfTime: eot, radiusVector: r };
}

export interface SunTimes {
  /** Local clock times in decimal hours (in the given time zone); NaN for polar day/night. */
  sunrise: number;
  solarNoon: number;
  sunset: number;
}

/**
 * Sunrise, solar noon and sunset (NOAA method, sun centre at -0.833 deg)
 * for a local calendar date, iterated so the declination matches each event.
 */
export function sunTimes(year: number, month: number, day: number, lat: number, lon: number, tz: number, depression = 0.833): SunTimes {
  const localMidnightUtc = Date.UTC(year, month - 1, day) - tz * 3600000;
  const noon = (guessHours: number) => {
    const { eot } = core(julianDay(localMidnightUtc + guessHours * 3600000));
    return (720 - 4 * lon - eot) / 60 + tz;
  };
  let sn = noon(12);
  sn = noon(sn);
  const event = (sign: 1 | -1) => {
    let t = sn + sign * 6;
    for (let i = 0; i < 4; i++) {
      const { decl, eot } = core(julianDay(localMidnightUtc + t * 3600000));
      const latr = lat * RAD, dr = decl * RAD;
      const cosH = (Math.cos((90 + depression) * RAD) - Math.sin(latr) * Math.sin(dr)) / (Math.cos(latr) * Math.cos(dr));
      if (cosH > 1 || cosH < -1) return NaN;
      const h = Math.acos(cosH) * DEG;
      t = (720 - 4 * (lon - sign * h) - eot) / 60 + tz;
    }
    return t;
  };
  return { sunrise: event(-1), solarNoon: sn, sunset: event(1) };
}

/** Unit vector pointing from the ground toward the sun, in Shams world axes (x = east, y = north, z = up). */
export function sunVector(altitudeDeg: number, azimuthDeg: number): [number, number, number] {
  const alt = altitudeDeg * RAD, az = azimuthDeg * RAD;
  return [Math.cos(alt) * Math.sin(az), Math.cos(alt) * Math.cos(az), Math.sin(alt)];
}

function mod(a: number, n: number) { return ((a % n) + n) % n; }
function clamp(v: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, v)); }
