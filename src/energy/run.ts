/**
 * One EnergyPlus simulation, end to end: the model becomes an IDF
 * (idf.ts), EnergyPlus runs it through the shared engine runner (ASCII job
 * folder, CPU budget, cancel, cache), the runner turns the hourly output
 * into noor-series.bin, and read-results.ts builds the result with its stamp.
 *
 * The job is kept until its results are read back in raw binary parts, so a
 * large model's hourly series (hundreds of MB) never goes through base64;
 * the folder is removed in every case afterwards.
 */
import { engineCleanup, newEngineJobId, readEngineFile, runEngine, type RunEngineOptions } from "../engines/runner";
import { APP_VERSION } from "../project/format";
import type { IdfInput } from "./idf";
import { writeIdfOffThread } from "./idf-offthread";
import { buildResultOffThread } from "./result-offthread";
import type { EnergyResult, SurfaceSummary } from "./results";

export interface EnergyRunInput extends IdfInput {
  /** The climate file, as text (EPW). */
  epwText: string;
  /** Its release for the stamp: "2026.2b" (built-in) or "user:<sha256>". */
  climateRelease: string;
  /** Optional: envelopeSummary(model, thermal) is made with the input, off the UI thread. */
  envelope?: SurfaceSummary[];
}

export interface EnergyRun {
  result: EnergyResult;
  /** Writer notes (fallbacks used), for the run log. */
  notes: string[];
  cached: boolean;
  seconds: number;
}

/** Memory to reserve for one EnergyPlus run, MB (EnergyPlus is single-threaded per run). */
export function energyPlusMemMb(rooms: number): number {
  return Math.min(8192, 512 + 8 * rooms);
}

export async function runEnergyPlus(input: EnergyRunInput, opts: RunEngineOptions = {}): Promise<EnergyRun> {
  // Input and envelope written in a worker (a big model takes far more than 100 ms).
  const out = await writeIdfOffThread(input, opts.signal);
  const inputSha = out.inputSha;
  const jobId = newEngineJobId("ep");
  try {
    const res = await runEngine({
      engine: "energyplus",
      jobId,
      program: "energyplus",
      args: ["-w", "weather.epw", "in.idf"],
      files: [{ name: "in.idf", text: out.idf }, { name: "weather.epw", text: input.epwText }, ...out.files],
      read: ["eplusout.err"],
      post: "eso",
      keep: true,
      cache: true,
      demand: { threads: 1, memMb: energyPlusMemMb(input.model.rooms.length) },
    }, opts);
    const bytes = await readEngineFile(jobId, "noor-series.bin", { signal: opts.signal });
    const err = res.files.find((f) => f.name === "eplusout.err")?.text ?? "";
    // Hourly series of every room and window: read in a worker (tens of millions of values on big models).
    const result = await buildResultOffThread({
      model: input.model,
      options: input.options,
      bytes,
      envelope: input.envelope ?? out.envelope,
      err,
      stamp: {
        modelSha: input.model.source.modelSha,
        climateRelease: input.climateRelease,
        materialsLibrary: input.model.source.materialsLibrary,
        engine: "energyplus",
        engineVersion: res.stamp.version,
        engineSha256: res.stamp.sha256,
        noorVersion: APP_VERSION,
        inputSha,
      },
    }, opts.signal);
    return { result, notes: out.notes, cached: res.cached, seconds: res.seconds };
  } finally {
    await engineCleanup(jobId).catch(() => undefined);
  }
}
