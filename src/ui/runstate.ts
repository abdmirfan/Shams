/**
 * Run lifecycle hints shared by the Sun Hours and Radiation panels (EXP-10): a key of the settings that
 * change the numbers, so a result on screen can say it is out of date after a setting changed.
 * Display-only settings (legend range, colour set) are left out: they redraw without a new run.
 */
export function runKey(settings: object): string {
  const { legendRange: _l, colourSet: _c, ...rest } = settings as Record<string, unknown>;
  void _l; void _c;
  return JSON.stringify(rest);
}

/** True when a result made with `ranWith` no longer matches the settings now. */
export const isOutOfDate = (ranWith: string | null, settings: object): boolean => ranWith !== null && ranWith !== runKey(settings);
