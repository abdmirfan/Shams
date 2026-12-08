/**
 * Glass: a material class next to the analysis/context role (a glass surface
 * can belong to the analysis building or to a neighbour).
 *
 * Found automatically (any rule is enough):
 *  - IFC: IfcWindow (its transparent parts; the whole window when none of its
 *    parts is transparent) and IfcPlate that is part of an IfcCurtainWall;
 *  - a material or layer name matching GLASS_NAME (English, French/Italian
 *    "vitr", Arabic زجاج / شباك / نافذة), case-insensitive; IFC layer names
 *    (storey / class) are not used, the class rules decide there;
 *  - a source opacity below 0.9 (OBJ .mtl d/Tr, glTF alpha, IFC colour,
 *    Rhino material transparency).
 * The user can mark or unmark any object (report.objectGlass). Shadows and
 * sun hours treat glass as opaque unless "Glass lets sunlight through" is on
 * (report.glassTransmits), as Ladybug does by default.
 */
import type { SourceMaterial } from "./types";

export const GLASS_NAME = /glass|glazing|glazed|window|vitr|زجاج|شباك|نافذة/i;
/** Below this source opacity a material counts as glass. */
export const GLASS_OPACITY = 0.9;
/**
 * Default visible transmittance for glass sent to Radiance: Honeybee's
 * "Generic Exterior Window" (visible transmittance 0.6).
 */
export const DEFAULT_GLASS_TRANSMITTANCE = 0.6;

export function isGlassMaterial(m: SourceMaterial, layer?: string): boolean {
  if (m.glass !== undefined) return m.glass;
  if (m.opacity < GLASS_OPACITY) return true;
  if (m.name && GLASS_NAME.test(m.name)) return true;
  return !!layer && GLASS_NAME.test(layer);
}
