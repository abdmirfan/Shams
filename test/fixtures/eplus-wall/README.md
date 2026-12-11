# EnergyPlus reference for wall surface temperature (U1 stage 2)

`wall.idf` is a 10 m x 3 m west wall (azimuth 270) of the library construction `wall-brick-240`
as equivalent homogeneous layers (`layerEquivalent`): 20 mm cement render (k 1.0, rho 1800,
cp 1000, emissivity 0.93, solar absorptance 0.71, VeryRough), 240 mm brick with 15 % mortar joints
(k 0.6018, rho 1511, cp 827.5) and 20 mm juss (k 0.36, rho 980, cp 1000). Its inside face is held
at the zone air (25.0 C, ideal loads) by an inside coefficient of 1000 W/m2K; the other surfaces
are adiabatic and unexposed. Algorithms: CondFD, outside DOE-2, terrain Suburbs, 20 time steps
per hour, ground reflectance 0.2 (default).

Run with EnergyPlus 24.2.0 (BSD-3) and `data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw`:

    energyplus -x -r -w IRQ_Baghdad_ERA5-Shams_2026.2.epw -d out wall.idf

`wall-hourly.csv`, 21 June to 31 July, hour means: outside face incident solar (W/m2), outside
face temperature (C), outside convection coefficient (W/m2K), zone air (C). EnergyPlus is a test
reference only; it is not bundled for this analysis.
