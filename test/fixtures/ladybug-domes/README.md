# Ladybug dome reference values

`ladybug_domes_baghdad_m1.json`: outputs of ladybug-radiance 0.2.11 (LB Sky Dome, LB Radiation Dome, LB Radiation Rose, default settings, kWh/m2 and W/m2) for Baghdad ERA5-Shams 2026.2, full year, north 0, ground reflectance 0.2.

Ladybug was run as a black box (pip install in a scratch venv, not part of Noor). Its sky matrix came from the gendaymtx 6.1a outputs already in `../radiance/` (fed through `fake_gendaymtx.sh`, which prints those files), so the numbers test the dome methods, not the sky model. `make_reference.py` regenerates the file (edit its paths). No Ladybug code is used in Noor.

## Header length (found 2026-12-18)

Ladybug 0.2.11 reads gendaymtx's output by skipping a fixed number of header lines. Radiance 6.x writes one more header line (`LATLONG=`) than the header Ladybug expects, so with the 6.1a files above Ladybug takes the **ground row as sky patch 0, shifts every patch by one and drops the zenith**: in `ladybug_domes_baghdad_m1.json`, sky-dome value i (i >= 1) is gendaymtx row i - 1 (radiance x patch i's solid angle). This was found by running Ladybug as a black box on the same files with and without that one header line (no Ladybug code was read).

`ladybug_domes_baghdad_m1_fixedheader.json` is the same run through `fake_gendaymtx_fixedheader.sh` (the line removed, everything else identical): there Ladybug's sky dome equals gendaymtx patch by patch (within the 3-digit rounding of the text files, <= 0.4 %). It also holds a 36 x 9 radiation dome (`radDome36x9`), a 24-direction rose tilted 45 deg (`radRose24t45`) and the dome's `maxInfo`. To regenerate: `make_reference.py` with `GENDAYMTX_EXE` pointing at `fake_gendaymtx_fixedheader.sh`, plus `RadiationDome(sm, azimuth_count=36, altitude_count=9)` and `RadiationRose(sm, direction_count=24, tilt_angle=45)`.

Both files are used by `test/domes.test.ts`: the fixed-header file is the yardstick; the original one checks that our dome method, fed Ladybug's shifted sky, reproduces Ladybug's shifted numbers too.
