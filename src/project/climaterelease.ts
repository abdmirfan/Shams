/**
 * Which built-in climate release a project uses.
 *
 * A project records the release it was made with (ProjectState.climateRelease).
 * Opening it loads that release when it is installed; otherwise the newest
 * site's default release (data/epw/releases.json `default`, see builtinRelease) is used and the
 * Site panel says so (`missing`). New projects, and older files that recorded no release, use
 * the default too: not simply the newest installed release.
 */
export interface ReleasePick {
  /** Release to load; null when the site has no installed climate file. */
  release: string | null;
  /** The saved release when it is not installed (a fallback was used), else null. */
  missing: string | null;
}

/**
 * `installed` is newest first (builtinReleases()); `fallback` is the site's default release
 * (builtinRelease()); when it is not installed, the newest is used.
 */
export function pickRelease(wanted: string | null | undefined, installed: readonly string[], fallback?: string | null): ReleasePick {
  if (!installed.length) return { release: null, missing: null };
  const dflt = fallback && installed.includes(fallback) ? fallback : installed[0];
  if (!wanted) return { release: dflt, missing: null };
  if (installed.includes(wanted)) return { release: wanted, missing: null };
  return { release: dflt, missing: wanted };
}
