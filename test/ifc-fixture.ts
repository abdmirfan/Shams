/**
 * The tiny IFC test model with text changed in it. Git may check the file out with CRLF
 * line endings (Windows), so it is read with LF; and a replacement whose anchor is missing
 * throws instead of silently leaving the model unchanged (Windows triage, 2026-12-11).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function tinyIfc(...edits: [from: string, to: string][]): string {
  let text = readFileSync(join(__dirname, "models", "tiny_mm.ifc"), "utf8").replace(/\r\n/g, "\n");
  for (const [from, to] of edits) {
    if (!text.includes(from)) throw new Error(`tiny_mm.ifc has no "${from}" to replace`);
    text = text.replace(from, to);
  }
  return text;
}

/** tiny_mm.ifc with `extra` lines added at the end of its DATA section. */
export const tinyIfcWith = (extra: string) => tinyIfc(["ENDSEC;\nEND-ISO", `${extra}\nENDSEC;\nEND-ISO`]);
