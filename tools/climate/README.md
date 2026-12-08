# Shams climate data tools

Builds Shams' built-in typical-year EPW files from ERA5 (Copernicus, CC-BY-4.0).
Runs locally on Windows; needs Python 3.10+ and a CDS key in `%USERPROFILE%\.cdsapirc`.

```
pip install -r tools/climate/requirements.txt
python tools/climate/refresh_climate.py --release 2027.1 baghdad   # download + build + compare
```

**Releases are pinned.** Every tool takes `--release YYYY.N` (`build_epw.py` and
`refresh_climate.py` require it). The release name alone fixes the 15-year data window
(`config.release_window`: `YYYY.2` = the months ending June YYYY, `YYYY.1` = ending December
YYYY-1; 2026.2 = 2011-07 to 2026-06), so a release is rebuilt from the same months whatever
the date of the run, and a run never names or windows a release from today's date silently.

**What ships.** Only the files listed in `data/epw/releases.json` are bundled into the app, and
its `default` is the release new projects use. A folder in `data/epw/` that is not listed
does not ship. `npm run check:climate` (run by `npm run build` and so by `tauri build`) fails if
the manifest lists anything unsafe, if a station-corrected (`*c`), comparison-point
(`_airport`) or third-party (TMYx, OneBuilding) file is anywhere under `data/epw/`, or if the
built app contains any EPW not in the manifest. To ship a new release (e.g. 2026.2b):
commit its folder `data/epw/2026.2b/`, add its entry to `releases.json`; to make it the
default for new projects, change the one line `"default": "2026.2b"`. Existing projects keep
the release they were saved with.

**Internal builds** (station-corrected releases, comparison points, comparison reports) go to
`data/internal/epw/<release>/`, which is git-ignored and outside anything the app bundles.
`build_epw.py` refuses to write a station-corrected or comparison-point file under `data/epw/`.

- `config.py` sites, variables, rolling 15-year window, release naming (`YYYY.1` / `YYYY.2`), credit text
- `era5_timeseries.py` fast path: ERA5 point time-series dataset (no MARS queue), nearest grid point, one file
- `era5_download.py` slower path: one NetCDF per month into `data/era5/<site>/` (skips finished months, retries failures)
- `build_epw.py --release YYYY.N[x] --out <folder>` interpolate to site, unit conversion, DNI from direct-horizontal, ISO 15927-4 typical year, month joins (T, Td, pressure and longwave blended over 6 h either side between each month's own continuation, with a cosine weight; RH recomputed from T and Td so the three always agree), EPW + monthly CSV + JSON report. The CC-BY change notice (EPW `COMMENTS 1`) is written from what the build actually did (`credit_text(processing)`), never from fixed text
- `credit_header.py check|fix <folder>` checks (or rewrites, header line only, data rows untouched) that each EPW's `COMMENTS 1` matches its report JSON. Release 2026.2's notice was corrected this way on 2026-12-08: it wrongly said "interpolated to site and adjusted for elevation"
- `compare_epw.py` month-by-month comparison against another EPW, flags > 1.5 °C / > 5 %
- `refresh_climate.py --release YYYY.N` the six-monthly refresh; each release goes to `data/epw/<release>/` and is never overwritten; it ships only once listed in `data/epw/releases.json`
- `era5_orography.py` ERA5 terrain height for Iraq (one file, `data/era5/era5_orography.nc`); with it `build_epw.py` adjusts T (6.5 K/km), RH (held constant) and pressure (hypsometric) to the site elevation; `--no-elevation` builds plain ERA5 like 2026.2 (the shipped 2026.2 rows used the older straight-line month joins, so a rebuild is not byte-identical; 2026.2 is never rebuilt)
- `dni_check.py` closure test (GHI = DNI cos z + DHI) and our DNI vs Erbs / Engerer2 / DIRINT applied to our GHI
- `isd_fetch.py` NOAA ISD-Lite station files (NODD S3) for the reference stations in `config.STATIONS`, with QC
- `bias_correct.py` month-by-hour quantile mapping of T and RH against the station (`fit`, with year-block cross-validation), and `epw-vs-station` diagnostics; applied by `build_epw.py --station-correction <table> --release 2026.2c --out data/internal/epw/2026.2c`
- Tests: `python -I -m pytest tools/climate/tests -q` (synthetic data, no network)

Station data licence (WMO Res. 40 / NOAA notice): read `docs/climate-licences.md` before shipping anything corrected.
`data/isd/` and `data/corrections/` are git-ignored and never shipped.

### Station-corrected release (internal look only; never shipped)
Station-corrected files are built under `data/internal/` (git-ignored, never bundled). They
may only move to `data/epw/` and `releases.json` after the licence decision in
`docs/climate-licences.md` says they can ship, and that change needs `check:climate` to be
changed on purpose as well (it rejects every `*c` release today).
```
python tools/climate/era5_orography.py
python tools/climate/isd_fetch.py --release 2026.2                          # all 18 stations, 2011-2025
python tools/climate/era5_timeseries.py baghdad --station --release 2026.2  # ERA5 T/Td/p at the station; per city
python tools/climate/bias_correct.py fit baghdad --release 2026.2           # tables + cross-validation in data/corrections/<release>/
python tools/climate/build_epw.py baghdad --release 2026.2c --out data/internal/epw/2026.2c --station-correction data/corrections/2026.2/baghdad_qm.json
```

Raw ERA5 downloads (`data/era5/`) are not committed. Third-party reference EPWs
(e.g. OneBuilding, "All Rights Reserved") are for internal comparison only and must
never be committed or shipped.
