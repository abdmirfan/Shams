/**
 * Which built-in climate release a project uses.
 *
 * A project records the release it was made with (ProjectState.climateRelease).
 * Opening it loads that release when it is installed; otherwise the newest
 * installed release is used and the Site panel says so (`missing`). New
 * projects, and older files that recorded no release, use the newest.
 */
export interface ReleasePick {
  /** Release to load; null when the site has no installed climate file. */
  release: string | null;
  /** The saved release when it is not installed (a fallback was used), else null. */
  missing: string | null;
}

/** `installed` is newest first (builtinReleases()). */
export function pickRelease(wanted: string | null | undefined, installed: readonly string[]): ReleasePick {
  if (!installed.length) return { release: null, missing: null };
  if (!wanted) return { release: installed[0], missing: null };
  if (installed.includes(wanted)) return { release: wanted, missing: null };
  return { release: installed[0], missing: wanted };
}
