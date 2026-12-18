/**
 * Analyses taken out of Noor for now, at Irfan's request (2026-12-18). Their code, tests and
 * Methods text stay in the repository; only the app stops offering them. To bring one back,
 * remove its id here. This is the one switch: the rail (ANALYSES), the booklet's energy page and
 * the Methods page all read it, and so must any new layout (the ribbon).
 *
 * Hidden: the shading device designer, the power-cut study and the full-year energy study; and
 * every interior analysis (indoor temperatures and indoor light/air): the overheating check,
 * indoor daylight, cross-ventilation, and the green-building pre-checks (their inputs are the
 * daylight and energy results).
 *
 * A hidden module gets no rail entry and no panel. Settings a project saved for it are kept
 * untouched (AnalysisPanels keeps settings of modules it never made), so bringing it back
 * restores them. While "energyYear" is hidden the booklet has no energy page.
 */
export const HIDDEN_ANALYSES: ReadonlySet<string> = new Set([
  "shadingDesigner", "powerCut", "energyYear",
  "overheatingCheck", "daylight", "crossVent", "greenPrechecks",
]);

export const isAnalysisHidden = (id: string) => HIDDEN_ANALYSES.has(id);

/**
 * Methods sections that belong to analyses only: a section is left out of the Methods page when
 * every analysis listed for it is hidden.
 */
const SECTION_ANALYSES: Record<string, string[]> = {
  energy: ["energyYear", "powerCut"],
  daylight: ["daylight"],
  crossVent: ["crossVent"],
};

export const isMethodsSectionHidden = (section: string) => {
  const ids = SECTION_ANALYSES[section];
  return !!ids && ids.every(isAnalysisHidden);
};
