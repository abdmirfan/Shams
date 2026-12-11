/**
 * Registry entry for the code-pack panel (src/ui/analyses/index.ts, tab "reports"), id "codePacks".
 *
 * The project's choice is saved under ProjectState.analyses.codePacks; AnalysisPanels.apply()
 * creates this panel when a project with those settings opens, so applySettings sets the active
 * packs (active.ts); the other panels already made are told through onActivePacks. Climate: the
 * PLAIN built-in file of the project's site and release, never the project's future weather file
 * (codes are written for present-day climate), read as text and parsed here (it carries the EPW
 * rain depth, which HostClimate does not yet: DESIGN.md §9 request 1). The key is site@release:
 * the future-climate transform does not change this file, so it needs no part in the key.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { builtinClimateText } from "../../climate/builtin";
import { epwLabel, parseEpw } from "../../climate/epw";
import { CodePackPanel, type CodePackDeps } from "./panel";
import { kstr } from "./refs";

export function codePackDeps(host: AnalysisHost): CodePackDeps {
  const key = () => { const s = host.site(); return `${s.site.id}@${s.release ?? ""}`; };
  return {
    climate: async () => {
      const s = host.site();
      const d = parseEpw(await builtinClimateText(s.site.id, s.release ?? undefined));
      return { dryBulb: d.dryBulb, rain: d.rainDepth, lat: d.location.lat || s.site.lat, label: epwLabel(d) };
    },
    climateKey: key,
    onEdit: () => host.markDirty(),
  };
}

export const CODEPACKS_MODULE: AnalysisModule = {
  id: "codePacks",
  tab: "reports",
  title: () => kstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new CodePackPanel(codePackDeps(host));
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => panel.setActive(on),
      dispose: () => panel.dispose(),
      // Reads the material library and the climate file only.
      isRunning: () => false,
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.refresh(),
    };
  },
};
