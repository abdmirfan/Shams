/** The booklet's study pictures: which maps, which views, their shape (no 3D code: pages import it). */
/** "pv": the solar-energy map (absent when the study has none). */
export const MAP_KEYS = ["sunJun", "sunMar", "sunDec", "radSummer", "radWinter", "svf", "pv"] as const;
export type MapKey = (typeof MAP_KEYS)[number];
export const VIEWS = ["sw", "ne"] as const;
export type ViewKey = (typeof VIEWS)[number];
/** Compass bearing the camera looks FROM (degrees clockwise from true north), when the front is not known. */
export const VIEW_BEARING: Record<ViewKey, number> = { sw: 225, ne: 45 };

/**
 * Camera bearings for a building whose front faces `front` (compass degrees): both pictures look
 * at the front, from 45° to its left and to its right (the slots keep their old keys: "sw" is the
 * first picture, "ne" the second).
 */
export function viewBearings(front: number): Record<ViewKey, number> {
  const n = (b: number) => ((b % 360) + 360) % 360;
  return { sw: n(front - 45), ne: n(front + 45) };
}

/** Eight-point compass name index (0 = N, 1 = NE, …) of a bearing. */
export const compass8 = (b: number) => Math.round((((b % 360) + 360) % 360) / 45) % 8;
/** Camera elevation above the horizon, degrees. */
export const VIEW_ELEVATION = 30;
/** Width : height of every study picture. */
export const IMAGE_ASPECT = 1.45;

export interface StudyImages {
  /** Every map of the study (a map the study does not have, such as "pv" without roofs, is missing). */
  maps: Partial<Record<MapKey, Record<ViewKey, HTMLCanvasElement>>>;
  cover: HTMLCanvasElement;
  /** Compass bearing each picture is seen from (degrees clockwise from true north). */
  bearing: Record<ViewKey, number>;
  /** Where true north points in the pictures, per view, as a screen angle (radians clockwise from up). */
  north: Record<ViewKey, number>;
  /** The building alone seen from above, true north up, framed to the circle inscribed in the square (wind roses); null without analysis surfaces. */
  plan: HTMLCanvasElement | null;
  /** Neighbouring (context) buildings were drawn see-through in the maps. */
  ghosted: boolean;
}
