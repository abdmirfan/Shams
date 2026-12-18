/**
 * Rendered mode: file colours as drawn. Very dark colours (door and window frames, railings) read as black holes in
 * the render, so they keep their hue but are lifted to a mid-dark tone (sRGB lightness). Metals are drawn mostly matte: the viewport's
 * environment light is weak, so a fully metallic surface reflects almost nothing and shows black.
 */
import * as THREE from "three";

export const RENDERED_MIN_LIGHTNESS = 0.32, RENDERED_MAX_METALNESS = 0.35;

/** The colour (changed in place) and metalness to draw a file material with. */
export function renderedLook(color: THREE.Color, metalness: number | undefined): { color: THREE.Color; metalness: number } {
  const hsl = color.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  if (hsl.l < RENDERED_MIN_LIGHTNESS) color.setHSL(hsl.h, hsl.s, RENDERED_MIN_LIGHTNESS, THREE.SRGBColorSpace);
  return { color, metalness: Math.min(metalness ?? 0, RENDERED_MAX_METALNESS) };
}
