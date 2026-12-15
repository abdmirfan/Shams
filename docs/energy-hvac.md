# E2 plan: real HVAC systems, airflow and PV

Status: plan (2026-12-11); system 1 (split unit) built, see "Progress" at the end. Owner: engines thread. Builds on E1 (rooms, `buildEnergyModel`, `writeIdf`,
ideal loads, BESTEST 41 of 42 in limits). Stage E2 in `docs/ladybug-parity.md` section 10b.

## Goal

Run mode `"hvac"`: the same EnergyModel, served by a real system instead of ideal loads, so results give
**delivered energy per carrier** (electricity, gas, district) with part-load efficiency, fan and pump energy,
unmet hours and comfort when capacity runs short. The systems first are the ones Iraqi buildings use.

## Decision: how systems reach EnergyPlus

Three routes were weighed.

| Route | What it is | For | Against |
|---|---|---|---|
| **A. Own writer** (chosen) | `src/energy/hvac/*` writes the full EnergyPlus objects (loops, coils, fans, curves, controls) from a small `HvacSystem` description | Own code, fits the project rule; every value visible and cited; the same physics as Honeybee (both end in EnergyPlus objects), so results can be matched to Honeybee numerically; no extra runtime | Most code; every system needs its own validation |
| B. `HVACTemplate:*` + ExpandObjects | EnergyPlus's own template objects, expanded by `ExpandObjects` (already in the EnergyPlus pack) | Least code | No evaporative cooler or ductless split template; EnergyPlus default curves, not the 90.1 equipment Honeybee uses, so no like-for-like Honeybee check; little control over sizing and controls |
| C. OpenStudio SDK + openstudio-standards | Honeybee's own route | Identical to Honeybee | About 1 GB of Ruby and OpenStudio at run time; Noor would depend on another program's model builder, against the own-code rule |

**Route A**, using route B only as a cross-check in the tests (the same PTAC/PTHP/VRF system written both
ways should give close results). Equipment **values** (efficiency by size and standard, performance curves,
fan pressure rises) are read from openstudio-standards data (BSD-3), as was done for the programs
(`tools/engines/programs/extract.py`), converted to SI and cited. No code is taken from it.

## Systems, in build order

