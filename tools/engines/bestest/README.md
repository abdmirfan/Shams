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
- Windows use the EnergyPlus simple glazing model, as every Noor window does.
- U, SHGC and VT are EnergyPlus's own Envelope Summary values for the standard's detailed glass layers:

| Glazing | U (W/m²K) | SHGC | VT |
|---|---|---|---|
| Glass 600 | 2.74 | 0.760 | 0.70 |
| Glass 660 | 1.38 | 0.438 | 0.39 |
| Glass 670 | 5.904 | 0.859 | 0.834 |

- With `NOOR_BESTEST_OUT` set, the test also writes cases 600, 660 and 670 with the detailed layers (`<case>-detailed`), for comparison.

**Loads and controls**
- Internal gains: 200 W, 60 % radiant (new `radiantFraction` on equipment).
- Infiltration: 0.414 ACH. EnergyPlus's exterior area includes the raised floor.
- Thermostat: 20 °C heating and 27 °C cooling.
  - 640/940 set back to 10 °C from 23:00 and ramp linearly back to 20 °C between 07:00 and 08:00. This uses 10-minute day schedules (new: a day may hold 48, 96 or 144 values).
  - 685/695/985/995 hold 19.9/20.1 °C.
- Ideal loads with no limits. The sensible heating and cooling outputs are what the standard reports.

**Site**
- Terrain is "Country" (open flat site; new `terrain` option on `writeIdf`).

## Result (EnergyPlus 25.2, 2026-12-11)

**Acceptance limits**
- 41 of the 42 annual heating and cooling loads are inside the acceptance limits (21 cases with heating or cooling; every case of the 600 and 900 series now runs; the in-depth diagnostic cases 195-440 and 800-810 are not built).
- 900 cooling is outside: 2.757 MWh against the limits of 2.35-2.60. It is also above all six programs (2.27-2.71) and 10.8 % above EnergyPlus's own result.
- EnergyPlus reports 0 severe errors in every case. The 4 warnings per case are psychrometric warnings on Denver's dry, low-pressure air; they appear in the free-floating cases too.

**Against the six reference programs and EnergyPlus's own Standard 140 result**

| Quantity | Inside the programs' range | Noor - EnergyPlus |
|---|---|---|
| Annual heating | 17 of 21 | -5 % to -14 %; -23 % and -27 % in 995/980 (loads under 1 MWh) |
| Annual cooling | 6 of 21 | +1 % to +13 % (650 +4.5 %, 950 +11.9 %, 960 +10.2 %) |
| Peak heating | 20 of 21 | -0.3 % to -10 % |
| Peak cooling | 10 of 21 | -1 % to +23 % (shaded high-mass 910 highest) |
| Free-floating maximum | 1 of 6 | +1.0 to +7.3 °C |
| Free-floating minimum and mean | 7 of 10 | within 1.7 °C |

The setback cases now match: with the morning ramp, peak heating is 4.54 kW in 640 (EnergyPlus 4.56) and 3.00 kW in 940 (EnergyPlus 3.14).

**The bias: Noor runs warm.** Heating is lower, and cooling and peak temperatures are higher. The effect is strongest in the high-mass cases.
- An independent review found no input error behind it (`reviews/review-bestest.md` in project files).
- Glazing explains part of it. With the standard's detailed glass layers instead of simple glazing:
  - 600 cooling is +1.8 % against EnergyPlus (simple glazing: +4.3 %);
  - 660 cooling is +2.7 % (simple: +5.9 %);
  - 670 cooling is +1.6 % (simple: +3.4 %);
  - heating moves by under 1.5 %.
