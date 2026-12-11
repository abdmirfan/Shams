/**
 * Ductless split unit, heat-pump type, as EnergyPlus objects (docs/energy-hvac.md, system 1).
 *
 * One ZoneHVAC:PackagedTerminalHeatPump per room: outdoor-air mixer, DX cooling coil, DX heating coil,
 * on/off supply fan (draw-through) and an optional electric backup heater. Sizes are left to EnergyPlus
 * (autosize from the design days; Sizing:Zone is written by idf.ts).
 *
 * Values, all data (no code taken from elsewhere):
 * - DX cooling curves: the heat-pump single-speed DX cooling set of the U.S. DOE prototype buildings
 *   (as NREL openstudio-standards ships it, BSD-3), fitted for 12.8-23.9 °C entering wet-bulb and
 *   21.1-46.1 °C outdoor dry-bulb. Noor lets them run on to 55 °C outdoor (SplitHeatPump.coolingCurveMaxOutdoorC):
 *   extended that far they stay within -6..+3 % (capacity) and +2..+13 % (COP) of two mini-splits measured
 *   at 46, 52 and 55 °C by ORNL (TM-2015/536; project files research/split-high-ambient.md), whereas
 *   held at 46.1 °C they overstate COP by 20-40 % at 52-55 °C. Outside the fitted wet-bulb range and
 *   below 21.1 °C outdoors EnergyPlus holds the curves at their limits (stated in the run notes).
 * - DX heating curves: the DOE prototype PTHP heating set (cubic in outdoor dry-bulb, -20..20 °C).
 * - Fan: total efficiency 0.52, 331 Pa (1.33 inH2O), motor efficiency 0.8 with the motor fully in the air
 *   stream (ASHRAE 90.1 prototype "PTAC" fan, openstudio-standards ashrae_90_1.fans.json). A ducted-unit
 *   figure; a ductless indoor unit likely needs less (no cited figure yet, docs/energy-hvac.md).
 * - Defrost: reverse cycle, on demand, below 5 °C; compressor off below -8 °C (EnergyPlus/OpenStudio defaults).
 * With coolingCurveMaxOutdoorC 46.1 these match Honeybee's PTHP template, the comparison yardstick (validation/honeybee-hvac).
 */
import type { SplitHeatPump } from "../model";

export type Emit = (cls: string, fields: (string | number | null | undefined)[], comment?: string) => void;

export interface SplitContext {
  /** EnergyPlus zone name (already safe). */
  zone: string;
  /** Availability schedule name (power cuts switch the unit off). */
  availability: string;
  /** Always-on and always-off schedule names (written by the caller). */
  alwaysOn: string;
  alwaysOff: string;
  /** Zone air inlet and exhaust nodes the unit connects to. */
  inletNode: string;
  exhaustNode: string;
  /** Outdoor-air node of the unit's mixer (caller lists it in OutdoorAir:NodeList). */
  oaNode: string;
  /** Whether the room has outdoor air to bring in (program ventilation) and the system is set to do it. */
  outdoorAir: boolean;
  /** The program's outdoor-air schedule name, if it has one (fan mode "outdoorAir"); null = always required. */
  outdoorAirSchedule: string | null;
}

/** Heat-pump DX cooling, total capacity f(Twb,i, Tdb,o). */
const CAP_FT = [0.766956, 0.0107756, -0.0000414703, 0.00134961, -0.000261144, 0.000457488];
/** Heat-pump DX cooling, EIR f(Twb,i, Tdb,o). */
const EIR_FT = [0.297145, 0.0430933, -0.000748766, 0.00597727, 0.000482112, -0.000956448];
/** Outdoor dry-bulb range the DOE cooling curves were fitted for (°C). */
export const COOL_CURVE_FIT_MAX_C = 46.1;
export const DEFAULT_COOL_CURVE_MAX_C = 55;

/** The unit's EnergyPlus name for a zone (results are read by it). */
export const splitUnitName = (zone: string) => `${zone}_split_unit`;

/** Supply-fan operating mode schedule: 0 = cycling with the compressor, above 0 = continuous. */
function fanMode(sys: SplitHeatPump, c: SplitContext): string {
  if (sys.fan === "continuous") return c.alwaysOn;
  if (sys.fan === "cycling" || !c.outdoorAir) return c.alwaysOff;
  return c.outdoorAirSchedule ?? c.alwaysOn;
}

