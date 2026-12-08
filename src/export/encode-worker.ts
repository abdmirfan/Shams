/** Export compression worker (encode-core.ts). Created by encoder.ts. */
import { encode, type FromEncoder, type ToEncoder } from "./encode-core";
import type { PngStream } from "./png";

const scope = self as unknown as {
  postMessage(msg: FromEncoder, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<ToEncoder>) => void) | null;
};
const pngs = new Map<number, PngStream>();
scope.onmessage = (ev) => {
  const [reply, transfer] = encode(ev.data, pngs);
  scope.postMessage(reply, transfer);
};
