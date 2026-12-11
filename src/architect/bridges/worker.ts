/** Web Worker of the thermal-bridge tool: runs runBridge (compute.ts). Created by client.ts. */
import { runBridge, type BridgeJob } from "./compute";

const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((ev: MessageEvent<{ id: number; job: BridgeJob }>) => void) | null;
  onmessageerror: ((ev: MessageEvent) => void) | null;
};
// A job that cannot be deserialised has no readable id: answer with id null, which fails the pending run.
scope.onmessageerror = () => scope.postMessage({ id: null, error: "job message could not be deserialised", name: "BridgeWorkerError" });
scope.onmessage = (ev) => {
  const { id, job } = ev.data;
  try {
    scope.postMessage({ id, result: runBridge(job) });
  } catch (e) {
    // The error's name travels too: RangeError means bad input (a dimension), not a crash.
    scope.postMessage({ id, error: e instanceof Error ? e.message : String(e), name: e instanceof Error ? e.name : "Error" });
  }
};
