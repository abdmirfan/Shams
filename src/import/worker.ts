/**
 * Import Web Worker: reads the file, parses it, merges layers and builds
 * edges off the main thread, then transfers the typed arrays back.
 * Created by importer.ts as a Vite module worker.
 */
import { browserEnv } from "./env-browser";
import { parseModel } from "./parse";
import { layerTransferables, prepareLayers } from "./split";
import type { ModelSource, ParsedModel, ParseOptions, ProgressPhase } from "./types";
import { ImportError } from "./types";

export type ToImportWorker = { id: number; file: File; companions: File[]; options?: ParseOptions };
export type FromImportWorker =
  | { id: number; type: "progress"; phase: ProgressPhase; fraction?: number }
  | { id: number; type: "done"; parsed: ParsedModel; source: ModelSource }
  | { id: number; type: "error"; code?: string; params?: Record<string, string | number>; message: string };

// The project's tsconfig uses the DOM library, not the WebWorker one.
const scope = self as unknown as {
  postMessage(msg: FromImportWorker, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<ToImportWorker>) => void) | null;
};

scope.onmessage = async (ev) => {
  const { id, file, companions, options } = ev.data;
  let last = 0;
  const progress = (phase: ProgressPhase, fraction?: number) => {
    const now = Date.now();
    if (fraction !== undefined && fraction > 0 && fraction < 1 && now - last < 100) return;
    last = now;
    scope.postMessage({ id, type: "progress", phase, fraction });
  };
  try {
    progress("read");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Copied before parsing (a parser may reuse the buffer): exactly the bytes that are hashed.
    const source: ModelSource = { model: new Blob([bytes as Uint8Array<ArrayBuffer>]), companions: [] };
    const comp: Record<string, string> = {};
    const compBytes: Record<string, Uint8Array> = {};
    for (const c of companions) {
      compBytes[c.name] = new Uint8Array(await c.arrayBuffer());
      source.companions.push({ name: c.name, data: new Blob([compBytes[c.name] as Uint8Array<ArrayBuffer>]) });
      comp[c.name] = new TextDecoder().decode(compBytes[c.name]);
    }
    const parsed = await parseModel({ name: file.name, bytes, companions: comp, companionBytes: compBytes }, browserEnv, progress, options ?? {});
    // Split one-object layers into pieces and build the picking BVHs here, off the UI thread.
    const prep = prepareLayers(parsed, progress);
    console.info(`[Noor] import worker: ${prep.split} layer(s) split into pieces, ${prep.flipped} triangle(s) turned outwards, BVH + split ${prep.ms} ms`);
    const transfer: Transferable[] = [];
    for (const l of parsed.layers) transfer.push(...layerTransferables(l));
    scope.postMessage({ id, type: "done", parsed, source }, [...new Set(transfer)]);
  } catch (e) {
    if (e instanceof ImportError) scope.postMessage({ id, type: "error", code: e.code, params: e.params, message: e.message });
    else scope.postMessage({ id, type: "error", message: e instanceof Error ? e.message : String(e) });
  }
};
