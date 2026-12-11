/**
 * What the compliance pre-checks read, and the adapters from the other threads' results.
 *
 * Daylight (analyses thread, branch claude/project-thread-zbgygl, not merged here):
 * the annual run gives per sensor `PointMetrics` (src/daylight/metrics.ts: `da` = share of
 * occupied hours ≥ 300 lx, `aseHours` = occupied hours of direct sun ≥ 1000 lx), the
 * sensor areas, and the daylight-factor run gives `df` (%) per sensor. Rooms come from
 * CellOrigin.roomId (src/analysis/result-types.ts). The structural types below match
 * those fields without importing them.
 *
 * Envelope (energy thread, branch claude/project-thread-9imgcm): EnergyResult.envelope
 * (SurfaceSummary[]), read through edge.ts EnvelopeSurface.
 */
import type { AnnualDaylightInput, DaylightSpace } from "./leed";
import type { ProvisionSpace } from "./en17037";
import type { EdgeModelData } from "./edge";

/** src/daylight/metrics.ts PointMetrics, the two fields used. */
export interface PointMetricsLike { da: ArrayLike<number>; aseHours: ArrayLike<number> }

export interface RoomInfo {
  /** Index used in CellOrigin.roomId. */
  index: number;
  id: string;
  name: string;
  regularlyOccupied: boolean;
  /** EN 17037: vertical (side-lit) or horizontal (roof-lit) openings; default vertical. */
  openings?: "vertical" | "horizontal";
}

/** LM-83 thresholds: DA ≥ 50 % for sDA, more than 250 h for ASE. */
export const SDA_DA_SHARE = 0.5;
export const ASE_HOURS = 250;

/** Per-room sDA and ASE from per-sensor metrics. Sensors outside rooms (roomId < 0) are dropped. */
export function spacesFromSensors(m: PointMetricsLike, areas: ArrayLike<number>, roomId: ArrayLike<number>, rooms: RoomInfo[]): DaylightSpace[] {
  const acc = new Map<number, { a: number; sda: number; ase: number }>();
  for (let i = 0; i < areas.length; i++) {
    const r = roomId[i];
    if (r < 0) continue;
    const e = acc.get(r) ?? { a: 0, sda: 0, ase: 0 };
    e.a += areas[i];
    if (m.da[i] >= SDA_DA_SHARE) e.sda += areas[i];
    if (m.aseHours[i] > ASE_HOURS) e.ase += areas[i];
    acc.set(r, e);
  }
  return rooms.filter((r) => acc.has(r.index)).map((r) => {
    const e = acc.get(r.index)!;
    return { id: r.id, name: r.name, area: e.a, regularlyOccupied: r.regularlyOccupied, sda: e.a > 0 ? e.sda / e.a : 0, ase: e.a > 0 ? e.ase / e.a : 0 };
  });
}

/** Per-room sensor subsets for EN 17037 from a daylight-factor run (df in %). */
export function provisionSpacesFromDf(df: ArrayLike<number>, areas: ArrayLike<number>, roomId: ArrayLike<number>, rooms: RoomInfo[]): ProvisionSpace[] {
  return rooms.map((r) => {
    const a: number[] = [], d: number[] = [];
    for (let i = 0; i < areas.length; i++) if (roomId[i] === r.index) { a.push(areas[i]); d.push(df[i]); }
    return { id: r.id, name: r.name, openings: r.openings ?? "vertical", area: a, df: d };
  }).filter((s) => s.area.length > 0);
}

/** Everything the compliance panel can use; each part is optional. */
export interface ComplianceInput {
  annual?: AnnualDaylightInput | null;
  /** EN 17037 spaces (daylight factor or climate-based fractions). */
  provision?: { spaces: ProvisionSpace[]; source: string; workPlaneHeight?: number } | null;
  edge?: EdgeModelData | null;
}
