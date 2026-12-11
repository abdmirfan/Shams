/** Web Worker of the massing editor's live radiation (compute.ts). Created by client.ts. */
import { MassCore, resultTransfer, type MassJob } from "./compute";

const scope = self as unknown as {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<MassJob>) => void) | null;
};
const core = new MassCore();
scope.onmessage = (ev) => {
  try {
    const r = core.run(ev.data);
    scope.postMessage(r, "result" in r ? resultTransfer(r.result) : []);
  } catch (e) {
    scope.postMessage({ id: ev.data.id, error: e instanceof Error ? e.message : String(e) });
  }
};
