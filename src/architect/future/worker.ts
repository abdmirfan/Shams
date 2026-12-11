/** Web Worker of the future-climate panel (run.ts). Created by client.ts. */
import { runFutureJob, type FutureJob } from "./run";

const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((ev: MessageEvent<{ id: number; job: FutureJob }>) => void) | null;
};
scope.onmessage = (ev) => {
  const { id, job } = ev.data;
  runFutureJob(job).then(
    (result) => scope.postMessage({ id, result }),
    (e) => scope.postMessage({ id, error: e instanceof Error ? e.message : String(e) }),
  );
};
