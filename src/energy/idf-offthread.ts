/**
 * EnergyPlus input written off the UI thread (standing rule: nothing long on
 * it). The writer (idf.ts) and envelopeSummary loop over every face; on a big
 * model that is well over 100 ms, so they run in a worker.
 *
 * The thermal data (src/materials, which holds the project's own materials
 * and lives on the UI side) is looked up here first, once per construction or
 * glazing id the model can use: a few dozen lookups, however big the model.
 * A lookup that fails is kept as its error and raised only if the writer
 * actually needs that id, exactly as writing in place would.
 *
 * One worker per call; aborting terminates it. Without Web Workers (Node
 * tests) it runs in place after one yield.
 */
import { envelopeSummary, writeIdf, type IdfInput, type IdfOutput, type ThermalData } from "./idf";
import type { EnergyModel } from "./model";
import type { SurfaceSummary } from "./results";
import { sha256Hex } from "../import/hash";

type Entry<T> = { value: T } | { error: string };
export interface ThermalTable {
  opaque: Record<string, Entry<ReturnType<ThermalData["opaque"]>>>;
  glazing: Record<string, Entry<ReturnType<ThermalData["glazing"]>>>;
}

export interface IdfJobResult extends IdfOutput {
  envelope: SurfaceSummary[];
  /** SHA-256 of the exact engine input (the IDF and every file it reads), for the result stamp. */
  inputSha: string;
}

/** Every construction and glazing id the model can use, looked up once. */
export function thermalTable(model: EnergyModel, thermal: ThermalData): ThermalTable {
  const opaque = new Set<string>(), glazing = new Set<string>();
  const sets = new Map(model.constructionSets.map((s) => [s.id, s]));
  for (const r of model.rooms) {
    const s = sets.get(r.constructionSetId);
    if (s) {
      for (const id of [s.exteriorWall, s.interiorWall, s.roof, s.interiorFloor, s.groundFloor, s.exposedFloor, s.door]) opaque.add(id);
      glazing.add(s.window).add(s.skylight);
    }
    for (const f of r.faces) {
      if (f.constructionId) opaque.add(f.constructionId);
      for (const a of f.apertures) glazing.add(a.glazingId);
      for (const d of f.doors) (d.glass ? glazing : opaque).add(d.constructionId);
    }
  }
  const entry = <T>(f: () => T): Entry<T> => { try { return { value: f() }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; } };
  return {
    opaque: Object.fromEntries([...opaque].map((id) => [id, entry(() => thermal.opaque(id))])),
    glazing: Object.fromEntries([...glazing].map((id) => [id, entry(() => thermal.glazing(id))])),
  };
}

/** ThermalData backed by a table (used in the worker). */
export function tableThermal(t: ThermalTable): ThermalData {
  const get = <T>(m: Record<string, Entry<T>>, id: string, what: string): T => {
    const e = Object.prototype.hasOwnProperty.call(m, id) ? m[id] : undefined;
    if (!e) throw new Error(`${what} ${id} was not looked up before writing (internal error).`);
    if ("error" in e) throw new Error(e.error);
    return e.value;
  };
  return { opaque: (id) => get(t.opaque, id, "Construction"), glazing: (id) => get(t.glazing, id, "Glazing") };
}

export type IdfJob = Omit<IdfInput, "thermal"> & { table: ThermalTable };

export async function runIdfJob(job: IdfJob): Promise<IdfJobResult> {
  const thermal = tableThermal(job.table);
  const out = writeIdf({ ...job, thermal });
  const enc = new TextEncoder();
  const inputSha = (await sha256Hex(enc.encode([out.idf, ...out.files.map((f) => `\0${f.name}\0${f.text}`)].join("")))) ?? "unknown";
  return { ...out, envelope: envelopeSummary(job.model, thermal), inputSha };
}

const abortError = () => new DOMException("Cancelled.", "AbortError");

export function writeIdfOffThread(input: IdfInput, signal?: AbortSignal): Promise<IdfJobResult> {
  if (signal?.aborted) return Promise.reject(abortError());
  const { thermal, ...rest } = input;
  const job: IdfJob = { ...rest, table: thermalTable(input.model, thermal) };
  if (typeof Worker === "undefined") {
    return new Promise((resolve, reject) => setTimeout(() => {
      if (signal?.aborted) return reject(abortError());
      runIdfJob(job).then(resolve, reject);
    }, 0));
  }
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./idf-worker.ts", import.meta.url), { type: "module", name: "noor-idf" });
    const done = () => { w.terminate(); signal?.removeEventListener("abort", onAbort); };
    const onAbort = () => { done(); reject(abortError()); };
    signal?.addEventListener("abort", onAbort, { once: true });
    w.onmessage = (ev: MessageEvent<{ result?: IdfJobResult; error?: string }>) => {
      done();
      if (ev.data.result) resolve(ev.data.result); else reject(new Error(ev.data.error ?? "Writing the EnergyPlus input failed."));
    };
    w.onerror = (ev) => { done(); reject(new Error(ev.message || "Writing the EnergyPlus input failed.")); };
    w.postMessage(job);
  });
}
