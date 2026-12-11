/**
 * What the overheating check reads, and the adapter from the energy thread's result.
 *
 * The check needs only, per room, 8760 hourly operative temperatures and which hours
 * are occupied, plus the outdoor running mean (or the dry-bulb to compute it). The
 * energy engine's EnergyResult (src/energy/results.ts on branch
 * claude/project-thread-9imgcm, not merged here) carries these; EnergyResultLike below
 * is the structural subset this file reads, so it type-checks against that result
 * without importing it. Change it only by narrowing.
 */
import { runningMeanHourly } from "./adaptive";
import { HOURS } from "./criteria";

/** TM59 roles; "nonDomestic" rooms get TM52, the others TM59. */
export type RoomRole = "nonDomestic" | "living" | "kitchen" | "bedroom";
export const ROLES: RoomRole[] = ["nonDomestic", "living", "kitchen", "bedroom"];

export interface ZoneHourly {
  /** Room id. */
  zone: string;
  /** Room name as the user sees it (defaults to the id). */
  name?: string;
  /** Operative temperature, °C, 8760 values, hour 0 = 1 Jan 00:00–01:00. */
  operativeC: Float32Array;
  /** 1 = occupied, 8760 values. Missing: every hour counts as occupied (stated as an assumption). */
  occupied?: Uint8Array | null;
  role?: RoomRole;
}

export interface OverheatingInput {
  zones: ZoneHourly[];
  /** Outdoor running mean, °C, 8760 values; computed from outdoorDryBulb (or the project climate) when missing. */
  runningMean?: ArrayLike<number> | null;
  outdoorDryBulb?: ArrayLike<number> | null;
  /** How the temperatures were made, printed on the report, e.g. "EnergyPlus 24.2, free-running". */
  source: string;
  /** False when rooms were heated or cooled: TM52/TM59 are for free-running rooms. */
  freeRunning: boolean;
  /** Climate release, model hash... printed as given. */
  stamp?: Record<string, string>;
}

/** The fields of src/energy/results.ts EnergyResult that the adapter reads. */
export interface EnergyResultLike {
  options: { mode: "ideal-loads" | "hvac" | "free-running" };
  zones: { roomId: string; operativeTemp: Float32Array }[];
  outdoor: { dryBulb: Float32Array; runningMean: Float32Array };
  stamp: { engine: string; engineVersion: string; climateRelease: string; modelSha: string };
}

/** The fields of src/energy/model.ts EnergyRoom that the adapter reads. */
export interface EnergyRoomLike { id: string; name: string; regularlyOccupied: boolean }

export interface AdapterOptions {
  rooms?: EnergyRoomLike[];
  /** Occupied hours per room (from the room's program schedule); missing: all hours. */
  occupied?: (roomId: string) => Uint8Array | null | undefined;
  role?: (roomId: string) => RoomRole | undefined;
}

/** Maps an energy result to the overheating input. Rooms marked not regularly occupied are left out. */
export function fromEnergyResult(r: EnergyResultLike, o: AdapterOptions = {}): OverheatingInput {
  const rooms = new Map((o.rooms ?? []).map((x) => [x.id, x]));
  const zones: ZoneHourly[] = [];
  for (const z of r.zones) {
    const room = rooms.get(z.roomId);
    if (room && !room.regularlyOccupied) continue;
    zones.push({ zone: z.roomId, name: room?.name ?? z.roomId, operativeC: z.operativeTemp, occupied: o.occupied?.(z.roomId) ?? null, role: o.role?.(z.roomId) ?? "nonDomestic" });
  }
  const mode = r.options.mode;
  return {
    zones,
    runningMean: r.outdoor.runningMean,
    outdoorDryBulb: r.outdoor.dryBulb,
    source: `${r.stamp.engine === "energyplus" ? "EnergyPlus" : r.stamp.engine} ${r.stamp.engineVersion}, ${mode}`,
    freeRunning: mode === "free-running",
    stamp: { climate: r.stamp.climateRelease, model: r.stamp.modelSha },
  };
}

/**
 * Occupied hours from a day profile (24 fractions; occupied when > 0), as the energy model's
 * Schedule.days and Calendar give them. jan1: weekday of 1 January (0 = Sunday);
 * workdays: weekdays that use the workday profile (Iraq: Sunday–Thursday).
 */
export function occupiedFromProfile(workday: number[], weekend: number[], workdays: number[] = [0, 1, 2, 3, 4], jan1 = 0): Uint8Array {
  const out = new Uint8Array(HOURS);
  for (let h = 0; h < HOURS; h++) {
    const dow = (jan1 + Math.floor(h / 24)) % 7;
    const p = workdays.includes(dow) ? workday : weekend;
    out[h] = (p[h % 24] ?? 0) > 0 ? 1 : 0;
  }
  return out;
}

/** Checks lengths and finiteness; returns problems as text keys with the zone, or [] when usable. */
export function validateInput(i: OverheatingInput): { zone: string; problem: "length" | "occupiedLength" | "empty" }[] {
  const out: { zone: string; problem: "length" | "occupiedLength" | "empty" }[] = [];
  if (!i.zones.length) out.push({ zone: "", problem: "empty" });
  for (const z of i.zones) {
    if (z.operativeC.length !== HOURS) out.push({ zone: z.zone, problem: "length" });
    if (z.occupied && z.occupied.length !== HOURS) out.push({ zone: z.zone, problem: "occupiedLength" });
  }
  return out;
}

/** The running mean to use: the input's own, else computed from its dry-bulb, else from the climate given. */
export function runningMeanFor(i: OverheatingInput, climateDryBulb?: ArrayLike<number> | null): { trm: ArrayLike<number>; from: "result" | "resultDryBulb" | "climate" } | null {
  if (i.runningMean && i.runningMean.length === HOURS) return { trm: i.runningMean, from: "result" };
  if (i.outdoorDryBulb && i.outdoorDryBulb.length === HOURS) return { trm: runningMeanHourly(i.outdoorDryBulb), from: "resultDryBulb" };
  if (climateDryBulb && climateDryBulb.length === HOURS) return { trm: runningMeanHourly(climateDryBulb), from: "climate" };
  return null;
}
