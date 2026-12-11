# EnergyPlus reference for cross-ventilation flow

`afn.idf` is a 6 m x 5 m x 3 m zone with three windows held open all the time (AirflowNetwork
venting control Constant): WinS 2 m x 1.5 m (sill 0.9 m) south, WinN the same north and WinE
1 m x 1 m (sill 1 m) east, all `AirflowNetwork:MultiZone:Component:SimpleOpening` with discharge
coefficient 0.6. Wind pressure coefficients: SurfaceAverageCalculation, LowRise, long axis 90 deg,
side ratio 0.8333; height for local wind: OpeningHeight; terrain Country; 1 time step per hour;
July 1 to 31.

Run with EnergyPlus 24.2.0 (BSD-3) and `data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw`:

    energyplus -r -w IRQ_Baghdad_ERA5-Shams_2026.2.epw -d out afn.idf

Output is at the Detailed frequency (every system time step). `hour-end.csv` keeps only the rows at
the end of each hour (hh:00:00), where the weather and the zone temperature are reported: outdoor
temperature (C), humidity ratio, pressure (Pa), wind (m/s) and direction (deg), zone air (C), zone
node total pressure (Pa), wind pressure at the three external nodes in surface order S, N, E (Pa), and
per window the mass flow into and out of the zone (kg/s).

Hourly means are not used: within an hour EnergyPlus's AFN solver sometimes stops on a state that
contradicts its own opening equations (roughly one system time step in six here, no warning), which
drags some hourly mean flows down. The test keeps the hour ends whose state solves the network.
EnergyPlus is a test reference only; it is not bundled for this analysis.

High-rise check: the same file with `LowRise` changed to `HighRise` in AirflowNetwork:SimulationControl (one day is enough) prints the Akins wall tables in eplusout.eio; they are in test/ventilation/airflow.test.ts.
