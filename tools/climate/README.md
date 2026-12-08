# Shams climate data tools

Builds Shams' built-in typical-year EPW files from ERA5 (Copernicus, CC-BY-4.0).
Runs locally on Windows; needs Python 3.10+ and a CDS key in `%USERPROFILE%\.cdsapirc`.

```
pip install -r tools/climate/requirements.txt
python tools/climate/refresh_climate.py baghdad        # download + build + compare
```

- `config.py` sites, variables, rolling 15-year window, release naming (`YYYY.1` / `YYYY.2`), credit text
- `era5_timeseries.py` fast path: ERA5 point time-series dataset (no MARS queue), nearest grid point, one file
- `era5_download.py` slower path: one NetCDF per month into `data/era5/<site>/` (skips finished months, retries failures)
- `build_epw.py` interpolate to site, unit conversion, DNI from direct-horizontal, ISO 15927-4 typical year, EPW + monthly CSV + JSON report
- `compare_epw.py` month-by-month comparison against another EPW, flags > 1.5 °C / > 5 %
- `refresh_climate.py` the six-monthly refresh; each release goes to `data/epw/<release>/` and is never overwritten
- `era5_orography.py` ERA5 terrain height for Iraq (one file, `data/era5/era5_orography.nc`); with it `build_epw.py` adjusts T (6.5 K/km), RH (held constant) and pressure (hypsometric) to the site elevation; `--no-elevation` reproduces 2026.2
- `dni_check.py` closure test (GHI = DNI cos z + DHI) and our DNI vs Erbs / Engerer2 / DIRINT applied to our GHI
- `isd_fetch.py` NOAA ISD-Lite station files (NODD S3) for the reference stations in `config.STATIONS`, with QC
- `bias_correct.py` month-by-hour quantile mapping of T and RH against the station (`fit`, with year-block cross-validation), and `epw-vs-station` diagnostics; applied by `build_epw.py --station-correction <table> --release-suffix c`
- Tests: `python -m pytest tools/climate/tests -q` (synthetic data, no network)

Station data licence (WMO Res. 40 / NOAA notice): read `docs/climate-licences.md` before shipping anything corrected.
`data/isd/` and `data/corrections/` are git-ignored and never shipped.

### Station-corrected release (laptop, only after the licence decision)
```
python tools/climate/era5_orography.py
python tools/climate/isd_fetch.py                         # all 18 stations, 2011-2025
python tools/climate/era5_timeseries.py baghdad --station # ERA5 T/Td/p at the station; per city
python tools/climate/bias_correct.py fit baghdad          # tables + cross-validation in data/corrections/<release>/
python tools/climate/build_epw.py baghdad --out data/epw/2026.2c --release-suffix c --station-correction data/corrections/2026.2/baghdad_qm.json
```

Raw ERA5 downloads (`data/era5/`) are not committed. Third-party reference EPWs
(e.g. OneBuilding, "All Rights Reserved") are for internal comparison only and must
never be committed or shipped.
