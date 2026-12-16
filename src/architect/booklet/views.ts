/** The booklet's study pictures: which maps, which views, their shape (no 3D code: pages import it). */
export const MAP_KEYS = ["sunJun", "sunDec", "radSummer", "radWinter", "svf"] as const;
export type MapKey = (typeof MAP_KEYS)[number];
export const VIEWS = ["sw", "ne"] as const;
export type ViewKey = (typeof VIEWS)[number];
/** Compass bearing the camera looks FROM (degrees clockwise from true north). */
export const VIEW_BEARING: Record<ViewKey, number> = { sw: 225, ne: 45 };
/** Camera elevation above the horizon, degrees. */
export const VIEW_ELEVATION = 30;
/** Width : height of every study picture. */
export const IMAGE_ASPECT = 1.45;

export interface StudyImages {
  maps: Record<MapKey, Record<ViewKey, HTMLCanvasElement>>;
  cover: HTMLCanvasElement;
  /** Where true north points in the pictures, per view, as a screen angle (radians clockwise from up). */
  north: Record<ViewKey, number>;
  /** Neighbouring (context) buildings were drawn see-through in the maps. */
  ghosted: boolean;
}
