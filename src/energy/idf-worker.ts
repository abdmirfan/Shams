/** Worker entry for writing EnergyPlus input (idf.ts), started by idf-offthread.ts. */
import { runIdfJob, type IdfJob } from "./idf-offthread";

self.onmessage = (ev: MessageEvent<IdfJob>) => {
  runIdfJob(ev.data).then(
    (result) => (self as unknown as Worker).postMessage({ result }),
    (e) => (self as unknown as Worker).postMessage({ error: e instanceof Error ? e.message : String(e) }),
  );
};
