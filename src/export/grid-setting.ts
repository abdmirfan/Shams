/**
 * Which export setting the "Show grid" toggle reads and writes. A transparent PNG of the view has
 * its own, off by default: an image for a presentation board wants no floor grid (Irfan,
 * 2026-12-18). JPEG, opaque PNG and the PDF sheet keep the plain setting (on by default).
 */
export function gridKey(s: { format: string; transparent: boolean }): "grid" | "gridTransparent" {
  return s.format === "png" && s.transparent ? "gridTransparent" : "grid";
}
