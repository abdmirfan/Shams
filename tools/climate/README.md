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

Raw ERA5 downloads (`data/era5/`) are not committed. Third-party reference EPWs
(e.g. OneBuilding, "All Rights Reserved") are for internal comparison only and must
never be committed or shipped.
