/**
 * "Code references" lines for the other panels (compliance, overheating, condensation): for each
 * bound value, the number used and where it comes from, plus every active pack's row for it.
 * refLines is pure (tests); refsBlock draws it.
 */
import { h } from "../../ui/dom";
import { lang } from "../../i18n";
import { activePacks, activeSettings } from "./active";
import { CHECK_DEFAULTS, codeRefs } from "./bind";
import { DEFAULT_PACK } from "./registry";
import { AR, EN, fill, iso, type KStrings } from "./strings";

export const kstr = (): KStrings => (lang() === "ar" ? AR : EN);

export function refLines(keys: string[], T: KStrings = kstr()): string[] {
  const s = activeSettings();
  const packs = activePacks(s);
  const names = new Map(packs.map((p) => [p.id, lang() === "ar" ? p.name.ar : p.name.en]));
  const out: string[] = [];
  if (s.pack === DEFAULT_PACK && !s.extras.length) out.push(T.noPackChosen);
  for (const r of codeRefs(keys, s, packs)) {
    const used = r.rows.find((x) => x.status === "verified" && x.limit === r.value);
    out.push(r.used === "pack" && used
      ? fill(T.refsPack, { key: iso(r.key), value: iso(String(r.value)), code: iso(used.code), edition: iso(used.edition), clause: iso(used.clause), status: T.statuses[used.status] })
      : fill(T.refsDefault, { key: iso(r.key), value: iso(String(r.value)), basis: iso(CHECK_DEFAULTS[r.key]?.basis ?? "") }));
    for (const x of r.rows) out.push(`  · ${fill(T.refsRow, { pack: names.get(x.pack) ?? x.pack, code: iso(x.code), edition: iso(x.edition), clause: iso(x.clause), status: T.statuses[x.status] })}`);
    if (!r.rows.length && packs.some((p) => p.id !== DEFAULT_PACK)) out.push(`  · ${T.refsNoRow}`);
  }
  return out;
}

/** A collapsed block listing refLines(keys). */
export function refsBlock(keys: string[]): HTMLElement {
  const T = kstr();
  return h("details", { class: "code-refs small", "data-role": "code-refs" },
    h("summary", {}, T.refsTitle),
    h("ul", { class: "small", style: "padding-inline-start:18px" }, ...refLines(keys, T).map((l) => h("li", {}, l))));
}
