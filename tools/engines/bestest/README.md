# BESTEST: Noor's EnergyPlus path against ANSI/ASHRAE Standard 140-2023

The building thermal envelope and fabric load tests (Standard 140 Section 7, the "BESTEST" cases 600-995), built through Noor's own pipeline. Each case goes through these steps:
1. Box and glass geometry.
2. `makeRooms`.
3. `EnergyModel`.
4. `writeIdf`.
5. EnergyPlus 25.2, with the Denver TMY3 weather the standard uses.

The results are compared with the standard's acceptance limits and with the seven reference programs.

## How to run

```
tools/engines/bestest/run.sh <energyplus> <USA_CO_Denver.Intl.AP.725650_TMY3.epw> <work dir>
```
- The script writes the inputs (`NOOR_BESTEST_OUT`), runs every case, and writes `<work dir>/results.md`.
- It exits with 1 if any annual load is outside its acceptance limits.
- `npx vitest run test/energy-bestest.test.ts` checks the geometry and the written inputs without EnergyPlus.
- Weather: the TMY3 file is public domain (NREL). A copy ships with the Modelica Buildings Library at `Buildings/Resources/weatherdata/`.

## Sources

**Case inputs.** Standard 140-2023 Section 7, as encoded in the Modelica Buildings Library's validation models (`Buildings.ThermalZones.Detailed.Validation.BESTEST`, BSD-3). The standard's own files on data.ashrae.org are blocked from the build machine. Only values were taken from that library, no code.

**Reference results.** `reference.json`, from `Std140_TF_Results.xlsx` and Addendum b Tables A3-1 to A3-4, as listed in the same library's User's Guide. Two printing errors are corrected in `reference.json`:
- 910 cooling limits are printed swapped.
- `Case660.mo` gives 4.68 as the heating lower limit, where the User's Guide table gives 2.68.

The acceptance limits do not always contain every reference program; the User's Guide marks those cells red. They are used as printed.

The program columns are the six programs of the standard. The library's own result (MBL) is kept apart, under `mbl`.

Before release, check `reference.json` against the standard's own spreadsheet.

## How Noor builds the cases

**Geometry**
- The room is 8 × 6 × 2.7 m, made by `makeRooms` from a closed box.
- Windows are glass panes 5 cm outside the wall, placed on it by `makeRooms`.
- Shading is overhangs and fins, as shade objects.
- Volume, face areas, glass area and shade area are tested.

**Constructions and floor**
- Constructions are the standard's layers. Solar absorptance is 0.6 and long-wave absorptance 0.9 on both faces.
- Floor insulation is massless (new `noMass` layer, EnergyPlus `Material:NoMass`).
- The floor is raised over outside air, with no sun and no wind.

**Windows**
- Windows are the standard's glass layers (`WindowMaterial:Glazing`, spectral averages, and `WindowMaterial:Gas`), as Noor now writes every glazing defined by its panes (all built-in glazings):
  - 600: two 3.048 mm clear panes (τsol 0.834, ρsol 0.075, εIR 0.84, k 1.0) and 12 mm air;
  - 660: 3.18 mm low-e outside (τsol 0.452, ρsol 0.359/0.397, εIR 0.84/0.047), 12 mm argon, clear inside;
  - 670: one clear pane.
- The standard gives no visible properties; they are set equal to the solar ones (no effect on the loads).
- U, SHGC and VT shown for these glazings are EnergyPlus's own Envelope Summary values for the layers:

| Glazing | U (W/m²K) | SHGC | VT |
|---|---|---|---|
| Glass 600 | 2.74 | 0.760 | 0.70 |
| Glass 660 | 1.38 | 0.438 | 0.39 |
| Glass 670 | 5.904 | 0.859 | 0.834 |

- With `NOOR_BESTEST_OUT` set, the test also writes 600, 660, 670 and 900 with the simple glazing model from these U, SHGC and VT (`<case>-simple`), for comparison. Noor uses the simple model only for a custom glazing given just U, SHGC and VT.

**Loads and controls**
- Internal gains: 200 W, 60 % radiant (new `radiantFraction` on equipment).
- Infiltration: 0.5 ACH (Section 5.2.1.6). EnergyPlus's exterior area includes the raised floor.
  - Section 5.2.1.6.1 asks for 0.414 ACH only from programs that do not correct air density for altitude. EnergyPlus does: it turns the volume flow into mass with the weather file's barometric pressure (83.7 kPa in Denver). Checked in the run: EnergyPlus reports 0.0183 kg/s of infiltration air for 0.5 ACH, about 83 % of what the same volume of sea-level air would weigh (0.022 kg/s).
