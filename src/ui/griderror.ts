/**
 * Coded analysis errors in the user's language: the surface grid's cell limit (analysis/grid.ts
 * TOO_MANY_FACES, review IMP-6). Null for any other message, which the panel shows as before.
 */
import { tooManyFacesLimit } from "../analysis/grid";
import { fmt, t } from "../i18n";

export function gridErrorText(message: string | undefined | null): string | null {
  const max = tooManyFacesLimit(message);
  return max == null ? null : fmt(t().radiation.tooManyFaces, { max: max.toLocaleString("en-US") });
}
