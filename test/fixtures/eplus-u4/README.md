# EnergyPlus reference for the ground surface temperature (U4)

`u4.idf` is a 10 m x 10 m horizontal roof at 1.1 m: 0.1 m asphalt (k 0.7, rho 2100, cp 1000,
emissivity 0.95, solar absorptance 0.88, MediumRough) on 1.9 m soil (k 1.5, rho 1800, cp 1670).
The inside face is held at the bottom temperature (the annual mean air temperature of the EPW,
25.693 C) by an ideal-loads zone and an inside convection coefficient of 1000 W/m2K. The other
surfaces are adiabatic. Algorithms: CondFD, outside DOE-2, terrain Suburbs, 20 time steps per hour.

Run with EnergyPlus 24.2.0 (BSD-3) and `data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw`:

    energyplus -x -r -w IRQ_Baghdad_ERA5-Shams_2026.2.epw -d out u4.idf

`slab-hourly.csv` keeps two columns of `eplusout.csv`, 21 June to 31 July: the outside face
incident solar (W/m2) and the outside face temperature (C), hour means. EnergyPlus is used only
as a test reference; it is not bundled for this analysis.