- Thermostat: 20 °C heating and 27 °C cooling.
  - 640/940 set back to 10 °C from 23:00 and ramp linearly back to 20 °C between 07:00 and 08:00. This uses 10-minute day schedules (new: a day may hold 48, 96 or 144 values).
  - 685/695/985/995 hold 19.9/20.1 °C.
- Ideal loads with no limits. The sensible heating and cooling outputs are what the standard reports.

**Site**
- Terrain is "Country" (open flat site; new `terrain` option on `writeIdf`).

## Result (EnergyPlus 25.2, 2026-12-11, after the case 900 fix)

**Acceptance limits:** all 42 annual heating and cooling loads are inside the limits (21 cases with heating or cooling; every case of the 600 and 900 series; the in-depth diagnostic cases 195-440 and 800-810 are not built). 900 cooling is 2.527 MWh (limits 2.35-2.60). EnergyPlus reports 0 severe errors in every case; the 4 warnings per case are psychrometric warnings on Denver's dry, low-pressure air.

**Against the six reference programs and EnergyPlus's own Standard 140 result**

| Quantity | Inside the programs' range | Noor - EnergyPlus |
|---|---|---|
| Annual heating | 21 of 21 | -4.0 % to +4.5 % (most within ±1 %) |
| Annual cooling | 19 of 21 | -1.0 % to +1.5 % |
| Peak heating | 21 of 21 | -0.5 % to +1.8 % |
| Peak cooling | 13 of 21 | +0.3 % to +20 % (high-mass 900/910/940 +11 % to +20 %; low mass within +2.1 %) |
| Free-floating minimum, mean | 10 of 10 | minimum within 0.2 °C |
| Free-floating maximum | 6 of 6 | +0.2 to +2.7 °C (low mass highest) |

**What was wrong before (case 900 cooling 2.757 MWh, outside the limits; Noor ran warm in every case)**
1. **Infiltration was cut twice for altitude.** The cases used 0.414 ACH (and a 1409 m³/h night fan), the sea-level-program inputs that Modelica Buildings needs with its sea-level air. EnergyPlus already uses Denver's pressure, so the air exchange was 82.8 % of the standard's (0.414/0.5). Fixed: 0.5 ACH and 1700 m³/h (Table 5-160, programs that correct for altitude). Annual heating moved from -5..-14 % to within a few % of EnergyPlus; 900 cooling to 2.651 MWh.
2. **Simple glazing runs warm.** EnergyPlus's simple glazing model, given the U, SHGC and VT of the same glass, gives 2-6.5 % more cooling than the layers (900: 2.651 against 2.527 MWh). Noor now gives EnergyPlus the layers of every glazing defined by its panes. This changes the app's results too, not only BESTEST.