/** Writes the unit. Returns the equipment object type and name for the zone's equipment list. */
export function writeSplitHeatPump(emit: Emit, sys: SplitHeatPump, c: SplitContext): { type: string; name: string } {
  const z = c.zone;
  const n = (s: string) => `${z}_split_${s}`;
  const unit = splitUnitName(z);
  const coolLimits = [12.78, 23.89, 21.1, sys.coolingCurveMaxOutdoorC ?? DEFAULT_COOL_CURVE_MAX_C];
  const mixed = n("mixed_node"), clgOut = n("clg_out_node"), htgOut = n("htg_out_node"), fanOut = n("fan_out_node");
  const relief = n("relief_node");
  // The unit draws room air from the zone's exhaust node and supplies the zone's inlet node.
  emit("ZoneHVAC:PackagedTerminalHeatPump", [
    unit, c.availability, c.exhaustNode, c.inletNode, "OutdoorAir:Mixer", n("oa_mixer"),
    "Autosize", "Autosize", "Autosize", "Yes",
    // Outdoor air while cooling, heating, idle: the zone's design outdoor air (DesignSpecification:OutdoorAir) or none.
    c.outdoorAir ? "Autosize" : 0, c.outdoorAir ? "Autosize" : 0, c.outdoorAir ? "Autosize" : 0,
    "Fan:OnOff", n("fan"), "Coil:Heating:DX:SingleSpeed", n("htg_coil"), 0.001, "Coil:Cooling:DX:SingleSpeed", n("clg_coil"), 0.001,
    "Coil:Heating:Electric", n("backup_coil"), "Autosize", 21, "DrawThrough",
    fanMode(sys, c),
  ], `Split unit (heat pump): ${sys.names.en}`);
  emit("OutdoorAir:Mixer", [n("oa_mixer"), mixed, c.oaNode, relief, c.exhaustNode]);
  emit("Coil:Cooling:DX:SingleSpeed", [
    n("clg_coil"), c.availability, "Autosize", "Autosize", sys.coolingCop, "Autosize", 773.3, 934.4, mixed, clgOut,
    n("clg_cap_ft"), n("clg_cap_ff"), n("clg_eir_ft"), n("clg_eir_ff"), n("clg_plf"),
    -25, 0, 0, 0, 0, null, "AirCooled", 0.9, "Autosize", "Autosize", 0, null, 10, null, null, 0, 2,
  ]);
  emit("Curve:Biquadratic", [n("clg_cap_ft"), ...CAP_FT, ...coolLimits]);
  emit("Curve:Quadratic", [n("clg_cap_ff"), 0.8, 0.2, 0, 0.5, 1.5]);
  emit("Curve:Biquadratic", [n("clg_eir_ft"), ...EIR_FT, ...coolLimits]);
  emit("Curve:Quadratic", [n("clg_eir_ff"), 1.156, -0.1816, 0.0256, 0.5, 1.5]);
  emit("Curve:Quadratic", [n("clg_plf"), 0.85, 0.15, 0, 0, 1]);
  emit("Coil:Heating:DX:SingleSpeed", [
    n("htg_coil"), c.availability, "Autosize", sys.heatingCop, "Autosize", 773.3, 934.4, clgOut, htgOut,
    n("htg_cap_ft"), n("htg_cap_ff"), n("htg_eir_ft"), n("htg_eir_ff"), n("htg_plf"), n("defrost_eir_ft"),
    -8, null, 5, 0, null, 10, "ReverseCycle", "OnDemand", 0.166667, 2000,
  ]);
  emit("Curve:Cubic", [n("htg_cap_ft"), 0.758746, 0.027626, 0.000148716, 0.0000034992, -20, 20]);
  emit("Curve:Cubic", [n("htg_cap_ff"), 0.84, 0.16, 0, 0, 0.5, 1.5]);
  emit("Curve:Cubic", [n("htg_eir_ft"), 1.19248, -0.0300438, 0.00103745, -0.000023328, -20, 20]);
  emit("Curve:Quadratic", [n("htg_eir_ff"), 1.3824, -0.4336, 0.0512, 0, 1]);
  emit("Curve:Quadratic", [n("htg_plf"), 0.85, 0.15, 0, 0, 1]);
  emit("Curve:Biquadratic", [n("defrost_eir_ft"), ...EIR_FT, -23.33333, 29.44444, -23.33333, 29.44444]);
  // Single-speed fan: no speed-ratio curves (they would have no effect).
  emit("Fan:OnOff", [n("fan"), c.availability, 0.52, 330.956913, "Autosize", 0.8, 1, htgOut, fanOut, null, null, "Split unit fans"]);
  // Backup heater: capacity 0 when the unit has none (EnergyPlus requires the object).
  emit("Coil:Heating:Electric", [n("backup_coil"), sys.backupHeat ? c.availability : c.alwaysOff, 1, sys.backupHeat ? "Autosize" : 0, fanOut, c.inletNode]);
  return { type: "ZoneHVAC:PackagedTerminalHeatPump", name: unit };
}
