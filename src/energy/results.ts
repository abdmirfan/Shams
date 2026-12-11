/**
 * Results of an energy run, read back from EnergyPlus (results reader in
 * a later step). Shared contract with the architect tools and reports thread
 * (src/architect, src/reports): change fields only by adding, and announce it.
 *
 * Hourly series are Float32Array of 8760 values (hour 0 = 1 Jan 00:00-01:00,
 * EnergyPlus hour-ending values shifted to the hour they cover), in the
 * units named in the field.
 */

/** Which inputs and which engine build produced a result. Printed on every export. */
export interface ResultStamp {
  /** SHA-256 of the imported model file. */
  modelSha: string;
  /** Climate file release, e.g. "2026.2b" (ERA5) or "user:<sha256>" for an uploaded EPW. */
  climateRelease: string;
  /** Material library version, e.g. "2026.12-m1.1". */
  materialsLibrary: string;
  engine: "energyplus";
  engineVersion: string;
  /** SHA-256 of the engine pack manifest, or "unpinned" (development builds). */
  engineSha256: string;
  noorVersion: string;
  /** SHA-256 of the exact engine input (IDF): same hash, same simulation. */
  inputSha: string;
}

/**
 * ideal-loads: every conditioned room is held at its setpoints by an ideal
 *   system (EnergyPlus ZoneHVAC:IdealLoadsAirSystem); loads in kWh of heat.
 * hvac: a real system template (later stage); energy in kWh delivered per carrier.
 * free-running: no heating or cooling at all; temperatures float.
 */
export type RunMode = "ideal-loads" | "hvac" | "free-running";

export type Carrier = "electricity" | "naturalGas" | "diesel" | "lpg" | "districtCooling" | "districtHeating";

export type EndUse =
  | "heating" | "cooling" | "interiorLighting" | "exteriorLighting" | "interiorEquipment"
  | "fans" | "pumps" | "heatRejection" | "humidification" | "heatRecovery" | "waterSystems" | "generators";

export interface RunOptions {
  mode: RunMode;
  /**
   * HVAC availability per hour (1 = may run, 0 = off), e.g. a power-cut
   * pattern. Missing = always available. Applied as an EnergyPlus
   * availability schedule on the ideal-loads/HVAC system of every room;
   * free-running ignores it.
   */
  availability?: Uint8Array;
  /** Rooms (ids) to report hourly series for; default all. */
  hourlyRooms?: string[];
  /**
   * Opening operable windows (EnergyPlus ZoneVentilation:WindandStackOpenArea,
   * one per operable window). Missing = windows stay shut.
   */
  naturalVentilation?: NaturalVentilation;
  /**
   * Simulate only part of the year: `days` days from `startDay` (0 = 1 January, 365-day year), after
   * `leadInDays` simulated days (default 14, cut at 1 January) so the building's mass starts from a
   * realistic state, plus EnergyPlus's usual warm-up. Series stay 8760 long: NaN outside the simulated
   * days (lead-in included); totals, peaks and unmet hours count only the `days` window.
   */
  runPeriod?: RunPeriod;
}

export interface RunPeriod { startDay: number; days: number; leadInDays?: number }

/** First and last simulated day (0-based) and the window counted in totals. */
export function runPeriodDays(p: RunPeriod | undefined): { first: number; last: number; windowStart: number; windowEnd: number } {
  if (!p) return { first: 0, last: 364, windowStart: 0, windowEnd: 365 };
  const lead = p.leadInDays ?? 14;
  if (!(Number.isInteger(p.startDay) && p.startDay >= 0 && p.startDay <= 364)) throw new Error("runPeriod.startDay must be a whole day 0-364");
  if (!(Number.isInteger(p.days) && p.days >= 1 && p.startDay + p.days <= 365)) throw new Error("runPeriod.days must be a whole number ≥ 1 that ends by 31 December");
  if (!(Number.isInteger(lead) && lead >= 0)) throw new Error("runPeriod.leadInDays must be a whole number ≥ 0");
  return { first: Math.max(0, p.startDay - lead), last: p.startDay + p.days - 1, windowStart: p.startDay, windowEnd: p.startDay + p.days };
}

