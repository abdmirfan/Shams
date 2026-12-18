/**
 * Colour stops of the Ladybug Tools colour sets, so result maps and charts
 * look like Ladybug's.
 *
 * Source: Ladybug Tools ColorSet values (ladybug-core 0.45.5), re-entered as
 * data. Only the RGB stop values are taken (a list of numbers is data); the
 * code in this file is our own. Alpha of the one translucent stop in
 * "openstudio_palette" is dropped. The listed sets are the ones that package
 * ships; there is no "eco" set in that release.
 *
 * Ladybug spreads the stops evenly over the legend range and interpolates
 * linearly between neighbouring stops in 0-255 sRGB; paletteLut() does the
 * same.
 */

export type RGB255 = [number, number, number];

export const LADYBUG_VERSION = "ladybug-core 0.45.5";

export const LADYBUG_COLORSETS = {
  original: [[75, 107, 169], [115, 147, 202], [170, 200, 247], [193, 213, 208], [245, 239, 103], [252, 230, 74], [239, 156, 21], [234, 123, 0], [234, 74, 0], [234, 38, 0]],  // 10
  nuanced: [[49, 54, 149], [69, 117, 180], [116, 173, 209], [171, 217, 233], [224, 243, 248], [255, 255, 191], [254, 224, 144], [253, 174, 97], [244, 109, 67], [215, 48, 39], [165, 0, 38]],  // 11
  multi_colored: [[4, 25, 145], [7, 48, 224], [7, 88, 255], [1, 232, 255], [97, 246, 156], [166, 249, 86], [254, 244, 1], [255, 121, 0], [239, 39, 0], [138, 17, 0]],  // 10
  ecotect: [[0, 0, 255], [53, 0, 202], [107, 0, 148], [160, 0, 95], [214, 0, 41], [255, 12, 0], [255, 66, 0], [255, 119, 0], [255, 173, 0], [255, 226, 0], [255, 255, 0]],  // 11
  view_study: [[255, 20, 147], [240, 47, 145], [203, 117, 139], [160, 196, 133], [132, 248, 129], [124, 253, 132], [96, 239, 160], [53, 217, 203], [15, 198, 240], [0, 191, 255]],  // 10
  shadow_study: [[55, 55, 55], [235, 235, 235]],  // 2
  glare_study: [[156, 217, 255], [255, 243, 77], [255, 115, 0], [255, 0, 0], [0, 0, 0]],  // 5
  annual_comfort: [[0, 0, 0], [110, 0, 153], [255, 0, 0], [255, 255, 102], [255, 255, 255]],  // 5
  thermal_comfort: [[0, 136, 255], [200, 225, 255], [255, 255, 255], [255, 230, 230], [255, 0, 0]],  // 5
  peak_load_balance: [[255, 251, 0], [255, 0, 0], [148, 24, 24], [135, 178, 224], [255, 175, 46], [255, 242, 140], [204, 204, 204]],  // 7
  heat_sensation: [[255, 255, 255], [255, 230, 230], [255, 0, 0]],  // 3
  cold_sensation: [[255, 255, 255], [200, 225, 255], [0, 136, 255]],  // 3
  benefit_harm: [[0, 191, 48], [255, 238, 184], [255, 0, 0]],  // 3
  harm: [[255, 238, 184], [255, 0, 0]],  // 2
  benefit: [[255, 238, 184], [0, 191, 48]],  // 2
  shade_benefit_harm: [[5, 48, 97], [33, 102, 172], [67, 147, 195], [146, 197, 222], [209, 229, 240], [255, 255, 255], [253, 219, 199], [244, 165, 130], [214, 96, 77], [178, 24, 43], [103, 0, 31]],  // 11
  shade_harm: [[255, 255, 255], [253, 219, 199], [244, 165, 130], [214, 96, 77], [178, 24, 43], [103, 0, 31]],  // 6
  shade_benefit: [[255, 255, 255], [209, 229, 240], [146, 197, 222], [67, 147, 195], [33, 102, 172], [5, 48, 97]],  // 6
  energy_balance: [[138, 17, 0], [239, 39, 0], [255, 121, 0], [254, 244, 1], [166, 249, 86], [97, 246, 156], [1, 232, 255], [7, 88, 255], [7, 48, 224], [4, 25, 145]],  // 10
  energy_balance_storage: [[138, 17, 0], [239, 39, 0], [255, 121, 0], [254, 244, 1], [166, 249, 86], [97, 246, 156], [1, 232, 255], [7, 88, 255], [7, 48, 224], [4, 25, 145], [128, 102, 64]],  // 11
  therm: [[0, 0, 0], [137, 0, 139], [218, 0, 218], [196, 0, 255], [0, 92, 255], [0, 198, 252], [0, 244, 215], [0, 220, 101], [7, 193, 0], [115, 220, 0], [249, 251, 0], [254, 178, 0], [253, 77, 0], [255, 15, 15], [255, 135, 135], [255, 255, 255]],  // 16
  cloud_cover: [[0, 251, 255], [255, 255, 255], [217, 217, 217], [83, 114, 115]],  // 4
  black_to_white: [[0, 0, 0], [255, 255, 255]],  // 2
  blue_green_red: [[0, 0, 255], [0, 255, 100], [255, 0, 0]],  // 3
  multicolored_2: [[0, 16, 120], [38, 70, 160], [5, 180, 222], [16, 180, 109], [59, 183, 35], [143, 209, 19], [228, 215, 29], [246, 147, 17], [243, 74, 0], [255, 0, 0]],  // 10
  multicolored_3: [[69, 92, 166], [66, 128, 167], [62, 176, 168], [78, 181, 137], [120, 188, 59], [139, 184, 46], [197, 157, 54], [220, 144, 57], [228, 100, 59], [233, 68, 60]],  // 10
  openstudio_palette: [[230, 180, 60], [230, 215, 150], [165, 82, 0], [128, 20, 20], [255, 128, 128], [64, 128, 128], [128, 128, 128], [255, 128, 128], [128, 64, 0], [64, 180, 255], [160, 150, 100], [120, 75, 190], [255, 255, 200], [0, 128, 0]],  // 14
  cividis: [[0, 32, 81], [60, 77, 110], [127, 124, 117], [187, 175, 113], [253, 234, 69]],  // 5
  viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],  // 5
  parula: [[52, 62, 175], [2, 99, 225], [7, 155, 207], [36, 180, 170], [107, 190, 130], [232, 185, 78], [252, 203, 47], [248, 250, 13]],  // 8
  energy_balance_by_face_type: [[138, 17, 0], [239, 39, 0], [255, 121, 0], [254, 244, 1], [166, 249, 86], [97, 246, 156], [1, 232, 255], [7, 88, 255], [7, 48, 224], [4, 25, 145], [128, 102, 64], [201, 114, 38], [186, 158, 134]],  // 13
  peak_cooling_by_face_type: [[255, 251, 0], [255, 186, 186], [225, 0, 0], [255, 242, 140], [209, 123, 123], [135, 178, 224], [134, 180, 186], [128, 102, 64], [201, 114, 38], [186, 158, 134], [255, 175, 46], [4, 25, 145], [204, 204, 204], [150, 150, 150], [110, 110, 110], [50, 50, 50]],  // 16
} satisfies Record<string, RGB255[]>;

