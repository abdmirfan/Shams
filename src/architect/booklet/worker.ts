/** Web Worker of the site booklet: parses the climate file and computes every number (compute.ts). Created by client.ts. */
import { computeBooklet } from "./compute";
import { transferList } from "./transfer";

const scope = self as unknown as {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<{ id: number; text: string }>) => void) | null;
};
scope.onmessage = (ev) => {
  const { id, text } = ev.data;
  try {
    const result = computeBooklet(text);
    // The hourly arrays move to the UI thread (no copy): the psychrometric chart draws from them.
    scope.postMessage({ id, result }, transferList(result.epw));
  } catch (e) {
    scope.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
