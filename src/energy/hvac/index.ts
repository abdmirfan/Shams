/** Dispatch over the real HVAC systems (docs/energy-hvac.md): what each writes and where its results are. */
import type { HvacSystem } from "../model";
import { evaporativeHeaterName, evaporativeUnitName } from "./evaporative";
import { splitUnitName } from "./split";
import { windowHeaterName, windowUnitName } from "./window";

/** [EnergyPlus key, variable] pairs giving the heat a room's system delivers (J per hour; summed). */
export interface DeliveredVariables { heating: [string, string][]; cooling: [string, string][] }

export function deliveredVariables(sys: HvacSystem, zone: string): DeliveredVariables {
  switch (sys.template) {
    case "split-heat-pump": {
      const k = splitUnitName(zone);
      return { heating: [[k, "Zone Packaged Terminal Heat Pump Total Heating Energy"]], cooling: [[k, "Zone Packaged Terminal Heat Pump Total Cooling Energy"]] };
    }
    case "evaporative-cooler":
      return {
        heating: sys.heater === "electric" ? [[evaporativeHeaterName(zone), "Baseboard Total Heating Energy"]] : [],
        cooling: [[evaporativeUnitName(zone), "Zone Evaporative Cooler Unit Total Cooling Energy"]],
      };
    case "window-ac":
      return {
        heating: sys.heater === "electric" ? [[windowHeaterName(zone), "Baseboard Total Heating Energy"]] : [],
        cooling: [[windowUnitName(zone), "Zone Packaged Terminal Air Conditioner Total Cooling Energy"]],
      };
  }
}

/** Hourly output variables the systems in use need. */
export function systemOutputVariables(systems: HvacSystem[]): string[] {
  const v = new Set<string>();
  for (const s of systems) {
    const d = deliveredVariables(s, "x");
    for (const [, name] of [...d.heating, ...d.cooling]) v.add(name);
  }
  return [...v];
}
