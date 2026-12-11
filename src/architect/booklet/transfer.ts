import type { EpwData } from "../../climate/epw";

/** The buffers of a parsed file's hourly arrays, to move them between threads without copying. */
export function transferList(d: EpwData): Transferable[] {
  const out: ArrayBuffer[] = [];
  for (const v of Object.values(d)) if (ArrayBuffer.isView(v) && !out.includes(v.buffer as ArrayBuffer)) out.push(v.buffer as ArrayBuffer);
  return out;
}
