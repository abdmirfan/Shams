/** Entry of a real worker thread running the analysis worker (bundled by mainthread.test.ts). */
import { parentPort } from "node:worker_threads";
import { createWorkerHandler } from "../../src/analysis/worker-core";

const handle = createWorkerHandler((msg, transfer) => parentPort!.postMessage(msg, transfer as never));
parentPort!.on("message", (m) => handle(m));
