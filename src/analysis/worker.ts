/**
 * Sun-hours Web Worker entry point. Created by pool.ts as a Vite module worker:
 *   new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
 * All the logic is in worker-core.ts.
 */
import type { FromWorker, ToWorker } from "./protocol";
import { createWorkerHandler } from "./worker-core";

// The project's tsconfig uses the DOM library, not the WebWorker one, so
// describe the worker global we use here by hand.
const scope = self as unknown as {
  postMessage(msg: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<ToWorker>) => void) | null;
};

const handle = createWorkerHandler((msg, transfer) => scope.postMessage(msg, transfer ?? []));
scope.onmessage = (ev) => handle(ev.data);
