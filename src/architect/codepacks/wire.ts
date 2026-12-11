/**
 * Limits of the existing checks as the active code packs give them (bind.ts). Each falls back to
 * the module's own default, so with today's data the numbers are unchanged (DESIGN.md §5).
 */
import { LEED_DEFAULT_LIMITS, type LeedLimits } from "../compliance/leed";
import { TM52_DEFAULT_LIMITS, TM59B_DEFAULT_LIMITS, type Tm52Limits, type Tm59bLimits } from "../overheating/criteria";
import { codeRefs, packLimit } from "./bind";
import { onActivePacks } from "./active";

export const LEED_KEYS = ["leed.sda.avg1", "leed.sda.avg2", "leed.sda.avg3", "leed.sda.exemplary", "leed.sda.space", "leed.ase.max"];
export const OVERHEATING_KEYS = ["tm52.c1.share", "tm52.c2.max", "tm52.c3.max", "tm59.b.limitC", "tm59.b.maxHours"];
export const CONDENSATION_KEYS = ["iso13788.phiSiCr"];
/** Rows in packs that the EN 17037 card shows as references (no number is bound: the table is used whole). */
export const EN17037_KEYS = ["en17037.a1"];

export function leedLimits(): LeedLimits {
  const d = LEED_DEFAULT_LIMITS;
  return {
    avg1: packLimit("leed.sda.avg1", d.avg1).value,
    avg2: packLimit("leed.sda.avg2", d.avg2).value,
    avg3: packLimit("leed.sda.avg3", d.avg3).value,
    exemplary: packLimit("leed.sda.exemplary", d.exemplary).value,
    space: packLimit("leed.sda.space", d.space).value,
    ase: packLimit("leed.ase.max", d.ase).value,
  };
}

export function tm52Limits(): Tm52Limits {
  const d = TM52_DEFAULT_LIMITS;
  return { c1Share: packLimit("tm52.c1.share", d.c1Share).value, c2Max: packLimit("tm52.c2.max", d.c2Max).value, c3Max: packLimit("tm52.c3.max", d.c3Max).value };
}

export function tm59bLimits(): Tm59bLimits {
  const d = TM59B_DEFAULT_LIMITS;
  return { limitC: packLimit("tm59.b.limitC", d.limitC).value, maxHours: packLimit("tm59.b.maxHours", d.maxHours).value };
}

export const phiSiCr = (): number => packLimit("iso13788.phiSiCr", 0.8).value;

/**
 * Wakes a panel when the active packs change what its keys resolve to (value or reference lines),
 * and only then: a change that leaves its references identical does nothing. A hidden panel is
 * only marked stale; `shown(true)` returns true once when it must recompute on showing.
 */
export function packWatcher(keys: string[], run: () => void): { off(): void; shown(on: boolean): boolean } {
  let last = JSON.stringify(codeRefs(keys));
  let visible = false, stale = false;
  const off = onActivePacks(() => {
    const sig = JSON.stringify(codeRefs(keys));
    if (sig === last) return;
    last = sig;
    if (visible) run(); else stale = true;
  });
  return {
    off,
    shown(on) {
      visible = on;
      const was = on && stale;
      if (on) stale = false;
      return was;
    },
  };
}