Nothing was tuned: inside convection stays TARP (EnergyPlus's adaptive algorithm moves 900 cooling to 2.32 MWh, below the limits), outside DOE-2, solar distribution full exterior.

**Open:** peak hourly cooling in the shaded and unshaded high-mass cases is 11-20 % above EnergyPlus's own result (annual within 1.5 %). Not an acceptance criterion; the cause is not yet found. The low-mass free-floating maxima are 2.3-2.7 °C above EnergyPlus.

**Terrain matters**
- Noor's default terrain is "City", as in Honeybee.
- In the BESTEST box, "City" cuts the wind at the walls about 3×. It raised cooling by up to 10 % compared with "Country" (open site, used here) in the earlier runs.
- Terrain must be a site setting the user can see.

**Night ventilation (650, 950 and their free-floating versions)** run with Noor's ventilation fan (`Program.ventilationFan`, EnergyPlus ZoneVentilation:DesignFlowRate, intake, no fan heat): 1700 m³/h from 18:00 to 07:00, heating off, cooling to 27 °C from 07:00 to 18:00 only. Both annual cooling loads are inside the limits (650 +0.7 %, 950 +1.3 % against EnergyPlus).

**Sunspace (960)** is two rooms made by `makeRooms` from two touching boxes: the 600 back zone (no windows, 200 W, 20/27 °C) and an unconditioned 8 × 2 × 2.7 m sunspace south of it (900 walls and floor, 600 roof, the two south windows, no gains). The 21.6 m² common wall (200 mm concrete, k 0.51) is matched as an inter-zone surface pair; each zone has its own program, construction set and 0.5 ACH. Back-zone heating is 2.810 MWh (limits 2.00-3.40, EnergyPlus 2.689, +4.5 %) and cooling 0.911 MWh (0.62-1.81, EnergyPlus 0.907).

## Results: Noor against the reference (`-simple` rows: simple glazing model, for comparison only)

| Case | Quantity | Noor | Acceptance limits | In limits | Reference programs | In range | EnergyPlus ref | Noor - E+ |
|---|---|---|---|---|---|---|---|---|
| 600 | heat MWh | 4.328 | 3.75-4.98 | yes | 3.993-4.504 | yes | 4.324 | +0.004 (+0.1 %) |
| 600 | cool MWh | 6.053 | 5.00-6.83 | yes | 5.432-6.162 | yes | 6.027 | +0.026 (+0.4 %) |
| 600 | peakHeat kW | 3.203 |  |  | 3.020-3.359 | yes | 3.204 | -0.001 (-0.0 %) |
| 600 | peakCool kW | 6.445 |  |  | 5.422-6.481 | yes | 6.352 | +0.093 (+1.5 %) |
| 600 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 600-simple | heat MWh | 4.267 | 3.75-4.98 | yes | 3.993-4.504 | yes | 4.324 | -0.057 (-1.3 %) |
| 600-simple | cool MWh | 6.205 | 5.00-6.83 | yes | 5.432-6.162 | no | 6.027 | +0.178 (+3.0 %) |
| 600-simple | peakHeat kW | 3.205 |  |  | 3.020-3.359 | yes | 3.204 | +0.001 (+0.0 %) |
| 600-simple | peakCool kW | 6.535 |  |  | 5.422-6.481 | no | 6.352 | +0.183 (+2.9 %) |
| 600-simple | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 610 | heat MWh | 4.380 | 3.61-5.27 | yes | 4.066-4.592 | yes | 4.375 | +0.005 (+0.1 %) |
| 610 | cool MWh | 4.331 | 2.74-6.03 | yes | 4.117-4.382 | yes | 4.333 | -0.002 (-0.0 %) |
| 610 | peakHeat kW | 3.191 |  |  | 3.021-3.360 | yes | 3.192 | -0.001 (-0.0 %) |
| 610 | peakCool kW | 6.265 |  |  | 5.331-6.432 | yes | 6.135 | +0.130 (+2.1 %) |
| 610 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 620 | heat MWh | 4.472 | 3.67-5.38 | yes | 4.094-4.719 | yes | 4.485 | -0.013 (-0.3 %) |
| 620 | cool MWh | 4.102 | 2.76-5.19 | yes | 3.841-4.404 | yes | 4.060 | +0.042 (+1.0 %) |
| 620 | peakHeat kW | 3.228 |  |  | 3.038-3.385 | yes | 3.229 | -0.001 (-0.0 %) |
| 620 | peakCool kW | 4.823 |  |  | 3.955-4.797 | no | 4.797 | +0.026 (+0.5 %) |
| 620 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 630 | heat MWh | 4.768 | 3.69-6.12 | yes | 4.356-5.139 | yes | 4.784 | -0.016 (-0.3 %) |
| 630 | cool MWh | 2.868 | 1.08-4.42 | yes | 2.573-3.074 | yes | 2.836 | +0.032 (+1.1 %) |
| 630 | peakHeat kW | 3.206 |  |  | 3.039-3.388 | yes | 3.207 | -0.001 (-0.0 %) |
| 630 | peakCool kW | 4.254 |  |  | 3.526-4.212 | no | 4.212 | +0.042 (+1.0 %) |
| 630 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 640 | heat MWh | 2.680 | 1.58-3.76 | yes | 2.403-2.682 | yes | 2.662 | +0.018 (+0.7 %) |
| 640 | cool MWh | 5.794 | 4.44-6.86 | yes | 5.237-5.893 | yes | 5.763 | +0.031 (+0.5 %) |
| 640 | peakHeat kW | 4.641 |  |  | 4.039-4.658 | yes | 4.559 | +0.082 (+1.8 %) |
| 640 | peakCool kW | 6.395 |  |  | 5.365-6.429 | yes | 6.297 | +0.098 (+1.6 %) |
| 640 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 650 | heat MWh | 0.000 | 0.00-0.00 | yes | 0.000-0.000 | yes | 0.000 | +0.00 |
| 650 | cool MWh | 4.850 | 3.46-5.88 | yes | 4.186-4.945 | yes | 4.817 | +0.033 (+0.7 %) |
| 650 | peakHeat kW | 0.000 |  |  | 0.000-0.000 | yes | 0.000 | +0.00 |
| 650 | peakCool kW | 6.218 |  |  | 5.045-6.290 | yes | 6.138 | +0.080 (+1.3 %) |
| 650 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 660 | heat MWh | 3.710 | 2.68-4.82 | yes | 3.574-3.821 | yes | 3.707 | +0.003 (+0.1 %) |
| 660 | cool MWh | 3.250 | 1.91-4.33 | yes | 2.966-3.340 | yes | 3.232 | +0.018 (+0.5 %) |
| 660 | peakHeat kW | 2.830 |  |  | 2.620-2.955 | yes | 2.831 | -0.001 (-0.0 %) |
| 660 | peakCool kW | 3.781 |  |  | 3.343-3.933 | yes | 3.770 | +0.011 (+0.3 %) |
| 660 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 660-simple | heat MWh | 3.758 | 2.68-4.82 | yes | 3.574-3.821 | yes | 3.707 | +0.051 (+1.4 %) |
| 660-simple | cool MWh | 3.355 | 1.91-4.33 | yes | 2.966-3.340 | no | 3.232 | +0.123 (+3.8 %) |
| 660-simple | peakHeat kW | 2.847 |  |  | 2.620-2.955 | yes | 2.831 | +0.016 (+0.6 %) |
| 660-simple | peakCool kW | 3.872 |  |  | 3.343-3.933 | yes | 3.770 | +0.102 (+2.7 %) |
| 660-simple | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 670 | heat MWh | 5.618 | 4.00-7.96 | yes | 5.300-6.140 | yes | 5.616 | +0.002 (+0.0 %) |
| 670 | cool MWh | 6.656 | 5.05-7.67 | yes | 5.954-6.623 | no | 6.623 | +0.033 (+0.5 %) |
| 670 | peakHeat kW | 3.854 |  |  | 3.655-4.221 | yes | 3.854 | -0.000 (-0.0 %) |
| 670 | peakCool kW | 6.904 |  |  | 5.839-6.925 | yes | 6.806 | +0.098 (+1.4 %) |
| 670 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 670-simple | heat MWh | 5.597 | 4.00-7.96 | yes | 5.300-6.140 | yes | 5.616 | -0.019 (-0.3 %) |
| 670-simple | cool MWh | 6.771 | 5.05-7.67 | yes | 5.954-6.623 | no | 6.623 | +0.148 (+2.2 %) |
| 670-simple | peakHeat kW | 3.851 |  |  | 3.655-4.221 | yes | 3.854 | -0.003 (-0.1 %) |
| 670-simple | peakCool kW | 6.982 |  |  | 5.839-6.925 | no | 6.806 | +0.176 (+2.6 %) |
| 670-simple | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 680 | heat MWh | 2.182 | 1.21-3.08 | yes | 1.732-2.286 | yes | 2.180 | +0.002 (+0.1 %) |
| 680 | cool MWh | 6.451 | 5.13-7.70 | yes | 5.932-6.529 | yes | 6.444 | +0.007 (+0.1 %) |
| 680 | peakHeat kW | 2.052 |  |  | 1.778-2.126 | yes | 2.052 | +0.000 (+0.0 %) |
| 680 | peakCool kW | 6.865 |  |  | 5.761-7.051 | yes | 6.770 | +0.095 (+1.4 %) |
| 680 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 685 | heat MWh | 4.815 | 4.08-5.75 | yes | 4.532-5.042 | yes | 4.877 | -0.062 (-1.3 %) |
| 685 | cool MWh | 9.074 | 7.70-10.14 | yes | 8.238-9.130 | yes | 9.119 | -0.045 (-0.5 %) |
| 685 | peakHeat kW | 3.212 |  |  | 3.032-3.374 | yes | 3.223 | -0.011 (-0.3 %) |
| 685 | peakCool kW | 7.187 |  |  | 6.071-7.159 | no | 7.107 | +0.080 (+1.1 %) |
| 685 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 695 | heat MWh | 2.753 | 1.70-3.81 | yes | 2.385-2.892 | yes | 2.802 | -0.049 (-1.8 %) |
| 695 | cool MWh | 9.113 | 7.49-10.58 | yes | 8.386-9.172 | yes | 9.172 | -0.059 (-0.6 %) |
| 695 | peakHeat kW | 2.062 |  |  | 1.795-2.138 | yes | 2.072 | -0.010 (-0.5 %) |
| 695 | peakCool kW | 7.419 |  |  | 6.232-7.541 | yes | 7.334 | +0.085 (+1.2 %) |
| 695 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 900 | heat MWh | 1.674 | 1.04-2.28 | yes | 1.379-1.814 | yes | 1.664 | +0.010 (+0.6 %) |
| 900 | cool MWh | 2.527 | 2.35-2.60 | yes | 2.267-2.714 | yes | 2.489 | +0.038 (+1.5 %) |
| 900 | peakHeat kW | 2.691 |  |  | 2.443-2.778 | yes | 2.687 | +0.004 (+0.2 %) |
| 900 | peakCool kW | 3.378 |  |  | 2.556-3.376 | no | 3.040 | +0.338 (+11.1 %) |
| 900 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 900-simple | heat MWh | 1.613 | 1.04-2.28 | yes | 1.379-1.814 | yes | 1.664 | -0.051 (-3.0 %) |
| 900-simple | cool MWh | 2.651 | 2.35-2.60 | **NO** | 2.267-2.714 | yes | 2.489 | +0.162 (+6.5 %) |
| 900-simple | peakHeat kW | 2.687 |  |  | 2.443-2.778 | yes | 2.687 | +0.000 (+0.0 %) |
| 900-simple | peakCool kW | 3.447 |  |  | 2.556-3.376 | no | 3.040 | +0.407 (+13.4 %) |
| 900-simple | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 910 | heat MWh | 1.969 | 1.56-2.30 | yes | 1.648-2.163 | yes | 1.956 | +0.013 (+0.7 %) |
| 910 | cool MWh | 1.397 | 0.86-2.00 | yes | 1.191-1.490 | yes | 1.383 | +0.014 (+1.0 %) |
| 910 | peakHeat kW | 2.707 |  |  | 2.469-2.799 | yes | 2.699 | +0.008 (+0.3 %) |
| 910 | peakCool kW | 2.667 |  |  | 2.081-2.722 | yes | 2.222 | +0.445 (+20.0 %) |
| 910 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 920 | heat MWh | 3.316 | 2.55-4.20 | yes | 2.956-3.607 | yes | 3.337 | -0.021 (-0.6 %) |
| 920 | cool MWh | 2.759 | 2.43-3.08 | yes | 2.549-3.128 | yes | 2.731 | +0.028 (+1.0 %) |
| 920 | peakHeat kW | 2.769 |  |  | 2.512-2.895 | yes | 2.770 | -0.001 (-0.0 %) |
| 920 | peakCool kW | 3.269 |  |  | 2.710-3.481 | yes | 3.260 | +0.009 (+0.3 %) |
| 920 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 930 | heat MWh | 3.973 | 2.75-5.35 | yes | 3.524-4.384 | yes | 3.994 | -0.021 (-0.5 %) |
| 930 | cool MWh | 1.942 | 1.24-2.64 | yes | 1.654-2.161 | yes | 1.919 | +0.023 (+1.2 %) |
| 930 | peakHeat kW | 2.784 |  |  | 2.537-2.968 | yes | 2.785 | -0.001 (-0.0 %) |
| 930 | peakCool kW | 2.793 |  |  | 2.335-3.052 | yes | 2.782 | +0.011 (+0.4 %) |
| 930 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 940 | heat MWh | 1.076 | 0.22-1.91 | yes | 0.863-1.389 | yes | 1.067 | +0.009 (+0.8 %) |
| 940 | cool MWh | 2.461 | 2.24-3.14 | yes | 2.203-2.613 | yes | 2.424 | +0.037 (+1.5 %) |
| 940 | peakHeat kW | 3.159 |  |  | 3.052-3.882 | yes | 3.143 | +0.016 (+0.5 %) |
| 940 | peakCool kW | 3.377 |  |  | 2.556-3.376 | no | 3.040 | +0.337 (+11.1 %) |
| 940 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 950 | heat MWh | 0.000 | 0.00-0.00 | yes | 0.000-0.000 | yes | 0.000 | +0.00 |
| 950 | cool MWh | 0.716 | 0.43-1.52 | yes | 0.586-0.707 | no | 0.707 | +0.009 (+1.3 %) |
| 950 | peakHeat kW | 0.000 |  |  | 0.000-0.000 | yes | 0.000 | +0.00 |
| 950 | peakCool kW | 2.433 |  |  | 2.054-2.388 | no | 2.388 | +0.045 (+1.9 %) |
| 950 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 960 | heat MWh | 2.810 | 2.00-3.40 | yes | 2.522-2.860 | yes | 2.689 | +0.121 (+4.5 %) |
| 960 | cool MWh | 0.911 | 0.62-1.81 | yes | 0.789-0.950 | yes | 0.907 | +0.004 (+0.4 %) |
| 960 | peakHeat kW | 2.269 |  |  | 2.085-2.300 | yes | 2.259 | +0.010 (+0.4 %) |
| 960 | peakCool kW | 1.484 |  |  | 1.338-1.480 | no | 1.480 | +0.004 (+0.3 %) |
| 960 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 980 | heat MWh | 0.416 | -0.61-1.28 | yes | 0.246-0.720 | yes | 0.411 | +0.005 (+1.1 %) |
| 980 | cool MWh | 3.731 | 3.52-4.49 | yes | 3.501-3.995 | yes | 3.712 | +0.019 (+0.5 %) |
| 980 | peakHeat kW | 1.554 |  |  | 1.254-1.693 | yes | 1.538 | +0.016 (+1.0 %) |
| 980 | peakCool kW | 3.585 |  |  | 2.930-3.668 | yes | 3.450 | +0.135 (+3.9 %) |
| 980 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 985 | heat MWh | 2.317 | 1.68-3.09 | yes | 2.120-2.801 | yes | 2.369 | -0.052 (-2.2 %) |
| 985 | cool MWh | 6.307 | 5.95-7.26 | yes | 5.880-7.273 | yes | 6.359 | -0.052 (-0.8 %) |
| 985 | peakHeat kW | 2.688 |  |  | 2.452-2.785 | yes | 2.695 | -0.007 (-0.2 %) |
| 985 | peakCool kW | 4.219 |  |  | 3.208-4.225 | yes | 3.915 | +0.304 (+7.8 %) |
| 985 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 995 | heat MWh | 0.966 | -0.15-2.02 | yes | 0.755-1.330 | yes | 1.006 | -0.040 (-4.0 %) |
| 995 | cool MWh | 7.134 | 6.58-8.41 | yes | 6.771-7.482 | yes | 7.203 | -0.069 (-1.0 %) |
| 995 | peakHeat kW | 1.620 |  |  | 1.370-1.711 | yes | 1.622 | -0.002 (-0.1 %) |
| 995 | peakCool kW | 4.229 |  |  | 3.315-4.224 | no | 4.177 | +0.052 (+1.2 %) |
| 995 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 600FF | minT °C | -12.578 |  |  | -13.800--9.900 | yes | -12.600 | +0.02 |
| 600FF | maxT °C | 66.228 |  |  | 62.400-68.400 | yes | 63.800 | +2.43 |
| 600FF | meanT °C | 24.976 |  |  | 24.300-26.100 | yes |  |  |
| 600FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 650FF | minT °C | -17.072 |  |  | -17.800--16.700 | yes | -17.100 | +0.03 |
| 650FF | maxT °C | 64.758 |  |  | 61.100-66.800 | yes | 62.500 | +2.26 |
| 650FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 680FF | minT °C | -7.106 |  |  | -8.100--5.700 | yes | -7.100 | -0.01 |
| 680FF | maxT °C | 72.751 |  |  | 69.800-78.500 | yes | 70.100 | +2.65 |
| 680FF | meanT °C | 30.999 |  |  | 30.200-33.300 | yes |  |  |
| 680FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 900FF | minT °C | 1.022 |  |  | 0.600-2.200 | yes | 1.200 | -0.18 |
| 900FF | maxT °C | 44.896 |  |  | 43.300-46.000 | yes | 44.300 | +0.60 |
| 900FF | meanT °C | 25.153 |  |  | 24.500-25.700 | yes |  |  |
| 900FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 950FF | minT °C | -12.829 |  |  | -13.400--12.500 | yes | -12.800 | -0.03 |
| 950FF | maxT °C | 36.936 |  |  | 36.100-37.100 | yes | 36.700 | +0.24 |
| 950FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 980FF | minT °C | 9.990 |  |  | 7.300-12.500 | yes | 9.900 | +0.09 |
| 980FF | maxT °C | 50.224 |  |  | 48.500-52.800 | yes | 49.600 | +0.62 |
| 980FF | meanT °C | 31.166 |  |  | 30.500-33.300 | yes |  |  |
| 980FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
