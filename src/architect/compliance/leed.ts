/**
 * LEED® v4.1 BD+C, EQ credit Daylight, Option 1 (simulation: sDA and ASE), checked
 * against the published thresholds. Pre-check only: the points are what the criteria
 * give for Noor's numbers, not points awarded (documentation and GBCI review decide).
 *
 * Thresholds (LEED v4.1 BD+C reference guide, EQ credit Daylight, Option 1; checked
 * against LEEDuser's NC-v4.1 EQc7 credit page):
 *  - Average sDA300/50% over the total regularly occupied floor area:
 *      New Construction (and other BD+C types): ≥ 40 % = 1 point, ≥ 55 % = 2, ≥ 75 % = 3.
 *      Healthcare: ≥ 40 % = 1, ≥ 55 % = 2; ≥ 75 % = exemplary performance.
 *  - Each regularly occupied space at sDA300/50% ≥ 55 %: 1 additional point when the
 *    average earned 2 points, exemplary performance when it earned 3 (Healthcare:
 *    exemplary performance only).
 *  - Any regularly occupied space with ASE1000,250 above 10 %: the design must show how
 *    glare is addressed (no points; Noor lists the spaces).
 *  - Method: IES LM-83-12; grid no larger than 600 mm (2 ft) square at a 762 mm (30 in)
 *    work plane unless otherwise defined; hourly typical-year weather; 08:00–18:00.
 */

export type LeedProjectType = "newConstruction" | "healthcare";

/** One regularly occupied space, as the daylight thread's annual run gives it (adapter.ts). */
export interface DaylightSpace {
  id: string;
  name: string;
  /** Floor area of the space's sensor grid, m². */
  area: number;
  regularlyOccupied: boolean;
  /** Share of the space's area with DA300 ≥ 50 % (0-1). */
  sda: number;
  /** Share of the space's area with > 250 occupied hours of direct sun ≥ 1000 lx (0-1). */
  ase: number;
}

export interface AnnualDaylightInput {
  spaces: DaylightSpace[];
  /** Grid cell size, m. */
  gridSize: number;
  /** Sensor height above the floor, m. */
  workPlaneHeight: number;
  /** Occupied hours of the metrics (LM-83: 8 to 18). */
  occupancy: { start: number; end: number };
  /** The LM-83 operable-blind rule was applied to sDA. */
  blindsRuleApplied: boolean;
  /** "Radiance 5.4, annual, standard quality" etc. */
  source: string;
}

export const LEED_SDA_BANDS: Record<LeedProjectType, { min: number; points: number }[]> = {
  newConstruction: [{ min: 0.75, points: 3 }, { min: 0.55, points: 2 }, { min: 0.4, points: 1 }],
  healthcare: [{ min: 0.55, points: 2 }, { min: 0.4, points: 1 }],
};
export const LEED_SPACE_SDA = 0.55;
export const LEED_ASE_LIMIT = 0.1;
export const LEED_GRID_MAX = 0.6;
export const LEED_WORKPLANE = 0.762;
export const LEED_EXEMPLARY_SDA = 0.75;

export interface LeedResult {
  projectType: LeedProjectType;
  spaces: DaylightSpace[];
  area: number;
  avgSda: number;
  pointsFromAverage: number;
  /** Every space at sDA ≥ 55 %. */
  allSpaces55: boolean;
  points: number;
  exemplary: boolean;
  aseOver: DaylightSpace[];
  /** Reasons the numbers are provisional against the LEED method. */
  provisional: ("blinds" | "grid" | "workPlane" | "hours")[];
}

/** Band floors compare at 4 decimals of a share (0.01 pp) so 0.55 from float sums is not missed. */
const atLeast = (x: number, min: number) => Math.round(x * 1e4) >= Math.round(min * 1e4);

/**
 * The thresholds as numbers, so a code pack with a verified LEED row can supply them
 * (src/architect/codepacks/bind.ts); the defaults are the constants above.
 */
/** avg3: 3-point band (New Construction); exemplary: Healthcare's exemplary-performance average (own key, same 75 % today). */
export interface LeedLimits { avg1: number; avg2: number; avg3: number; exemplary: number; space: number; ase: number }
export const LEED_DEFAULT_LIMITS: LeedLimits = { avg1: 0.4, avg2: 0.55, avg3: 0.75, exemplary: LEED_EXEMPLARY_SDA, space: LEED_SPACE_SDA, ase: LEED_ASE_LIMIT };

function bands(projectType: LeedProjectType, L: LeedLimits) {
  return projectType === "healthcare" ? [{ min: L.avg2, points: 2 }, { min: L.avg1, points: 1 }] : [{ min: L.avg3, points: 3 }, { min: L.avg2, points: 2 }, { min: L.avg1, points: 1 }];
}

export function leedDaylight(i: AnnualDaylightInput, projectType: LeedProjectType = "newConstruction", L: LeedLimits = LEED_DEFAULT_LIMITS): LeedResult {
  const spaces = i.spaces.filter((s) => s.regularlyOccupied && s.area > 0);
  const area = spaces.reduce((a, s) => a + s.area, 0);
  const avgSda = area > 0 ? spaces.reduce((a, s) => a + s.area * s.sda, 0) / area : 0;
  const pointsFromAverage = bands(projectType, L).find((b) => atLeast(avgSda, b.min))?.points ?? 0;
  const allSpaces55 = spaces.length > 0 && spaces.every((s) => atLeast(s.sda, L.space));
  let points = pointsFromAverage, exemplary = false;
  if (projectType === "newConstruction") {
    if (allSpaces55 && pointsFromAverage === 2) points = 3;
    else if (allSpaces55 && pointsFromAverage === 3) exemplary = true;
  } else exemplary = atLeast(avgSda, L.exemplary) || (allSpaces55 && pointsFromAverage > 0);
  const provisional: LeedResult["provisional"] = [];
  if (!i.blindsRuleApplied) provisional.push("blinds");
  if (i.gridSize > LEED_GRID_MAX + 1e-6) provisional.push("grid");
  if (Math.abs(i.workPlaneHeight - LEED_WORKPLANE) > 0.005) provisional.push("workPlane");
  if (i.occupancy.start !== 8 || i.occupancy.end !== 18) provisional.push("hours");
  return { projectType, spaces, area, avgSda, pointsFromAverage, allSpaces55, points, exemplary, aseOver: spaces.filter((s) => s.ase > L.ase), provisional };
}
