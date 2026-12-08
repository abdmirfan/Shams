/** .noor zip/unzip worker (zip-core.ts), created by zip.ts. */
import { unzipParts, zipEntries, type ZipEntry } from "./zip-core";

type In = { id: number; op: "zip"; entries: ZipEntry[] } | { id: number; op: "unzip"; bytes: Uint8Array };
const scope = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((ev: MessageEvent<In>) => void) | null };
scope.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.op === "zip") {
      const data = await zipEntries(m.entries);
      scope.postMessage({ id: m.id, ok: true, value: data }, [data.buffer]);
    } else {
      const parts = unzipParts(m.bytes);
      scope.postMessage({ id: m.id, ok: true, value: parts }, Object.values(parts.small).map((u) => u.buffer));
    }
  } catch (e) {
    scope.postMessage({ id: m.id, ok: false, message: e instanceof Error ? e.message : String(e) });
  }
};