Each system ships only after its own tests, an EnergyPlus run with 0 severe errors on the four default
programs in Baghdad, and a Honeybee comparison (same model, Honeybee's equivalent template). Tolerance:
annual delivered energy per carrier within 5 % of Honeybee, or the difference explained.

| # | System (EN / AR label) | Iraqi use | EnergyPlus objects |
|---|---|---|---|
| 1 | Split unit, ductless (heat pump) / سبلت | Homes, small offices; the main system in Iraq | `ZoneHVAC:PackagedTerminalHeatPump` with DX coils, as Honeybee's "PTHP" (no outdoor air through the unit unless the program asks) |
| 2 | Evaporative air cooler / مبردة هواء | Homes, schools, workshops; very common in dry summers | `ZoneHVAC:EvaporativeCoolerUnit` + `EvaporativeCooler:Direct:ResearchSpecial` (100 % outdoor air, relief through the zone); water use reported |
| 3 | Window AC + electric heater | Older homes | `ZoneHVAC:PackagedTerminalAirConditioner` (as Honeybee's window AC) + `ZoneHVAC:Baseboard:Convective:Electric`; kerosene heater later |
| 4 | VRF with DOAS / VRF | Offices, hotels, newer apartments | `AirConditioner:VariableRefrigerantFlow` + terminal units, plus `AirLoopHVAC` DOAS (optional heat recovery) |
| 5 | Packaged rooftop unit (PSZ-AC) | Shops, halls | `AirLoopHVAC:UnitarySystem` per zone, DX cooling, gas or electric heating, economiser per climate rule |
| 6 | Fan coils + chilled-water plant + DOAS | Hotels, hospitals, large offices | Air-cooled chillers, boiler, `ZoneHVAC:FourPipeFanCoil`, plant loops with pumps |
| 7 | VAV with reheat (central plant) | Large offices, hospitals | `AirLoopHVAC` with VAV terminals, chillers/boiler; 90.1 baseline candidate for E3 |

Honeybee's other templates (radiant, WSHP, ground-source, dual duct, gas unit heaters, residential furnace)
follow after these, in the same pattern.

## Shared parts (built once, before system 1)

- **`HvacSystem` in `model.ts`**: `{ id, template, zones: roomId[], efficiency?: {...}, outdoorAir?: "zone" | "doas", heatRecovery?, economiser?, fuel?: Carrier, availabilityScheduleId? }`. A room points to one system; unconditioned rooms point to none. Planned defaults per program were apartment -> split, classroom -> evaporative cooler + heater, office -> VRF + DOAS, retail -> PSZ-AC; for now every conditioned room defaults to the split unit until the later systems exist, and the user changes them per room.
- **Sizing**: EnergyPlus autosizing from design days (`design-days.ts`, ASHRAE percentiles of the climate file), sizing factors 1.25 heating / 1.15 cooling as now. Users may fix capacities (kW) per system. Undersized equipment shows as unmet hours, not hidden.
- **Power cuts**: the existing `availability` (Uint8Array 8760, 1 = grid on) becomes the system availability schedule, so the power-cut report runs with real equipment. A generator option (capacity kW, which systems it covers) comes in the same step, with fuel use reported.
- **Equipment data**: `src/energy/hvac/equipment-data.ts`, generated from openstudio-standards v0.7.1 (90.1-2019 minimum efficiencies, DOE prototype curves). An Iraqi "typical installed" efficiency set (older split units) as the default for existing buildings; its values must come from cited Iraqi or regional sources (not yet found); the 90.1 set for "new to standard".
- **Results**: `read-results.ts` reads per-carrier meters (`Electricity:HVAC`, `NaturalGas:HVAC`, `Fans:Electricity`, `Pumps:Electricity`, `WaterSystems:Water`), coil loads, unmet hours (`Zone Heating/Cooling Setpoint Not Met Time`), part-load ratios. `EndUseTotal` already carries a carrier.
- **Checks**: `checkModel` refuses rooms on an unknown system, a system with no zones, DOAS on a system with no zone equipment, and an evaporative cooler on a room with a cooling setpoint below what it can reach (warning, with the wet-bulb reasoning in the message).

## Airflow and the rest of E2

- **Natural ventilation tied to power cuts** (architect-tools request): windows open only when the grid is off and outside is cooler than inside; a schedule from `availability` drives the existing `ZoneVentilation:WindandStackOpenArea` objects.
- **Airflow Network** (multi-zone, cross-ventilation through internal doors): after systems 1-3, validated against the EnergyPlus AFN example files and Honeybee's AFN option.
- **Internal mass** (furniture, internal partitions not modelled as rooms): `InternalMass` per program, default per DOE prototypes.
- **PV**: `Generator:PVWatts` per roof or shade surface, `ElectricLoadCenter:Distribution`, optional battery (`ElectricLoadCenter:Storage:Simple`); feeds the power-cut report (hours covered).
- **Ground**: Kiva stays the default for ground floors; Kusuda-Achenbach parameters from the climate file for buried pipes and ground heat exchangers (D3).

## Validation

- Per system: Honeybee comparison as above, and route-B (HVACTemplate) cross-check for PTHP, VRF, fan coil.
- ASHRAE Standard 140 HVAC equipment tests (space-cooling cases CE100-CE200 and CE300-CE545) if the test data can be obtained; data.ashrae.org is blocked from the cloud, so this needs Irfan's laptop or an allowed host.
- BESTEST 900 cooling failure: FIXED 2026-12-11 (infiltration altitude double-correction + glazing as layers; all 42 loads in limits, annual within ±1.5 % of EnergyPlus for cooling; see docs/engines.md). Open: high-mass peak cooling +11-20 %.

## Not in E2

Design-day sizing reports and 90.1 baseline models (E3), parametric runs (E3), OpenStudio measures (E3).

## Progress

**System 1, split unit (heat pump): built** (Opus review `reviews/review-split-unit.md`, fixed). `src/energy/hvac/split.ts`;
`EnergyModel.hvacSystems`, `EnergyRoom.hvacSystemId`; `writeIdf` mode `"hvac"` (needs design days; refuses conditioned
rooms without a system); results give delivered heat per room, electricity for heating, cooling and fans, and the
peak HVAC electricity (`peaks.hvacElectricity`). `buildEnergyModel` gives conditioned rooms the default `split-901-2019`:
a ductless wall split at the 90.1-2019 split heat pump minimum (SEER 14 / HSPF 8.2 = gross COP 3.82 / 3.86), fan cycling,
no backup heater, the program's outdoor air entering separately on its own schedule.
- Ducted variant (`outdoorAir: true`): outdoor air through the unit whenever its fan runs; fan mode "outdoorAir" keeps the fan on while the ventilation schedule is on (as Honeybee does with occupancy).
- Zone sizing for real systems: 13.9 °C / 50 °C supply air (DOE prototypes, Honeybee). Unmet hours use a 1.11 K (2 °F) tolerance in every conditioned run.
- Cooling curves run to 55 °C outdoor by default (fitted to 46.1 °C; checked against ORNL measurements to 55 °C, project files `research/split-high-ambient.md`).
- Honeybee check (`validation/honeybee-hvac/RESULTS.md`): with Honeybee's settings and equal sizes every annual total matches to 0.01 %.
- 4 default programs in Baghdad: 0 severe errors.
- Open: ductless indoor-fan power (331 Pa prototype fan until a cited figure is found); efficiency does not vary with unit size; Iraqi installed-efficiency figures.

**System 2, evaporative air cooler (مبردة هواء): built.** `src/energy/hvac/evaporative.ts`, dispatch `src/energy/hvac/index.ts`.
One `ZoneHVAC:EvaporativeCoolerUnit` per room: 100 % outdoor air, on/off fan blowing through a direct pad
(`EvaporativeCooler:Direct:ResearchSpecial`, fixed effectiveness, held at full effectiveness by a low outlet setpoint),
relief through the zone exhaust node, cycling on the room's cooling setpoint (`ZoneCoolingLoadOnOffCycling`). No outdoor
dry-bulb or wet-bulb limits. Optional electric heater (`ZoneHVAC:Baseboard:Convective:Electric`, autosized) and optional
room-humidity shut-off. Results: total (enthalpy) cooling per room, heater heat, pump in cooling electricity, fan in fans,
`EnergyResult.water.evaporativeCoolers` (m³, evaporation + blowdown, from the `Cooling:Water` meter).
- Presets: `evaporative-wood-wool` (effectiveness 0.70) and `evaporative-honeycomb` (0.80), both 30 air changes/h of the room
  volume and an electric heater. Sources: DOE Energy Saver and PNNL Building America (20-40 ACH; aspen about 70 %;
  thick media 75-93 %), Kinney ACEEE 2004 (excelsior 50-80 %); fan = 90.1 prototype `Evap_Cooler_Supply_Fan` (0.55, 62.3 Pa);
  pump 90 W per m³/s and blowdown ratio 3 (EnergyPlus suggested values).
- Not compared with Honeybee: its evaporative template is a recirculating air loop with only minimum outdoor air and its
  pad switched off above 28 °C dry-bulb at the inlet, so in Baghdad it would barely run. Checked instead against the
  psychrometric balance (project files `validation/evaporative-cooler/`): pad effectiveness from node states 0.7000 on all
  2875 full-run hours, fan heat 0.093 K (0.094 expected), water = evaporated x 1.505 (1.5 for concentration ratio 3).
- 4 default programs in Baghdad: 0 warnings, 0 severe. Same building, split vs cooler (cooling + fans electricity):
  about 8.1-8.9 MWh vs 0.85-1.2 MWh, with 1500-2600 occupied hours above the cooling setpoint for the cooler (a cooler cannot
  reach 24-26 °C on hot afternoons: hottest hour 50.8 °C outdoor -> 32.1 °C supply).
- Review (`reviews/review-evaporative-cooler.md`): no blockers; run notes now cover dry and humid afternoons, all-year
  thermostat operation, missing humidity shut-off (Basra rooms reach 91-93 % RH) and heater-less rooms.
- Humidity cut-off, decided 2026-12-14 (forgotten-updates audit): **no cut-off by default**; `shutOffRh` stays an
  option and every run with a cooler without it gets the run note (EN/AR) to check room humidity. Reason: there is no
  cited figure for when Iraqi users switch coolers off, and a guessed one would change the results silently; in
  Baghdad's dry summer it rarely matters, in Basra it does (rooms reach 91-93 % RH). When coolers become selectable in a
  panel, the panel must show the humidity result and offer the cut-off, and Methods must state the default (done
  2026-12-15: the full-year energy panel shows each room's highest humidity, offers the limit, and Methods says there is
  none by default). Irfan may overrule (a fixed RH, or ASHRAE 55's 0.012 kg/kg humidity-ratio limit, which would stop the cooler on most afternoons).
- Open: pump power for Iraqi coolers (EnergyPlus's 90 W per m³/s gives 150 W for a 6000 m³/h unit, likely high; no cited
  figure); fan power of real Iraqi units; the program's outdoor air is still added separately while the cooler runs (small
  next to 30 ACH).

**System 3, window AC + electric heater (مكيف شباك): built.** `src/energy/hvac/window.ts`. One
`ZoneHVAC:PackagedTerminalAirConditioner` per room (outdoor-air mixer, single-speed DX coil, on/off fan cycling with the
compressor, built-in heating coil kept off) and an optional electric heater (`ZoneHVAC:Baseboard:Convective:Electric`).
Efficiency is a net EER (fan included) entered as the coil COP with a zero-power fan, as openstudio-standards/Honeybee do.
Curves: NREL-measured 10.7 EER window unit (Winkler et al. 2013, via openstudio-standards), used to 55 °C; at 52/55 °C they
sit inside ORNL's measured mini-split range. The EIR-vs-flow curve is normalised to 1 at rated flow (the shipped one is
1.155, a hidden 13 % efficiency cut). Vent damper closed by default (`outdoorAir: false`, program air separately).
- Preset: `window-ac-eer-8.5` (older unit, the openstudio-standards/Honeybee value) with an electric heater. A high-efficiency
  preset (US DOE CEER 16.0 from May 2026, 88 FR 34298) was dropped in review: such ratings need inverter units credited at
  part load, which a single-speed coil with these curves cannot represent (needs a variable-speed coil, later).
- Review (project files `reviews/review-window-ac.md`) fixes: curves held inside the DOE packaged domain (12.8-23.9 °C
  indoor wet-bulb, 21.1 °C up to 55 °C outdoor); heater heats first (the unit's fan no longer runs through heating hours);
  with the vent open the fan runs on the program's outdoor-air schedule; rated fan-power fields 0 (net EER); curve limit
  checked (35-60 °C).
- Honeybee (`validation/honeybee-hvac/RESULTS.md`): identical at equal sizes once its flow curve is normalised
  (cooling electricity 0.00 %, heater 0.01 %); as shipped it uses 13 % more cooling electricity.
- 4 default programs in Baghdad: 0 warnings, 0 severe.
- Open: Iraqi window-unit efficiencies (no cited survey); rated capacity per unit size (one unit per room, autosized);
  the window curves' steep indoor wet-bulb slope (about 25 % more input than the split's curve at 14.5 °C wet-bulb, the
  Baghdad median; holding at 17 °C would cut cooling electricity about 10 %) until the source test range is found; rated
  SHR 0.65 (0.75 changes cooling electricity about 10 %). The Honeybee twin was compared before these fixes (equal model).
