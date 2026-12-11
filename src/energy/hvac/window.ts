/**
 * Window air conditioner (مكيف شباك) with an optional electric heater, as EnergyPlus objects (docs/energy-hvac.md, system 3).
 *
 * One ZoneHVAC:PackagedTerminalAirConditioner per room: outdoor-air mixer (vent damper, closed unless
 * WindowAC.outdoorAir), single-speed DX cooling coil, on/off fan cycling with the compressor (draw-through) and
 * a heating coil kept off; winter heat comes from a separate electric heater (ZoneHVAC:Baseboard:Convective:Electric).
 * The same layout as Honeybee's "WindowAC_ElectricBaseboard" template, the comparison yardstick (validation/honeybee-hvac).
 *
 * Values, all data (no code taken from elsewhere):
 * - Efficiency is a NET rating (EER, the fan included), entered as the coil's COP with a zero-power fan, as
 *   openstudio-standards and Honeybee model room air conditioners (EER 8.5 there).
 * - DX cooling curves: a 10.7 EER window unit measured by NREL (Winkler et al., laboratory testing of room air
 *   conditioners, 2013), as openstudio-standards ships them (BSD-3). Relative to 35 °C they give, at 19.4 °C indoor
 *   wet-bulb, capacity 0.772 / 0.723 and COP 0.638 / 0.589 at 52 / 55 °C outdoor, inside the range ORNL measured on
 *   two mini-splits there (TM-2015/536: capacity 0.774-0.820 / 0.730-0.780, COP 0.609-0.645 / 0.550-0.593; project
 *   files research/split-high-ambient.md). Noor holds them above WindowAC.coolingCurveMaxOutdoorC (default 55 °C).
 * - Rated sensible heat ratio 0.65 (openstudio-standards room AC).
 * - EIR as a function of flow fraction: openstudio-standards' 1.763 - 0.6081 x gives 1.155 at the rated flow (x = 1),
 *   which silently cuts the rated efficiency by 13 % (EnergyPlus warns about it). Noor divides it by 1.155, keeping its
 *   slope and honouring the rated EER. Capacity vs flow (0.887 + 0.1128 x) is already 1.0 at x = 1.
 */
import type { WindowAC } from "../model";
import type { Emit } from "./split";

export interface WindowContext {
  zone: string;
  availability: string;
  alwaysOff: string;
  inletNode: string;
  exhaustNode: string;
  oaNode: string;
  /** The room has program outdoor air and the unit is set to bring it in. */
  outdoorAir: boolean;
}

const CAP_FT = [0.6405, 0.01568, 0.0004531, 0.001615, -0.0001825, 0.00006614];
const EIR_FT = [2.287, -0.1732, 0.004745, 0.01662, 0.000484, -0.001306];
/** EIR vs flow fraction, normalised to 1 at the rated flow (see above). */
const EIR_FF_RAW = [1.763, -0.6081], EIR_FF = EIR_FF_RAW.map((k) => k / (EIR_FF_RAW[0] + EIR_FF_RAW[1]));
export const BTU_PER_WH = 3.412141633;

export const windowUnitName = (zone: string) => `${zone}_window_ac`;
export const windowHeaterName = (zone: string) => `${zone}_window_ac_heater`;

export function writeWindowAC(emit: Emit, sys: WindowAC, c: WindowContext): { type: string; name: string }[] {
  const unit = windowUnitName(c.zone);
  const n = (s: string) => `${unit}_${s}`;
  const mixed = n("mixed_node"), clgOut = n("clg_out_node"), htgOut = n("htg_out_node");
  const oa = c.outdoorAir ? "Autosize" : 0;
  emit("ZoneHVAC:PackagedTerminalAirConditioner", [
    unit, c.availability, c.exhaustNode, c.inletNode, "OutdoorAir:Mixer", n("oa_mixer"),
    "Autosize", "Autosize", "Autosize", "Yes", oa, oa, oa,
    "Fan:OnOff", n("fan"), "Coil:Heating:Electric", n("htg_coil"), "Coil:Cooling:DX:SingleSpeed", n("clg_coil"),
    "DrawThrough", c.alwaysOff,
  ], `Window AC: ${sys.names.en}`);
  emit("OutdoorAir:Mixer", [n("oa_mixer"), mixed, c.oaNode, n("relief_node"), c.exhaustNode]);
  const limits = [0, 100, 0, sys.coolingCurveMaxOutdoorC ?? 55];
  emit("Coil:Cooling:DX:SingleSpeed", [
    n("clg_coil"), c.availability, "Autosize", 0.65, sys.eer / BTU_PER_WH, "Autosize", 773.3, 934.4, mixed, clgOut,
    n("cap_ft"), n("cap_ff"), n("eir_ft"), n("eir_ff"), n("plf"),
    -25, 0, 0, 0, 0, null, "AirCooled", 0.9, "Autosize", "Autosize", 0, null, 10, null, null, 0, 2,
  ]);
  emit("Curve:Biquadratic", [n("cap_ft"), ...CAP_FT, ...limits]);
  emit("Curve:Quadratic", [n("cap_ff"), 0.887, 0.1128, 0, 0, 2]);
  emit("Curve:Biquadratic", [n("eir_ft"), ...EIR_FT, ...limits]);
  emit("Curve:Quadratic", [n("eir_ff"), ...EIR_FF, 0, 0, 2]);
  emit("Curve:Quadratic", [n("plf"), 0.78, 0.22, 0, 0, 1]);
  // The unit's own heating coil is required by EnergyPlus but kept off (capacity 0).
  emit("Coil:Heating:Electric", [n("htg_coil"), c.alwaysOff, 1, 0, clgOut, htgOut]);
  // Fan power is inside the net EER: a zero-power fan that only moves the air.
  emit("Fan:OnOff", [n("fan"), c.availability, 1, 0, "Autosize", 1, 0, htgOut, c.inletNode, null, null, "Window AC fans"]);
  const eq = [{ type: "ZoneHVAC:PackagedTerminalAirConditioner", name: unit }];
  if (sys.heater === "electric") {
    const h = windowHeaterName(c.zone);
    emit("ZoneHVAC:Baseboard:Convective:Electric", [h, c.availability, "HeatingDesignCapacity", "Autosize", null, null, 1], "Electric heater (winter)");
    eq.push({ type: "ZoneHVAC:Baseboard:Convective:Electric", name: h });
  }
  return eq;
}
