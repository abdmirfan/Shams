/**
 * Glass: a material class next to the analysis/context role (a glass surface
 * can belong to the analysis building or to a neighbour).
 *
 * Found automatically (any rule is enough):
 *  - IFC: IfcWindow (its transparent parts; the whole window when none of its
 *    parts is transparent) and IfcPlate that is part of an IfcCurtainWall;
 *  - a material or layer name matching GLASS_NAME (English, French/Italian
 *    "vitr", Arabic زجاج / شباك / نافذة), case-insensitive, except a
 *    "window" name that names an opaque part (frame, sill, mullion...)
 *    without saying glass; IFC layer names
 *    (storey / class) are not used, the class rules decide there;
 *  - a source opacity below 0.9 (OBJ .mtl d/Tr, glTF alpha, IFC colour,
 *    Rhino material transparency), unless the material or object name says
 *    it is water or a room/space volume (NOT_GLASS: a pool drawn as see-through
 *    water, IFC spaces exported as pale see-through boxes; review IMP-10).
 * The user can mark or unmark any object (report.objectGlass). Shadows and
 * sun hours treat glass as opaque unless "Glass lets sunlight through" is on
 * (report.glassTransmits), as Ladybug does by default.
 */
import type { SourceMaterial } from "./types";

/** Words that make a material or layer name count as glass (matched anywhere in the name, any case). */
export const GLASS_WORDS = ["glass", "glazing", "glazed", "window", "vitr", "زجاج", "شباك", "نافذة"];
export const GLASS_NAME = new RegExp(GLASS_WORDS.join("|"), "i");
/** Names that say glass itself (always glass). */
const GLASS_STRONG = /glass|glazing|glazed|vitr|زجاج/i;
/** Opaque parts of a window ("Window frames", "A-Window-Sill"): a "window" name alone does not make these glass. */
const OPAQUE_PART = /frame|sill|mullion|transom|lintel|jamb|reveal|handle|إطار|عتبة/i;
const glassName = (n: string) => GLASS_NAME.test(n) && (GLASS_STRONG.test(n) || !OPAQUE_PART.test(n));
/**
 * Names that make a see-through material not glass (matched in the material and
 * object name, any case): water and room/space/zone volumes. Only the opacity
 * rule yields to them; a glass name still makes glass.
 */
export const NOT_GLASS_WORDS = ["water", "pool", "pond", "fountain", "space", "room", "zone", "ماء", "مياه", "مسبح", "بركة", "نافورة", "فضاء", "غرفة"];
const NOT_GLASS = new RegExp(NOT_GLASS_WORDS.join("|"), "i");
/** Below this source opacity a material counts as glass. */
export const GLASS_OPACITY = 0.9;
/**
 * Default visible transmittance for glass sent to Radiance: Honeybee's
 * generic_exterior_window_vis_0.64 (visible transmittance 0.64, Radiance transmissivity 0.698);
 * the same value as the material library's "generic-window" VT.
 */
export const DEFAULT_GLASS_TRANSMITTANCE = 0.64;

export function isGlassMaterial(m: SourceMaterial, layer?: string, objectName?: string): boolean {
  if (m.glass !== undefined) return m.glass;
  if (m.opacity < GLASS_OPACITY && !NOT_GLASS.test(m.name ?? "") && !NOT_GLASS.test(objectName ?? "")) return true;
  if (m.name && glassName(m.name)) return true;
  return !!layer && glassName(layer);
}