export type ColorSetName = keyof typeof LADYBUG_COLORSETS;
export const COLORSET_NAMES = Object.keys(LADYBUG_COLORSETS) as ColorSetName[];

/** Ladybug's default colour set (a legend with no colours given). */
export const DEFAULT_COLORSET: ColorSetName = "original";

/** Analyses Noor has or plans, and the Ladybug component default each follows. */
export type AnalysisKind =
  | "sunHours" | "radiation" | "skyDome" | "radiationRose" | "windRose" | "psychrometric"
  | "hourlyPlot" | "monthlyChart" | "comfortMap" | "viewPercent" | "shadeBenefit";

/**
 * Default colour set per analysis. Irfan's choice (2026-12-18): Ladybug's own
 * legend default, "original" (blue - yellow - red), on every map and chart.
 * Ladybug's Direct Sun Hours component uses "ecotect" and View Percent
 * "view_study"; Noor uses "original" for those too (both stay in the menu).
 * Only signed maps keep a scale centred on neutral: comfort (thermal_comfort)
 * and shade benefit (shade_benefit).
 */
const DEFAULTS: Record<AnalysisKind, ColorSetName> = {
  sunHours: "original",
  radiation: "original",
  skyDome: "original",
  radiationRose: "original",
  windRose: "original",
  psychrometric: "original",
  hourlyPlot: "original",
  monthlyChart: "original",
  comfortMap: "thermal_comfort",
  viewPercent: "original",
  shadeBenefit: "shade_benefit",
};

/** Keys under which the tools remember the user's colour pick. */
export const COLOUR_PICK_KEYS = ["sun", "rad", "daylight", "comfort", "vent", "dome", "sky", "pv", "ground", "solar"].map((k) => `shams.${k}Colours`);
/** Bumped when the defaults change: the remembered picks are cleared once, so the new default shows. */
export const COLOUR_DEFAULTS_VERSION = "2";

/** Clears the tools' remembered colour picks once per COLOUR_DEFAULTS_VERSION (runs when this module loads, before any panel reads them). */
export function resetColourPicksOnce(store: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined = typeof localStorage === "undefined" ? undefined : localStorage): boolean {
  if (!store) return false;
  try {
    if (store.getItem("shams.colourDefaults") === COLOUR_DEFAULTS_VERSION) return false;
    for (const k of COLOUR_PICK_KEYS) store.removeItem(k);
    store.setItem("shams.colourDefaults", COLOUR_DEFAULTS_VERSION);
    return true;
  } catch {
    return false;
  }
}
resetColourPicksOnce();

/** The colour set an analysis uses unless the user picks another. */
export function paletteFor(analysis: AnalysisKind): ColorSetName {
  return DEFAULTS[analysis];
}

/** Sets offered in the "Colours" dropdown for result maps (default first). */
export const USER_COLORSETS: ColorSetName[] = ["original", "ecotect", "nuanced", "multi_colored", "viridis", "black_to_white"];

export function isColorSetName(s: string): s is ColorSetName {
  return Object.prototype.hasOwnProperty.call(LADYBUG_COLORSETS, s);
}

/** A set as 256 sRGB colours (rgb interleaved, 0..1) for GPU lookup textures. */
export function colorsetLut(name: ColorSetName, size = 256): Float32Array {
  const stops = LADYBUG_COLORSETS[name];
  const lut = new Float32Array(size * 3);
  const last = stops.length - 1;
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * last;
    const k = Math.min(last - 1, Math.floor(x));
    const f = x - k;
    for (let c = 0; c < 3; c++) lut[3 * i + c] = (stops[k][c] + (stops[k + 1][c] - stops[k][c]) * f) / 255;
  }
  return lut;
}
