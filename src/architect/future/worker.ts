/** Web Worker of the future-climate panel and of the project's future weather file (run.ts). Created by client.ts. */
import { runFutureJob, runProjectJob, type FutureJob, type ProjectFutureJob } from "./run";

const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((ev: MessageEvent<{ id: number; job: FutureJob | ProjectFutureJob }>) => void) | null;
};
scope.onmessage = (ev) => {
  const { id, job } = ev.data;
  const run: Promise<unknown> = "kind" in job && job.kind === "project" ? runProjectJob(job) : runFutureJob(job as FutureJob);
  run.then(
    (result) => scope.postMessage({ id, result }),
    // The error's name travels too: RangeError means the recipe cannot be rebuilt here (not a crash).
    (e) => scope.postMessage({ id, error: e instanceof Error ? e.message : String(e), name: e instanceof Error ? e.name : "Error" }),
  );
};
