/** Worker entry for reading EnergyPlus results, started by result-offthread.ts. */
import { resultBuffers, runResultJob, type ResultJob } from "./result-offthread";

self.onmessage = (ev: MessageEvent<ResultJob>) => {
  try {
    const result = runResultJob(ev.data);
    (self as unknown as Worker).postMessage({ result }, resultBuffers(result));
  } catch (e) {
    (self as unknown as Worker).postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