/** When operable windows open (all conditions must hold), and how they are modelled. */
export interface NaturalVentilation {
  /** Open only when the room is at least this warm, °C. */
  minIndoorC: number;
  /** ...and at most this warm, °C (100 = no limit). */
  maxIndoorC: number;
  /** Open only when outdoors is between these, °C. */
  minOutdoorC: number;
  maxOutdoorC: number;
  /** Open only when indoors is warmer than outdoors by at least this, K (-100 = no limit). */
  deltaC: number;
  /** Hourly schedule id (fraction open, 0-1); missing = always allowed. */
  scheduleId?: string;
  /** Discharge coefficient of the openings; missing = EnergyPlus's own (0.40 + 0.0045 |ΔT|). */
  dischargeCoefficient?: number;
}

/**
 * Noor's default: windows open when the room is above 22 °C and outdoors is
 * between 15 and 28 °C and cooler than the room (ASHRAE 55 adaptive-comfort
 * range of a Baghdad spring/autumn; users change it per project).
 */
export const DEFAULT_NATURAL_VENTILATION: NaturalVentilation = { minIndoorC: 22, maxIndoorC: 100, minOutdoorC: 15, maxOutdoorC: 28, deltaC: 0 };

export interface ZoneSeries {
  roomId: string;
  /** °C */
  airTemp: Float32Array;
  /** °C (mean of air and mean radiant temperature, EnergyPlus "Zone Operative Temperature"). */
  operativeTemp: Float32Array;
  /** % */
  relativeHumidity: Float32Array;
  /** kWh of sensible + latent heat delivered to the room per hour (ideal-loads and hvac modes). */
  heatingLoad?: Float32Array;
  /** Evaporative coolers: total (enthalpy) cooling, i.e. sensible cooling less the moisture they add. */
  coolingLoad?: Float32Array;
}

export interface EndUseTotal {
  endUse: EndUse;
  carrier: Carrier;
  /** kWh per year. */
  /** kWh over the year, or over the run period's window (RunOptions.runPeriod). */
  annual: number;
  /** kWh per hour; present when asked for (reports: grid vs generator split). */
  hourly?: Float32Array;
}

export interface SurfaceSummary {
  /** Face, aperture or door id in the energy model. */
  id: string;
  roomId: string;
  kind: "wall" | "roof" | "floor" | "window" | "skylight" | "door";
  boundary: "outdoors" | "ground" | "adiabatic" | "surface";
  /** m² (net of apertures for opaque faces). */
  area: number;
  /** Degrees clockwise from true north; NaN for horizontal surfaces. */
  azimuth: number;
  /** 0 = facing up, 90 = vertical, 180 = facing down. */
  tilt: number;
  constructionId: string;
  /** W/m²K including surface resistances, as Noor shows it (ISO 6946 for opaque, EN 673 for glazing). */
  uValue: number;
  /** Glazing only. */
  shgc?: number;
  vt?: number;
}

export interface WindowSeries {
  apertureId: string;
  roomId: string;
  /** Wh per hour: solar radiation transmitted through the glazing ("Surface Window Transmitted Solar Radiation Energy"). */
  transmittedSolar: Float32Array;
  /** Wh per hour: net heat gain to the room through the window ("Surface Window Heat Gain Energy" minus "... Heat Loss Energy"). */
  netHeatGain: Float32Array;
}

export interface EnergyResult {
  stamp: ResultStamp;
  options: RunOptions;
  /** Conditioned floor area, m², and total floor area. */
  conditionedArea: number;
  floorArea: number;
  zones: ZoneSeries[];
  outdoor: {
    /** °C */
    dryBulb: Float32Array;
    /** °C, running mean of daily mean outdoor temperature (comfort-inputs.ts runningMeanOutdoor). */
    runningMean: Float32Array;
  };
  endUses: EndUseTotal[];
  /** kWh per m² of conditioned floor per year, all end uses and carriers (site energy). */
  eui: number;
  /**
   * Peak hourly loads, kW (ideal-loads / hvac): heat delivered to the rooms (in hvac mode the room side only,
   * without the outdoor-air load the unit also handles). hvacElectricity: peak hourly HVAC electricity, kW (hvac mode).
   */
  peaks: { heating: number; cooling: number; hvacElectricity?: number };
  /** Water bought, m³ over the year (or the run period's window): evaporative coolers' pads, blowdown included (hvac mode). */
  water?: { evaporativeCoolers: number };
  /** Hours a room was more than 1.11 K (2 °F, the usual 90.1 Appendix G / LEED tolerance) above its cooling or below its heating setpoint while the system was meant to run. */
  unmetHours: { heating: number; cooling: number };
  envelope: SurfaceSummary[];
  windows: WindowSeries[];
  /** EnergyPlus warnings and severe errors (eplusout.err), for the run log. */
  warnings: string[];
}
