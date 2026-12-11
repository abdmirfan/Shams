/** Web Worker of the shading designer (compute.ts). Created by client.ts. */
import { runJob, type Job, type JobError } from "./compute";

const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((ev: MessageEvent<{ id: number; job: Job }>) => void) | null;
};
scope.onmessage = (ev) => {
  const { id, job } = ev.data;
  try {
    scope.postMessage({ id, result: runJob(job) });
  } catch (e) {
    const error: JobError = { message: e instanceof Error ? e.message : String(e), range: e instanceof RangeError };
    scope.postMessage({ id, error });
  }
};