- The rest depends on modelling choices that each move the results by 5-10 %:
  - inside convection (TARP; EnergyPlus's adaptive algorithm brings 900 cooling to 2.54 MWh);
  - outside convection (DOE-2);
  - terrain.
- Which settings EnergyPlus's own Standard 140 run used is not known here. Noor is not tuned to the reference: the settings above are Noor's defaults, except terrain.

**Terrain matters**
- Noor's default terrain is "City", as in Honeybee.
- In the BESTEST box, "City" cuts the wind at the walls about 3×. It raises cooling by up to 10 % compared with "Country" (open site, used here), and moves cooling out of the limits in 4 cases.
- Terrain must be a site setting the user can see.

**Night ventilation (650, 950 and their free-floating versions)** run with Noor's ventilation fan (`Program.ventilationFan`, EnergyPlus ZoneVentilation:DesignFlowRate, intake, no fan heat): 1409 m³/h from 18:00 to 07:00 (1700 standard m³/h after the same altitude adjustment as the infiltration; Modelica Buildings Case650, 2022 revision), heating off, cooling to 27 °C from 07:00 to 18:00 only. Both annual cooling loads are inside the limits, with the same warm bias as the other cases.

**Sunspace (960)** is two rooms made by `makeRooms` from two touching boxes: the 600 back zone (no windows, 200 W, 20/27 °C) and an unconditioned 8 × 2 × 2.7 m sunspace south of it (900 walls and floor, 600 roof, the two south windows, no gains). The 21.6 m² common wall (200 mm concrete, k 0.51) is matched as an inter-zone surface pair; each zone has its own program, construction set and 0.414 ACH. Back-zone heating is 2.451 MWh (limits 2.00-3.40, EnergyPlus 2.689) and cooling 0.999 MWh (0.62-1.81, EnergyPlus 0.907): both in limits, with the same warm bias.

## Results: Noor (simple glazing) against the reference

| Case | Quantity | Noor | Acceptance limits | In limits | Reference programs | In range | EnergyPlus ref | Noor - E+ |
|---|---|---|---|---|---|---|---|---|
| 600 | heat MWh | 4.030 | 3.75-4.98 | yes | 3.993-4.504 | yes | 4.324 | -0.294 (-6.8 %) |
| 600 | cool MWh | 6.288 | 5.00-6.83 | yes | 5.432-6.162 | no | 6.027 | +0.261 (+4.3 %) |
| 600 | peakHeat kW | 3.064 |  |  | 3.020-3.359 | yes | 3.204 | -0.140 (-4.4 %) |
| 600 | peakCool kW | 6.570 |  |  | 5.422-6.481 | no | 6.352 | +0.218 (+3.4 %) |
| 600 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 610 | heat MWh | 4.078 | 3.61-5.27 | yes | 4.066-4.592 | yes | 4.375 | -0.297 (-6.8 %) |
| 610 | cool MWh | 4.515 | 2.74-6.03 | yes | 4.117-4.382 | no | 4.333 | +0.182 (+4.2 %) |
| 610 | peakHeat kW | 3.050 |  |  | 3.021-3.360 | yes | 3.192 | -0.142 (-4.4 %) |
| 610 | peakCool kW | 6.375 |  |  | 5.331-6.432 | yes | 6.135 | +0.240 (+3.9 %) |
| 610 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 620 | heat MWh | 4.158 | 3.67-5.38 | yes | 4.094-4.719 | yes | 4.485 | -0.327 (-7.3 %) |
| 620 | cool MWh | 4.251 | 2.76-5.19 | yes | 3.841-4.404 | yes | 4.060 | +0.191 (+4.7 %) |
| 620 | peakHeat kW | 3.091 |  |  | 3.038-3.385 | yes | 3.229 | -0.138 (-4.3 %) |
| 620 | peakCool kW | 4.787 |  |  | 3.955-4.797 | yes | 4.797 | -0.010 (-0.2 %) |
| 620 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 630 | heat MWh | 4.439 | 3.69-6.12 | yes | 4.356-5.139 | yes | 4.784 | -0.345 (-7.2 %) |
| 630 | cool MWh | 2.957 | 1.08-4.42 | yes | 2.573-3.074 | yes | 2.836 | +0.121 (+4.3 %) |
| 630 | peakHeat kW | 3.068 |  |  | 3.039-3.388 | yes | 3.207 | -0.139 (-4.3 %) |
| 630 | peakCool kW | 4.207 |  |  | 3.526-4.212 | yes | 4.212 | -0.005 (-0.1 %) |
| 630 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 640 | heat MWh | 2.482 | 1.58-3.76 | yes | 2.403-2.682 | yes | 2.662 | -0.180 (-6.8 %) |
| 640 | cool MWh | 6.022 | 4.44-6.86 | yes | 5.237-5.893 | no | 5.763 | +0.259 (+4.5 %) |
| 640 | peakHeat kW | 4.543 |  |  | 4.039-4.658 | yes | 4.559 | -0.016 (-0.3 %) |
| 640 | peakCool kW | 6.520 |  |  | 5.365-6.429 | no | 6.297 | +0.223 (+3.5 %) |
| 640 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 650 | heat MWh | 0.000 | 0.00-0.00 | yes | 0.000-0.000 | yes | 0.000 | +0.00 |
| 650 | cool MWh | 5.031 | 3.46-5.88 | yes | 4.186-4.945 | no | 4.817 | +0.214 (+4.5 %) |
| 650 | peakHeat kW | 0.000 |  |  | 0.000-0.000 | yes | 0.000 | +0.00 |
| 650 | peakCool kW | 6.310 |  |  | 5.045-6.290 | no | 6.138 | +0.172 (+2.8 %) |
| 650 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 660 | heat MWh | 3.514 | 2.68-4.82 | yes | 3.574-3.821 | no | 3.707 | -0.193 (-5.2 %) |
| 660 | cool MWh | 3.424 | 1.91-4.33 | yes | 2.966-3.340 | no | 3.232 | +0.192 (+5.9 %) |
| 660 | peakHeat kW | 2.705 |  |  | 2.620-2.955 | yes | 2.831 | -0.126 (-4.4 %) |
| 660 | peakCool kW | 3.872 |  |  | 3.343-3.933 | yes | 3.770 | +0.102 (+2.7 %) |
| 660 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 670 | heat MWh | 5.353 | 4.00-7.96 | yes | 5.300-6.140 | yes | 5.616 | -0.263 (-4.7 %) |
| 670 | cool MWh | 6.847 | 5.05-7.67 | yes | 5.954-6.623 | no | 6.623 | +0.224 (+3.4 %) |
| 670 | peakHeat kW | 3.724 |  |  | 3.655-4.221 | yes | 3.854 | -0.130 (-3.4 %) |
| 670 | peakCool kW | 7.012 |  |  | 5.839-6.925 | no | 6.806 | +0.206 (+3.0 %) |
| 670 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 680 | heat MWh | 1.905 | 1.21-3.08 | yes | 1.732-2.286 | yes | 2.180 | -0.275 (-12.6 %) |
| 680 | cool MWh | 6.745 | 5.13-7.70 | yes | 5.932-6.529 | no | 6.444 | +0.301 (+4.7 %) |
| 680 | peakHeat kW | 1.927 |  |  | 1.778-2.126 | yes | 2.052 | -0.125 (-6.1 %) |
| 680 | peakCool kW | 6.996 |  |  | 5.761-7.051 | yes | 6.770 | +0.226 (+3.3 %) |
| 680 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 685 | heat MWh | 4.522 | 4.08-5.75 | yes | 4.532-5.042 | no | 4.877 | -0.355 (-7.3 %) |
| 685 | cool MWh | 9.216 | 7.70-10.14 | yes | 8.238-9.130 | no | 9.119 | +0.097 (+1.1 %) |
| 685 | peakHeat kW | 3.075 |  |  | 3.032-3.374 | yes | 3.223 | -0.148 (-4.6 %) |
| 685 | peakCool kW | 7.259 |  |  | 6.071-7.159 | no | 7.107 | +0.152 (+2.1 %) |
| 685 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 695 | heat MWh | 2.474 | 1.70-3.81 | yes | 2.385-2.892 | yes | 2.802 | -0.328 (-11.7 %) |
| 695 | cool MWh | 9.285 | 7.49-10.58 | yes | 8.386-9.172 | no | 9.172 | +0.113 (+1.2 %) |
| 695 | peakHeat kW | 1.924 |  |  | 1.795-2.138 | yes | 2.072 | -0.148 (-7.1 %) |
| 695 | peakCool kW | 7.495 |  |  | 6.232-7.541 | yes | 7.334 | +0.161 (+2.2 %) |
| 695 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 900 | heat MWh | 1.427 | 1.04-2.28 | yes | 1.379-1.814 | yes | 1.664 | -0.237 (-14.3 %) |
| 900 | cool MWh | 2.757 | 2.35-2.60 | **NO** | 2.267-2.714 | no | 2.489 | +0.268 (+10.8 %) |
| 900 | peakHeat kW | 2.562 |  |  | 2.443-2.778 | yes | 2.687 | -0.125 (-4.7 %) |
| 900 | peakCool kW | 3.460 |  |  | 2.556-3.376 | no | 3.040 | +0.420 (+13.8 %) |
| 900 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 910 | heat MWh | 1.695 | 1.56-2.30 | yes | 1.648-2.163 | yes | 1.956 | -0.261 (-13.4 %) |
| 910 | cool MWh | 1.543 | 0.86-2.00 | yes | 1.191-1.490 | no | 1.383 | +0.160 (+11.6 %) |
| 910 | peakHeat kW | 2.577 |  |  | 2.469-2.799 | yes | 2.699 | -0.122 (-4.5 %) |
| 910 | peakCool kW | 2.739 |  |  | 2.081-2.722 | no | 2.222 | +0.517 (+23.3 %) |
| 910 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 920 | heat MWh | 2.996 | 2.55-4.20 | yes | 2.956-3.607 | yes | 3.337 | -0.341 (-10.2 %) |
| 920 | cool MWh | 2.898 | 2.43-3.08 | yes | 2.549-3.128 | yes | 2.731 | +0.167 (+6.1 %) |
| 920 | peakHeat kW | 2.642 |  |  | 2.512-2.895 | yes | 2.770 | -0.128 (-4.6 %) |
| 920 | peakCool kW | 3.238 |  |  | 2.710-3.481 | yes | 3.260 | -0.022 (-0.7 %) |
| 920 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 930 | heat MWh | 3.643 | 2.75-5.35 | yes | 3.524-4.384 | yes | 3.994 | -0.351 (-8.8 %) |
| 930 | cool MWh | 2.040 | 1.24-2.64 | yes | 1.654-2.161 | yes | 1.919 | +0.121 (+6.3 %) |
| 930 | peakHeat kW | 2.657 |  |  | 2.537-2.968 | yes | 2.785 | -0.128 (-4.6 %) |
| 930 | peakCool kW | 2.754 |  |  | 2.335-3.052 | yes | 2.782 | -0.028 (-1.0 %) |
| 930 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 940 | heat MWh | 0.910 | 0.22-1.91 | yes | 0.863-1.389 | yes | 1.067 | -0.157 (-14.7 %) |
| 940 | cool MWh | 2.687 | 2.24-3.14 | yes | 2.203-2.613 | no | 2.424 | +0.263 (+10.9 %) |
| 940 | peakHeat kW | 3.002 |  |  | 3.052-3.882 | no | 3.143 | -0.141 (-4.5 %) |
| 940 | peakCool kW | 3.460 |  |  | 2.556-3.376 | no | 3.040 | +0.420 (+13.8 %) |
| 940 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 950 | heat MWh | 0.000 | 0.00-0.00 | yes | 0.000-0.000 | yes | 0.000 | +0.00 |
| 950 | cool MWh | 0.791 | 0.43-1.52 | yes | 0.586-0.707 | no | 0.707 | +0.084 (+11.9 %) |
| 950 | peakHeat kW | 0.000 |  |  | 0.000-0.000 | yes | 0.000 | +0.00 |
| 950 | peakCool kW | 2.533 |  |  | 2.054-2.388 | no | 2.388 | +0.145 (+6.1 %) |
| 950 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 960 | heat MWh | 2.451 | 2.00-3.40 | yes | 2.522-2.860 | no | 2.689 | -0.238 (-8.8 %) |
| 960 | cool MWh | 0.999 | 0.62-1.81 | yes | 0.789-0.950 | no | 0.907 | +0.092 (+10.2 %) |
| 960 | peakHeat kW | 2.129 |  |  | 2.085-2.300 | yes | 2.259 | -0.130 (-5.8 %) |
| 960 | peakCool kW | 1.469 |  |  | 1.338-1.480 | yes | 1.480 | -0.011 (-0.8 %) |
| 960 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 980 | heat MWh | 0.300 | -0.61-1.28 | yes | 0.246-0.720 | yes | 0.411 | -0.111 (-26.9 %) |
| 980 | cool MWh | 4.188 | 3.52-4.49 | yes | 3.501-3.995 | no | 3.712 | +0.476 (+12.8 %) |
| 980 | peakHeat kW | 1.388 |  |  | 1.254-1.693 | yes | 1.538 | -0.150 (-9.8 %) |
| 980 | peakCool kW | 3.657 |  |  | 2.930-3.668 | yes | 3.450 | +0.207 (+6.0 %) |
| 980 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 985 | heat MWh | 2.059 | 1.68-3.09 | yes | 2.120-2.801 | no | 2.369 | -0.310 (-13.1 %) |
| 985 | cool MWh | 6.477 | 5.95-7.26 | yes | 5.880-7.273 | yes | 6.359 | +0.118 (+1.9 %) |
| 985 | peakHeat kW | 2.561 |  |  | 2.452-2.785 | yes | 2.695 | -0.134 (-5.0 %) |
| 985 | peakCool kW | 4.233 |  |  | 3.208-4.225 | no | 3.915 | +0.318 (+8.1 %) |
| 985 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 995 | heat MWh | 0.777 | -0.15-2.02 | yes | 0.755-1.330 | yes | 1.006 | -0.229 (-22.7 %) |
| 995 | cool MWh | 7.395 | 6.58-8.41 | yes | 6.771-7.482 | yes | 7.203 | +0.192 (+2.7 %) |
| 995 | peakHeat kW | 1.487 |  |  | 1.370-1.711 | yes | 1.622 | -0.135 (-8.3 %) |
| 995 | peakCool kW | 4.292 |  |  | 3.315-4.224 | no | 4.177 | +0.115 (+2.8 %) |
| 995 | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 600FF | minT °C | -12.393 |  |  | -13.800--9.900 | yes | -12.600 | +0.21 |
| 600FF | maxT °C | 68.955 |  |  | 62.400-68.400 | no | 63.800 | +5.16 |
| 600FF | meanT °C | 26.011 |  |  | 24.300-26.100 | yes |  |  |
| 600FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 650FF | minT °C | -16.649 |  |  | -17.800--16.700 | no | -17.100 | +0.45 |
| 650FF | maxT °C | 67.201 |  |  | 61.100-66.800 | no | 62.500 | +4.70 |
| 650FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 680FF | minT °C | -6.428 |  |  | -8.100--5.700 | yes | -7.100 | +0.67 |
| 680FF | maxT °C | 77.363 |  |  | 69.800-78.500 | yes | 70.100 | +7.26 |
| 680FF | meanT °C | 33.154 |  |  | 30.200-33.300 | yes |  |  |
| 680FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 900FF | minT °C | 1.812 |  |  | 0.600-2.200 | yes | 1.200 | +0.61 |
| 900FF | maxT °C | 46.214 |  |  | 43.300-46.000 | no | 44.300 | +1.91 |
| 900FF | meanT °C | 26.108 |  |  | 24.500-25.700 | no |  |  |
| 900FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 950FF | minT °C | -12.289 |  |  | -13.400--12.500 | no | -12.800 | +0.51 |
| 950FF | maxT °C | 37.685 |  |  | 36.100-37.100 | no | 36.700 | +0.99 |
| 950FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 980FF | minT °C | 11.590 |  |  | 7.300-12.500 | yes | 9.900 | +1.69 |
| 980FF | maxT °C | 53.006 |  |  | 48.500-52.800 | no | 49.600 | +3.41 |
| 980FF | meanT °C | 33.182 |  |  | 30.500-33.300 | yes |  |  |
| 980FF | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |

Failures (outside the acceptance limits, severe errors or no results; detailed-glazing variants not counted): 1

## Detailed glazing layers (600, 660, 670 with WindowMaterial:Glazing instead of simple glazing)

| Case | Quantity | Noor | Acceptance limits | In limits | Reference programs | In range | EnergyPlus ref | Noor - E+ |
|---|---|---|---|---|---|---|---|---|
| 600-detailed | heat MWh | 4.090 | 3.75-4.98 | yes | 3.993-4.504 | yes | 4.324 | -0.234 (-5.4 %) |
| 600-detailed | cool MWh | 6.135 | 5.00-6.83 | yes | 5.432-6.162 | yes | 6.027 | +0.108 (+1.8 %) |
| 600-detailed | peakHeat kW | 3.062 |  |  | 3.020-3.359 | yes | 3.204 | -0.142 (-4.4 %) |
| 600-detailed | peakCool kW | 6.481 |  |  | 5.422-6.481 | yes | 6.352 | +0.129 (+2.0 %) |
| 600-detailed | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 660-detailed | heat MWh | 3.466 | 2.68-4.82 | yes | 3.574-3.821 | no | 3.707 | -0.241 (-6.5 %) |
| 660-detailed | cool MWh | 3.318 | 1.91-4.33 | yes | 2.966-3.340 | yes | 3.232 | +0.086 (+2.7 %) |
| 660-detailed | peakHeat kW | 2.688 |  |  | 2.620-2.955 | yes | 2.831 | -0.143 (-5.0 %) |
| 660-detailed | peakCool kW | 3.782 |  |  | 3.343-3.933 | yes | 3.770 | +0.012 (+0.3 %) |
| 660-detailed | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
| 670-detailed | heat MWh | 5.375 | 4.00-7.96 | yes | 5.300-6.140 | yes | 5.616 | -0.241 (-4.3 %) |
| 670-detailed | cool MWh | 6.730 | 5.05-7.67 | yes | 5.954-6.623 | no | 6.623 | +0.107 (+1.6 %) |
| 670-detailed | peakHeat kW | 3.726 |  |  | 3.655-4.221 | yes | 3.854 | -0.128 (-3.3 %) |
| 670-detailed | peakCool kW | 6.939 |  |  | 5.839-6.925 | no | 6.806 | +0.133 (+2.0 %) |
| 670-detailed | EnergyPlus warnings / severe | 4 / 0 | | | | yes | | |
