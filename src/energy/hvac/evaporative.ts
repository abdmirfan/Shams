/**
 * Evaporative air cooler (مبردة هواء), as EnergyPlus objects (docs/energy-hvac.md, system 2).
 *
 * The Iraqi desert cooler: a box on the wall or roof that blows 100 % outdoor air through wet pads into the
 * room; the room air leaves through open doors and windows. One ZoneHVAC:EvaporativeCoolerUnit per room:
 * outdoor-air inlet, on/off fan (blow-through), a direct evaporative pad (EvaporativeCooler:Direct:ResearchSpecial,
 * fixed saturation effectiveness, recirculating pump) and relief through the zone exhaust node. The unit
 * cycles to meet the room's cooling setpoint (ZoneCoolingLoadOnOffCycling); it has no operating limits on
 * outdoor dry-bulb or wet-bulb, so it runs in Baghdad's 45-50 °C afternoons as the real ones do. Winter
 * heating: an optional electric heater (ZoneHVAC:Baseboard:Convective:Electric, sized by EnergyPlus).
 *
 * Values, all data (no code taken from elsewhere):
 * - Airflow: room volume x air changes per hour (EvaporativeCooler.airChangesPerHour). U.S. DOE Energy Saver
 *   and PNNL's Building America Solution Center both give 20-40 air changes per hour; PNNL: cfm = ACH x volume / 60.
 * - Pad effectiveness: wood-wool (aspen, excelsior) pads about 70 % (PNNL); thin excelsior 50-80 %
 *   (Kinney, ACEEE 2004); thick rigid media 75-93 % (PNNL).
 * - Fan: total efficiency 0.55 at 62.3 Pa (0.25 inH2O), motor in the air stream (ASHRAE 90.1 prototype
 *   "Evap_Cooler_Supply_Fan", openstudio-standards ashrae_90_1.fans.json, BSD-3): about 113 W per m³/s,
 *   190 W for a 6000 m³/h cooler.
 * - Pump: 90 W per m³/s of air, blowdown concentration ratio 3, no drift (EnergyPlus suggested values, as
 *   openstudio-standards uses them).
 * Honeybee's "evaporative cooler" template is a different machine (a recirculating air loop with minimum
 * outdoor air, and the media switched off above 28 °C dry-bulb at its inlet), so it is not a yardstick here;
 * the unit is checked against the psychrometric balance instead (validation/evaporative-cooler).
 */
import type { EvaporativeCooler } from "../model";
import type { Emit } from "./split";

export interface EvaporativeContext {
  zone: string;
  availability: string;
  alwaysOn: string;
  inletNode: string;
  exhaustNode: string;
  /** Outdoor-air node feeding the unit (caller lists it in OutdoorAir:NodeList). */
  oaNode: string;
  /** Supply airflow, m³/s (room volume x air changes per hour / 3600). */
  designFlow: number;
}

export const FAN_EFFICIENCY = 0.55;
export const FAN_PRESSURE_PA = 62.2703;
export const PUMP_W_PER_M3S = 90;

/** Blowdown concentration ratio: water bought = water evaporated x CR / (CR - 1). */
export const BLOWDOWN_CONCENTRATION = 3;

/**
 * The pad's outlet dry-bulb (°C) for inlet dry-bulb and wet-bulb (°C), as EnergyPlus's ResearchSpecial direct cooler at
 * fixed effectiveness computes it. The inlet is outdoor air after the fan (about 0.1 K warmer with Noor's fan).
 */
export function padOutletTemp(dryBulbIn: number, wetBulbIn: number, effectiveness: number): number {
  return dryBulbIn - effectiveness * (dryBulbIn - wetBulbIn);
}

/**
 * Water bought (litres per hour) for a cooler moving `dryAirKgPerS` of dry air and raising its humidity ratio from
 * `wIn` to `wOut` (kg/kg): evaporation plus blowdown at BLOWDOWN_CONCENTRATION, water at 1000 kg/m³
 * (EnergyPlus gives 0.5 % more, from water density at its temperature).
 */
export function padWaterLitresPerHour(dryAirKgPerS: number, wIn: number, wOut: number): number {
  const evaporatedKgPerS = dryAirKgPerS * Math.max(0, wOut - wIn);
  return evaporatedKgPerS * 3600 * (BLOWDOWN_CONCENTRATION / (BLOWDOWN_CONCENTRATION - 1));
}

export const evaporativeUnitName = (zone: string) => `${zone}_evaporative_cooler`;
export const evaporativeHeaterName = (zone: string) => `${zone}_electric_heater`;

/** Writes the unit (and its heater); returns the zone equipment in load order. */
export function writeEvaporativeCooler(emit: Emit, sys: EvaporativeCooler, c: EvaporativeContext): { type: string; name: string }[] {
  const unit = evaporativeUnitName(c.zone);
  const n = (s: string) => `${unit}_${s}`;
  const fanOut = n("fan_outlet");
  emit("ZoneHVAC:EvaporativeCoolerUnit", [
    unit, c.availability, null, c.oaNode, c.inletNode, c.exhaustNode,
    "Fan:OnOff", n("fan"), c.designFlow, "BlowThrough", "ZoneCoolingLoadOnOffCycling", null, 100,
    "EvaporativeCooler:Direct:ResearchSpecial", n("pad"), null, null, null,
    sys.shutOffRh ?? null,
  ], `Evaporative cooler: ${sys.names.en}`);
  emit("Fan:OnOff", [n("fan"), c.alwaysOn, FAN_EFFICIENCY, FAN_PRESSURE_PA, c.designFlow, 0.8, 1, c.oaNode, fanOut, null, null, "Evaporative cooler fans"]);
  emit("EvaporativeCooler:Direct:ResearchSpecial", [
    n("pad"), c.alwaysOn, sys.effectiveness, null, c.designFlow, "Autosize", PUMP_W_PER_M3S, null,
    fanOut, c.inletNode, c.inletNode, null, 0, BLOWDOWN_CONCENTRATION, null, null, null,
  ]);
  // The pad needs a setpoint on its outlet; one far below any wet-bulb keeps it at full effectiveness
  // (a real pad does not modulate; the unit cycles on the room's thermostat instead).
  emit("Schedule:Constant", [n("pad_setpoint"), "Temperature", -50]);
  emit("SetpointManager:Scheduled", [n("pad_setpoint_manager"), "Temperature", n("pad_setpoint"), c.inletNode]);
  const eq = [{ type: "ZoneHVAC:EvaporativeCoolerUnit", name: unit }];
  if (sys.heater === "electric") {
    const h = evaporativeHeaterName(c.zone);
    emit("ZoneHVAC:Baseboard:Convective:Electric", [h, c.availability, "HeatingDesignCapacity", "Autosize", null, null, 1], "Electric heater (winter)");
    eq.push({ type: "ZoneHVAC:Baseboard:Convective:Electric", name: h });
  }
  return eq;
}
