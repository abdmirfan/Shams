// Pure helpers shared by the server and its tests (no Worker APIs here).

/** Code symbols: no 0/O/1/I, so codes read out over the phone are unambiguous. */
export const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** "noor-abcd efgh-jkmn" / "ABCDEFGHJKMN" -> "NOOR-ABCD-EFGH-JKMN"; "" when not a valid code. */
export function normaliseCode(input: string): string {
  let s = input.toUpperCase().replace(/[\s\-_.]/g, "");
  if (s.startsWith("NOOR") && s.length === 16) s = s.slice(4);
  if (s.length !== 12) return "";
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return "";
  return `NOOR-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

/** Trimmed, lower-case email; "" when it doesn't look like one. */
export function normaliseEmail(input: string): string {
  const e = input.trim().toLowerCase();
  return e.length <= 254 && /^[^\s@"<>]+@[^\s@"<>]+\.[^\s@"<>]{2,}$/.test(e) ? e : "";
}

export interface Tier { min: number; pct: number }

/** Order price: biggest tier discount whose `min` <= qty (or the override), total rounded to 250 IQD. */
export function priceFor(qty: number, unit: number, tiers: Tier[], pctOverride: number | null = null) {
  let pct = 0;
  if (pctOverride !== null) pct = pctOverride;
  else for (const t of tiers) if (qty >= t.min && t.pct > pct) pct = t.pct;
  const full = qty * unit;
  const total = Math.round((full * (1 - pct / 100)) / 250) * 250;
  return { qty, unit, pct, full, total, saved: full - total };
}
