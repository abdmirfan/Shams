/**
 * PET of a comfort-map day (src/climate/pet.ts) for every person-hour, in the pool's workers:
 * one steady MEMI solve costs ~14 µs, so 5000 persons x 24 hours is ~1.7 s of CPU, well over the
 * 100 ms the UI thread may block.
 *
 * Wind: PET takes the wind at body height. The comfort map has no wind field yet (CFD comes
 * later), so every person gets the weather file's 10 m wind brought down to 1.1 m by a log profile
 * over open terrain (windAtBodyHeight). This is the same "open-site wind everywhere" simplification
 * the UTCI map makes with its 10 m wind input; the Methods page says so.
 */
import { petBody, windAtBodyHeight, PET_STANDARD_PERSON, type PetBody, type PetPerson, pet } from "../climate/pet";
import type { SunHoursPool } from "../analysis/pool";

const H = 24;

export interface PetSetup {
  key: number;
  person: PetPerson;
  /** The day's hourly air temperature °C, 10 m wind m/s, RH % and pressure hPa (24 each). */
  air: Float32Array;
  wind10: Float32Array;
  rh: Float32Array;
  pHpa: Float32Array;
}

/** Person-major T_mrt (24 per person) in, PET (NaN: no steady state) out. */
export function petCells(s: PetSetup, body: PetBody, tmrt: Float32Array): Float32Array {
  const n = tmrt.length / H;
  const out = new Float32Array(tmrt.length);
  for (let h = 0; h < H; h++) {
    const ta = s.air[h]!, v = windAtBodyHeight(s.wind10[h]!), rh = s.rh[h]!, p = s.pHpa[h]!;
    for (let i = 0; i < n; i++) out[i * H + h] = pet(ta, tmrt[i * H + h]!, v, rh, p, body);
  }
  return out;
}

/** Worker-side state of one PET run (worker-core CALLS petSetup / petChunk). */
let cache: { key: number; setup: PetSetup; body: PetBody } | null = null;
export const petWorkerCalls = {
  petSetup: (a: PetSetup) => { cache = { key: a.key, setup: a, body: petBody(a.person) }; return true; },
  petChunk: (a: { key: number; tmrt: Float32Array }) => {
    if (!cache || cache.key !== a.key) throw new Error("petChunk: run constants not in this worker");
    return petCells(cache.setup, cache.body, a.tmrt);
  },
  petRelease: () => { cache = null; return true; },
};

let nextKey = 1;
/** Persons per chunk: 512 x 24 PET ~ 0.17 s per task. */
const CHUNK = 512;

/** PET for every person-hour of a comfort day, spread over the pool's workers. */
export async function runPet(a: {
  pool: SunHoursPool;
  tmrt: Float32Array;
  air: Float32Array;
  wind10: Float32Array;
  rh: Float32Array;
  pHpa: Float32Array;
  person?: PetPerson;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}): Promise<Float32Array> {
  const persons = a.tmrt.length / H;
  const key = nextKey++;
  const setup: PetSetup = { key, person: a.person ?? { ...PET_STANDARD_PERSON }, air: a.air, wind10: a.wind10, rh: a.rh, pHpa: a.pHpa };
  const chunks = [];
  for (let i = 0; i < persons; i += CHUNK) {
    const lo = i, hi = Math.min(persons, i + CHUNK);
    chunks.push(() => { const tmrt = a.tmrt.slice(lo * H, hi * H); return { args: { key, tmrt }, transfer: [tmrt.buffer] }; });
  }
  const out = new Float32Array(a.tmrt.length);
  try {
    const parts = await a.pool.mapChunks<Float32Array>({ fn: "petSetup", args: setup }, "petChunk", chunks,
      { signal: a.signal, onProgress: a.onProgress });
    parts.forEach((p, k) => out.set(p, k * CHUNK * H));
  } finally {
    await a.pool.callAll("petRelease", {}).catch(() => undefined);
  }
  return out;
}
