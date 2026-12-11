/**
 * The shipped code packs (data/codepacks/<pack>/<packVersion>.json), validated once on first use.
 * Static imports: the files are a few kB each and the panel lists them all. A pack that fails
 * validation is left out and its errors are kept for the panel (and the tests): never half-used.
 */
import noorDefaults from "../../../data/codepacks/noor-defaults/2026.12.json";
import iraq from "../../../data/codepacks/iraq/2026.12.json";
import us from "../../../data/codepacks/us/2026.12.json";
import euUk from "../../../data/codepacks/eu-uk/2026.12.json";
import gulf from "../../../data/codepacks/gulf/2026.12.json";
import china from "../../../data/codepacks/china/2026.12.json";
import international from "../../../data/codepacks/international/2026.12.json";
import { validatePack } from "./format";
import type { CodePack } from "./types";

/** Shipped files, in the order the panel lists them. */
export const SHIPPED: readonly unknown[] = [noorDefaults, iraq, us, euUk, gulf, china, international];
export const DEFAULT_PACK = "noor-defaults";

export interface Registry {
  packs: CodePack[];
  /** Files that failed validation: their errors (the pack is not offered). */
  rejected: { id: string; errors: string[] }[];
}

/** Newest packVersion per id among the valid files. */
export function buildRegistry(files: readonly unknown[]): Registry {
  const best = new Map<string, CodePack>();
  const rejected: Registry["rejected"] = [];
  const order: string[] = [];
  for (const f of files) {
    const r = validatePack(f);
    if (!r.ok) {
      rejected.push({ id: String((f as { id?: unknown })?.id ?? "?"), errors: r.errors });
      continue;
    }
    const p = r.pack;
    const old = best.get(p.id);
    if (!old) order.push(p.id);
    if (!old || cmpVersion(p.packVersion, old.packVersion) > 0) best.set(p.id, p);
  }
  return { packs: order.map((id) => best.get(id)!), rejected };
}

export function cmpVersion(a: string, b: string): number {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

let reg: Registry | null = null;
/** The shipped registry (built once). */
export const registry = (): Registry => (reg ??= buildRegistry(SHIPPED));
export const getPack = (id: string): CodePack | undefined => registry().packs.find((p) => p.id === id);
