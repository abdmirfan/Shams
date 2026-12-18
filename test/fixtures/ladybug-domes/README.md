# Ladybug dome reference values

`ladybug_domes_baghdad_m1.json`: outputs of ladybug-radiance 0.2.11 (LB Sky Dome, LB Radiation Dome, LB Radiation Rose, default settings, kWh/m2 and W/m2) for Baghdad ERA5-Shams 2026.2, full year, north 0, ground reflectance 0.2.

Ladybug was run as a black box (pip install in a scratch venv, not part of Noor). Its sky matrix came from the gendaymtx 6.1a outputs already in `../radiance/` (fed through `fake_gendaymtx.sh`, which prints those files), so the numbers test the dome methods, not the sky model. `make_reference.py` regenerates the file (edit its paths). No Ladybug code is used in Noor.
