/**
 * Worker-side core of the massing feedback: keeps the parsed climate file and the period skies
 * of the last climate, and computes the radiation of a massing (solar.ts). Also runs in place in
 * Node tests (client.ts) and is never imported by the UI thread's modules.
 */
import { parseEpw } from "../../climate/epw";
import type { SkyMatrix, SkyWeather } from "../../analysis/sky";
import type { Block } from "./model";
import { massingRadiation, periodSky, type MassPeriod, type SolarResult } from "./solar";

export interface MassJob {
  id: number;
  /** Changes with the site, release or future climate. */
  climateKey: string;
  /** The climate file, sent only when the worker does not hold `climateKey` yet. */
  text?: string;
  period: MassPeriod;
  north: number;
  blocks: Block[];
  cell: number;
}

export type MassReply = { id: number; result: SolarResult } | { id: number; needText: true } | { id: number; error: string };

export class MassCore {
  private key: string | null = null;
  private weather: SkyWeather | null = null;
  private skies = new Map<MassPeriod, SkyMatrix>();

  run(job: MassJob): MassReply {
    if (job.text != null && job.climateKey !== this.key) {
      const d = parseEpw(job.text);
      this.key = job.climateKey;
      this.weather = { location: d.location, dni: d.dni, dhi: d.dhi, ghi: d.ghi };
      this.skies.clear();
    }
    if (job.climateKey !== this.key || !this.weather) return { id: job.id, needText: true };
    let sky = this.skies.get(job.period);
    if (!sky) this.skies.set(job.period, (sky = periodSky(this.weather, job.period)));
    return { id: job.id, result: massingRadiation(job.blocks, sky, job.north, job.period, job.cell) };
  }
}

/** Arrays of a result that move to the UI thread without a copy. */
export function resultTransfer(r: SolarResult): Transferable[] {
  return r.faces.flatMap((f) => [f.centres.buffer, f.values.buffer]) as Transferable[];
}
