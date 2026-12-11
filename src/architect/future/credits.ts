/**
 * CMIP6 credits for the panel, available before any run (data/future/cmip6-credits.json: the small
 * attribution table written by tools/future-climate/cmip6_deltas.py next to the delta file, so the
 * UI thread never loads the 1 MB delta JSON). Its "text" is identical to data/future/CMIP6-CREDITS.txt.
 */
import credits from "../../../data/future/cmip6-credits.json";

export interface Cmip6Credits {
  /** sha256 of the delta file these credits belong to. */
  deltaSha256: string;
  cv: { repo: string; commit: string; files: string[] };
  licenceUrls: Record<string, string>;
  acknowledgement: string;
  references: { key: string; text: string; doi: string }[];
  models: Record<string, { licence: string; institutions: string[]; citations: { activity: string; doi: string }[] }>;
  /** Full plain-text credit list (English). */
  text: string;
}

export const CMIP6_CREDITS = credits as Cmip6Credits;
