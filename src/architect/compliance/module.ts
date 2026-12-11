/**
 * Registry entry for the green-building pre-checks (src/ui/analyses/index.ts, tab "reports").
 *
 * Climate: the project's built-in present-day climate file (site and release), for E_v,d,med
 * (diffuse horizontal illuminance, or irradiance × 110 lm/W) and the latitude. Chosen on
 * purpose (review N8): E_v,d,med is a property of the site's present climate, so a future
 * weather file the project uses is not applied here; the EN 17037 card says so.
 * Daylight and envelope inputs: whatever setComplianceSource() provides. The analyses
 * thread feeds `annual` (spacesFromSensors) and `provision` (provisionSpacesFromDf); the
 * energy thread feeds `edge.envelope` (EnergyResult.envelope). See adapter.ts.
 */
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "../../ui/analyses";
import { loadBuiltinClimate } from "../../climate/builtin";
import { pickSaveTarget } from "../../export/save";
import { lang } from "../../i18n";
import type { ComplianceInput } from "./adapter";
import { CompliancePanel, pstr, type ComplianceDeps } from "./panel";
import { EN17037_KEYS, LEED_KEYS, packWatcher } from "../codepacks/wire";

type Source = () => Promise<ComplianceInput | null> | ComplianceInput | null;
let source: Source = () => null;
const panels = new Set<CompliancePanel>();

/** Supplies daylight and envelope inputs (null clears them); open panels recompute. */
export function setComplianceSource(s: Source | ComplianceInput | null) {
  source = typeof s === "function" ? s : () => s;
  for (const p of panels) void p.compute();
}

export function complianceDeps(host: AnalysisHost): ComplianceDeps {
  const site = () => host.site();
  return {
    climate: async () => {
      const s = site();
      const c = await loadBuiltinClimate(s.site.id, s.release ?? undefined);
      return { lat: c.data.location.lat || s.site.lat, label: c.label, dhi: c.data.dhi, dhIllum: c.data.dhIllum };
    },
    climateKey: () => `${site().site.id}@${site().release ?? ""}`,
    source: () => source(),
    place: () => ({ country: lang() === "ar" ? "العراق" : "Iraq", city: lang() === "ar" ? site().site.name.ar : site().site.name.en }),
    save: async (name, text, ext) => {
      const t = await pickSaveTarget(name, { name: ext.toUpperCase(), ext }, pstr().title);
      if (!t) return null;
      await t.write(new Blob([text], { type: ext === "csv" ? "text/csv" : "application/json" }));
      return t.label;
    },
    // E_v,d,med uses the present-day file on purpose; the card says so when a future file is in use.
    futureInUse: () => !!host.services.futureClimate?.(),
    onEdit: () => host.markDirty(),
  };
}

export const COMPLIANCE_MODULE: AnalysisModule = {
  id: "greenPrechecks",
  tab: "reports",
  title: () => pstr().title,
  create(host: AnalysisHost): AnalysisPanel {
    const panel = new CompliancePanel(complianceDeps(host));
    panels.add(panel);
    // Shown again: setActive(true) recomputes anyway, so a stale mark needs nothing more.
    const watch = packWatcher([...LEED_KEYS, ...EN17037_KEYS], () => void panel.compute());
    return {
      render: (el) => panel.renderPanel(el),
      setActive: (on) => { watch.shown(on); panel.setActive(on); },
      dispose: () => { watch.off(); panels.delete(panel); panel.dispose(); },
      isRunning: () => false,
      getSettings: () => panel.getSettings(),
      applySettings: (s) => panel.applySettings(s),
      onModelChange: () => panel.refresh(),
    };
  },
};
