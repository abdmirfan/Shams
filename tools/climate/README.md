# Shams climate data tools

Builds Shams' built-in typical-year EPW files from ERA5 (Copernicus, CC-BY-4.0).
Runs locally on Windows; needs Python 3.10+ and a CDS key in `%USERPROFILE%\.cdsapirc`.

```
pip install -r tools/climate/requirements.txt
python tools/climate/refresh_climate.py --release 2027.1 baghdad   # download + build + compare
```

**Releases are pinned.** Every tool that fetches, fits or builds data requires `--release YYYY.N`
(`isd_fetch.py` accepts `--years` instead). The release name alone fixes the 15-year data window
(`config.release_window`: `YYYY.2` = the months ending June YYYY, `YYYY.1` = ending December
YYYY-1; 2026.2 = 2011-07 to 2026-06), so a release is rebuilt from the same months whatever
the date of the run, and a run never names or windows a release from today's date silently.

**What ships.** Only the files listed in `data/epw/releases.json` are bundled into the app, and
its `default` is the release new projects use. A folder in `data/epw/` that is not listed
does not ship. `npm run check:climate` (run by `npm run build` and so by `tauri build`) fails if
the manifest lists anything unsafe, if a station-corrected (`*c`), comparison-point
(`_airport`) or third-party (TMYx, OneBuilding) file is anywhere under `data/epw/`, or if the
built app contains any EPW not in the manifest. Existing projects keep the release they were
saved with.

**Release names.** `YYYY.N` is plain ERA5 (no elevation adjustment), `YYYY.Nb` the
elevation-adjusted variant of the same window, `YYYY.Nc` station-corrected (never shipped).
`build_epw.py` refuses a plain name without `--no-elevation` and a `b` name with it, and
`refresh_climate.py --release YYYY.N` builds the plain release (add `--elevation-variant` to also
build `YYYY.Nb`). The file headers say which: COMMENTS 1 lists every change the build made
(from 2026.2b on it also says the dew point is capped at the dry bulb; 2026.2's header describes
how 2026.2 was built and is not changed), COMMENTS 2 names the release.

**Shipping a release and making it the default** (example: 2026.2b):
1. Build it: `python tools/climate/era5_orography.py`, then for each city
   `python tools/climate/build_epw.py <city> --release 2026.2b --out data/epw/2026.2b`
   (or `refresh_climate.py --release 2026.2 --elevation-variant`). Keep the `_report.json`
   files next to the EPWs: the Methods page reads the data window and Baghdad's typical months
   from `IRQ_Baghdad_ERA5-Shams_2026.2b_report.json`.
2. Check the Methods text of the release in `src/ui/methods-weather.ts` (`RELEASE_TEXT`, English
   and Arabic: how the months are joined, what kind of release it is, its elevation limit). The
   2026.2b entry is already written; a new kind of processing needs a new entry. The test suite
   fails while a listed release has no entry or no report.
3. Commit `data/epw/2026.2b/` and add its entry (release, processing, files) to
   `data/epw/releases.json`. It now ships; new projects still use the old default.
4. Make it the default with the one line `"default": "2026.2b"`. Methods then describes 2026.2b
   (its window and typical months from its own report) and adds a paragraph on 2026.2 for the
   projects that keep it. Run `npm test`, `python -I -m pytest tools/climate/tests -q` and
   `npm run build` (check:climate).

**Internal builds** (station-corrected releases, comparison points, comparison reports) go to
`data/internal/epw/<release>/`, which is git-ignored and outside anything the app bundles.
`build_epw.py` refuses to write a station-corrected or comparison-point file under `data/epw/`.

- `config.py` sites, variables, rolling 15-year window, release naming (`YYYY.1` / `YYYY.2`), credit text
- `era5_timeseries.py` fast path: ERA5 point time-series dataset (no MARS queue), nearest grid point, one file
- `era5_download.py` slower path: one NetCDF per month into `data/era5/<site>/` (skips finished months, retries failures)
- `build_epw.py --release YYYY.N[x] --out <folder>` interpolate to site, unit conversion, DNI from direct-horizontal, ISO 15927-4 typical year, month joins (T, Td, pressure and longwave blended over 6 h either side between each month's own continuation, with a cosine weight; dew point capped at dry bulb, RH recomputed from T and Td so the three always agree), EPW + monthly CSV + JSON report. The CC-BY change notice (EPW `COMMENTS 1`) is written from what the build actually did (`credit_text(processing)`), never from fixed text
- `credit_header.py check|fix <folder>` checks (or rewrites, header line only, data rows untouched) that each EPW's `COMMENTS 1` matches its report JSON. Release 2026.2's notice was corrected this way on 2026-12-08: it wrongly said "interpolated to site and adjusted for elevation"
- `compare_epw.py` month-by-month comparison against another EPW, flags > 1.5 °C / > 5 %
- `refresh_climate.py --release YYYY.N [--elevation-variant]` the six-monthly refresh (plain ERA5; with the flag also `YYYY.Nb`); each release goes to `data/epw/<release>/` and is never overwritten; it ships only once listed in `data/epw/releases.json`
- `era5_orography.py` ERA5 terrain height for Iraq (one file, `data/era5/era5_orography.nc`). By default it takes the field from ARCO-ERA5 (Google's public copy of ERA5, same data and licence, no key, about 10 s) and falls back to CDS with a capped wait (`--cds-wait-min`, default 30; `--cds-job ID` collects an earlier request instead of queueing another; a one-field CDS request once sat queued for 4.7 h). Every file is checked (0.25° grid covering all sites, no gaps, heights -100 to 4,500 m) before it replaces the old one. A lettered release (`b`, `c`) refuses to build without it rather than writing plain ERA5 under an elevation-adjusted name. With it `build_epw.py` adjusts T (6.5 K/km), RH (held constant) and pressure (hypsometric) to the site elevation; `--no-elevation` builds plain ERA5 like 2026.2 (the shipped 2026.2 rows used the older straight-line month joins, so a rebuild is not byte-identical; 2026.2 is never rebuilt)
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
