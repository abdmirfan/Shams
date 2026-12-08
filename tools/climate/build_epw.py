"""Build a typical-year EPW for one site from monthly ERA5 NetCDF files.

Usage:  python build_epw.py baghdad [--era5 data/era5] [--out data/epw]

Steps (all documented in the app's methods page):
 1. Load hourly ERA5 fields: nearest grid point (time-series dataset) or
    bilinear interpolation (monthly files).
 2. Elevation adjustment from the ERA5 model terrain height (orography file from
    era5_orography.py, same grid point / interpolation as step 1) to the site
    elevation: temperature with the standard-atmosphere lapse rate 6.5 K/km,
    relative humidity held constant (dew point recomputed from the new T), and
    pressure with the hypsometric equation (Cosgrove et al. 2003, NLDAS forcing
    downscaling). Without an orography file nothing is adjusted and the report says so.
 2b. Optional (--station-correction): month-by-hour quantile mapping of T and RH
    against station observations (bias_correct.py), on the whole record, before
    the typical year is chosen.
 3. Convert units: K -> C, accumulated J/m2 over the previous hour -> W/m2,
    wind u/v -> speed and meteorological direction, RH from T and dew point.
 4. Direct normal irradiance = direct horizontal / mean cos(zenith) over the
    hour (NOAA solar position), capped at extraterrestrial normal irradiance;
    diffuse horizontal = global - direct horizontal.
 5. Shift UTC to local standard time (EPW hour h = hour ending at h).
 6. Select a typical year month by month with ISO 15927-4.
 7. Blend 6 hours either side of month joins; write EPW plus a JSON report.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from config import CREDIT, SITES, download_months, release, timeseries_name
from solar import SOLAR_CONSTANT, hourly_mean_cosz, sun_position

G = 9.80665

# ---------------------------------------------------------------- loading


def _bilinear(da, lat, lon):
    return da.interp(latitude=lat, longitude=lon, method="linear")


KEEP = ("t2m", "d2m", "sp", "u10", "v10", "ssrd", "fdir", "strd", "tcc", "tp")


def _grid_point(ds):
    """(lat, lon) of a single-point dataset (time-series file), else None."""
    try:
        la, lo = np.ravel(ds["latitude"].values), np.ravel(ds["longitude"].values)
    except KeyError:
        return None
    return (float(la[0]), float(lo[0])) if la.size == 1 and lo.size == 1 else None


def _to_frame(ds, lat, lon):
    ds = ds.rename({k: "time" for k in ("valid_time", "date") if k in ds.dims or k in ds.coords})
    for extra in ("expver", "number"):
        if extra in ds.coords and extra not in ds.dims:
            ds = ds.drop_vars(extra)
    if "latitude" in ds.dims and ds.sizes["latitude"] > 1:
        ds = _bilinear(ds, lat, lon)
    ds = ds.squeeze(drop=True)
    for c in ("latitude", "longitude"):
        if c in ds.coords:
            ds = ds.drop_vars(c)
    df = ds.to_dataframe()
    return df[[c for c in KEEP if c in df]]


def load_era5(site_key, era5_dir, lat, lon):
    """Load either the time-series file (era5_timeseries.py) or monthly files (era5_download.py)."""
    import xarray as xr
    d = Path(era5_dir) / site_key
    _, months = release()
    ts = d / timeseries_name(site_key, download_months(months))
    if ts.exists():
        with xr.open_dataset(ts) as ds:
            grid = _grid_point(ds)
            df = _to_frame(ds, lat, lon)
        source = f"ERA5 time-series (nearest grid point): {ts.name}"
    else:
        files = [d / f"{site_key}_{y}_{m:02d}.nc" for y, m in download_months(months)]
        missing = [f.name for f in files if not f.exists()]
        if missing:
            raise SystemExit(f"Missing {len(missing)} ERA5 months, e.g. {missing[:3]}; run era5_download.py or era5_timeseries.py first")
        frames = []
        for f in files:
            with xr.open_dataset(f) as ds:
                frames.append(_to_frame(ds, lat, lon))
        df = pd.concat(frames)
        grid = None
        source = "ERA5 monthly files (bilinear interpolation)"
    df.index = pd.DatetimeIndex(df.index.get_level_values(-1) if isinstance(df.index, pd.MultiIndex) else df.index)
    df = df[~df.index.duplicated()].sort_index()
    missing_vars = [c for c in KEEP if c not in df]  # noqa: the city series needs every variable
    if missing_vars:
        raise SystemExit(f"ERA5 data lacks variables {missing_vars}")
    z = model_height(era5_dir, site_key, lat, lon, grid)
    return df, z, source, grid


def model_height(era5_dir, site_key, lat, lon, grid=None):
    """ERA5 model terrain height (m) under the data used: the same grid point as the time
    series (`grid`), else bilinear at (lat, lon). None when no orography file exists
    (era5_orography.py writes data/era5/era5_orography.nc)."""
    import xarray as xr
    for oro in (Path(era5_dir) / "era5_orography.nc", Path(era5_dir) / site_key / f"{site_key}_orography.nc"):
        if oro.exists():
            break
    else:
        return None
    with xr.open_dataset(oro) as ds:
        ds = ds.rename({k: "time" for k in ("valid_time", "date") if k in ds.dims or k in ds.coords})
        zvar = "z" if "z" in ds else list(ds.data_vars)[0]
        da = ds[zvar]
        if "time" in da.dims:
            da = da.isel(time=0)
        if grid is not None:
            p = da.sel(latitude=grid[0], longitude=grid[1], method="nearest")
            if abs(float(p.latitude) - grid[0]) > 0.01 or abs(float(p.longitude) - grid[1]) > 0.01:
                raise SystemExit(f"orography grid does not contain the time-series grid point {grid}")
        else:
            p = _bilinear(da, lat, lon)
        return float(p.squeeze()) / G


def load_station_era5(site_key, era5_dir):
    """ERA5 time series at the reference station of a site (era5_timeseries.py --station)."""
    import xarray as xr
    from config import SITES, station_timeseries_name
    st = SITES[site_key]["station"]
    _, months = release()
    f = Path(era5_dir) / site_key / station_timeseries_name(site_key, download_months(months))
    if not f.exists():
        raise SystemExit(f"{f} missing: run era5_timeseries.py {site_key} --station first")
    with xr.open_dataset(f) as ds:
        grid = _grid_point(ds)
        df = _to_frame(ds, st["lat"], st["lon"])
    df.index = pd.DatetimeIndex(df.index)
    df = df[~df.index.duplicated()].sort_index()
    return df, grid, model_height(era5_dir, site_key, st["lat"], st["lon"], grid)


# ------------------------------------------------------------- conversion


def rh_from_dew(t_c, td_c):
    """Relative humidity (%) from Magnus formula over water (Alduchov & Eskridge 1996)."""
    a, b = 17.625, 243.04
    return np.clip(100 * np.exp(a * td_c / (b + td_c) - a * t_c / (b + t_c)), 1, 100)


LAPSE_RATE = 0.0065  # K/m: ICAO standard atmosphere (ISO 2533), troposphere
R_DRY = 287.05       # J/(kg K)


def dew_from_rh(t_c, rh):
    """Inverse of rh_from_dew (same Magnus constants)."""
    a, b = 17.625, 243.04
    g = np.log(np.clip(rh, 0.1, 100) / 100) + a * t_c / (b + t_c)
    return b * g / (a - g)


def thermo(df, model_z, site_z, lapse=LAPSE_RATE):
    """Temperature, dew point, RH and pressure at the site from ERA5 t2m, d2m (K) and sp (Pa).

    Elevation adjustment over dz = site_z - model_z (0 when model_z is None):
      T_site  = T_grid - lapse * dz                       (standard atmosphere, 6.5 K/km)
      RH_site = RH_grid                                    (relative humidity held constant)
      Td_site = dew point of (T_site, RH_site)             (so T >= Td stays true)
      p_site  = p_grid * exp(-g dz / (R_d * T_mean))       (hypsometric, T_mean = layer mean)
    Holding RH constant while lapsing T is the NLDAS forcing downscaling of Cosgrove et al.
    (2003), J. Geophys. Res. 108(D22), 8842, doi:10.1029/2002JD003118. A uniform 6.5 K/km is
    used because no published monthly lapse rates exist for Iraq; monthly values from other
    regions (e.g. Kunkel 1989 for the western U.S.) are not transferable.
    """
    dz = 0.0 if model_z is None else site_z - model_z
    out = pd.DataFrame(index=df.index)
    t_grid = df["t2m"] - 273.15
    rh_grid = rh_from_dew(t_grid, np.minimum(df["d2m"] - 273.15, t_grid))
    t_site = t_grid - lapse * dz
    out["dry_bulb"] = t_site
    out["dew_point"] = np.minimum(dew_from_rh(t_site, rh_grid), t_site)
    out["rh"] = rh_from_dew(out["dry_bulb"], out["dew_point"])
    t_mean = 273.15 + (t_grid + t_site) / 2
    out["pressure"] = df["sp"] * np.exp(-G * dz / (R_DRY * t_mean))
    return out


def convert(df, lat, lon, model_z, site_z):
    """Return hourly DataFrame in UTC with EPW-ready physical quantities."""
    out = thermo(df, model_z, site_z)
    out["wind_speed"] = np.hypot(df["u10"], df["v10"])
    wd = np.mod(270 - np.degrees(np.arctan2(df["v10"], df["u10"])), 360)
    out["wind_dir"] = np.where(out["wind_speed"] < 0.1, 0, wd)
    ghi = np.maximum(df["ssrd"] / 3600, 0)
    bhi = np.clip(df["fdir"] / 3600, 0, None)
    bhi = np.minimum(bhi, ghi)
    cosz = hourly_mean_cosz(df.index, lat, lon)
    _, _, ecc = sun_position(df.index - pd.Timedelta(minutes=30), lat, lon)
    etr_n = SOLAR_CONSTANT * ecc
    with np.errstate(divide="ignore", invalid="ignore"):
        dni = np.where(cosz > 0.035, bhi / cosz, 0.0)  # sun above ~2 deg
    dni = np.minimum(dni, etr_n)
    bhi_used = dni * cosz
    out["ghi"] = ghi
    out["dni"] = dni
    out["dhi"] = np.maximum(ghi - bhi_used, 0)
    out["etr_h"] = etr_n * cosz
    out["etr_n"] = np.where(cosz > 0, etr_n, 0)
    out["ir_h"] = np.maximum(df["strd"] / 3600, 0)
    out["sky_cover"] = np.clip(np.round(df["tcc"] * 10), 0, 10)
    out["precip_mm"] = np.maximum(df["tp"] * 1000, 0)
    return out


def check_accumulation(utc):
    """Guard against unit/accumulation mistakes: hourly GHI must peak near clear-sky values."""
    peak = utc["ghi"].quantile(0.999)
    if not 700 < peak < 1250:
        raise SystemExit(f"GHI 99.9th percentile is {peak:.0f} W/m2; ERA5 accumulation period is not one hour as assumed")


# ------------------------------------------------------- typical year


def _fs(sample, longterm_sorted):
    """Finkelstein-Schafer statistic between a sample and the long-term CDF."""
    s = np.sort(sample)
    n = len(s)
    f_year = np.arange(1, n + 1) / (n + 1)
    f_long = np.searchsorted(longterm_sorted, s, side="right") / (len(longterm_sorted) + 1)
    return np.abs(f_year - f_long).sum()


def select_typical_months(local):
    """ISO 15927-4 selection. Returns {month: year} and the per-month ranking."""
    daily = pd.DataFrame({
        "t": local["dry_bulb"].resample("D").mean(),
        "rh": local["rh"].resample("D").mean(),
        "ghi": local["ghi"].resample("D").sum(),
        "ws": local["wind_speed"].resample("D").mean(),
    }).dropna()
    daily = daily[~((daily.index.month == 2) & (daily.index.day == 29))]
    chosen, detail = {}, {}
    for m in range(1, 13):
        dm = daily[daily.index.month == m]
        years = sorted({y for y in dm.index.year if (dm.index.year == y).sum() >= 27})
        ranks = pd.DataFrame(index=years)
        for p in ("t", "ghi", "rh"):
            lt = np.sort(dm[p].to_numpy())
            fs = {y: _fs(dm[dm.index.year == y][p].to_numpy(), lt) for y in years}
            ranks[p] = pd.Series(fs).rank(method="min")
        ranks["total"] = ranks[["t", "ghi", "rh"]].sum(axis=1)
        top3 = ranks.sort_values("total").index[:3]
        ws_long = dm["ws"].mean()
        dev = {y: abs(dm[dm.index.year == y]["ws"].mean() - ws_long) for y in top3}
        chosen[m] = int(min(dev, key=dev.get))
        detail[m] = {"top3": [int(y) for y in top3], "wind_dev": {int(k): round(v, 3) for k, v in dev.items()}}
    return chosen, detail


def assemble_year(local, chosen, blend_h=6):
    parts = []
    for m in range(1, 13):
        y = chosen[m]
        seg = local[(local.index.year == y) & (local.index.month == m)]
        seg = seg[~((seg.index.month == 2) & (seg.index.day == 29))]
        parts.append(seg)
    year = pd.concat(parts)
    if len(year) != 8760:
        raise SystemExit(f"Typical year has {len(year)} hours, expected 8760")
    year.index.name = "src_time"
    year = year.reset_index()
    smooth = ["dry_bulb", "dew_point", "rh", "pressure", "ir_h"]
    for m in range(2, 13):
        j = int(np.flatnonzero(year["src_time"].dt.month.to_numpy() == m)[0])
        lo, hi = j - blend_h, j + blend_h
        for c in smooth:
            a, b = year.at[lo, c], year.at[hi, c]
            year.loc[lo:hi, c] = np.linspace(a, b, hi - lo + 1)
    year["dew_point"] = np.minimum(year["dew_point"], year["dry_bulb"])
    return year


# ----------------------------------------------------------------- EPW


def credit_text(processing=None):
    """CC-BY credit with an accurate list of the changes made (the licence asks for it)."""
    if processing is None:  # releases up to 2026.2 (wording kept for reproducibility)
        return CREDIT
    steps = ["typical year selected (ISO 15927-4)", "direct normal irradiance derived",
             "nearest grid point used" if processing["grid"].startswith("nearest") else "values interpolated to site"]
    steps.append("adjusted for elevation" if processing["elevation_adjustment"] else "not adjusted for elevation")
    if processing["station_correction"]:
        st = processing["station_correction"]["station"]
        steps.append(f"temperature and humidity corrected by quantile mapping against station {st['usaf']} "
                     f"({st['name']}; NOAA ISD-Lite; not original NOAA data)")
    head = CREDIT.split(" Typical year selected")[0]
    tail = " Neither the European Commission nor ECMWF is responsible for any use of this information."
    return f"{head} Changes by Noor: {'; '.join(steps)}.{tail}"


def write_epw(year, site, chosen, path, version, period, processing=None):
    days = pd.date_range("2023-01-01", periods=8760, freq="h")  # 2023: non-leap, starts Sunday
    lines = [
        f"LOCATION,{site['name']},,{site['country']},ERA5-Shams,-,{site['lat']:.4f},{site['lon']:.4f},{site['tz']:.1f},{site['elevation_m']:.1f}",
        "DESIGN CONDITIONS,0",
        "TYPICAL/EXTREME PERIODS,0",
        "GROUND TEMPERATURES,0",
        "HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0",
        "COMMENTS 1," + credit_text(processing).replace(",", ";"),
        f"COMMENTS 2,Shams climate data release {version}. Typical months (ISO 15927-4) from ERA5 {period}: "
        + " ".join(f"{m:02d}:{chosen[m]}" for m in range(1, 13))
        + "; illuminance; visibility; ceiling and weather codes not available (missing codes).",
        "DATA PERIODS,1,1,Data,Sunday, 1/ 1,12/31",
    ]
    src = "?9?9?9?9E0?9?9?9?9?9?9?9?9?9?9?9?9?9?9?9*9*9?9?9?9"
    for i, r in year.iterrows():
        t = days[i]
        hour = t.hour + 1
        row = [
            int(r["src_time"].year), t.month, t.day, hour, 60, src,
            f"{r['dry_bulb']:.1f}", f"{r['dew_point']:.1f}", f"{r['rh']:.0f}", f"{r['pressure']:.0f}",
            f"{r['etr_h']:.0f}", f"{r['etr_n']:.0f}", f"{r['ir_h']:.0f}",
            f"{r['ghi']:.0f}", f"{r['dni']:.0f}", f"{r['dhi']:.0f}",
            999999, 999999, 999999, 9999,
            f"{r['wind_dir']:.0f}", f"{r['wind_speed']:.1f}",
            f"{r['sky_cover']:.0f}", f"{r['sky_cover']:.0f}",
            9999, 99999, 9, 999999999, 999, 0.999, 999, 99, 999,
            f"{r['precip_mm']:.1f}", 1.0,
        ]
        lines.append(",".join(str(v) for v in row))
    Path(path).write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\r\n")


def monthly_summary(year):
    y = year.copy()
    y["month"] = y["src_time"].dt.month
    g = y.groupby("month")
    return pd.DataFrame({
        "dry_bulb_mean_C": g["dry_bulb"].mean().round(2),
        "dry_bulb_max_C": g["dry_bulb"].max().round(1),
        "dry_bulb_min_C": g["dry_bulb"].min().round(1),
        "rh_mean_pct": g["rh"].mean().round(1),
        "ghi_kWh_m2": (g["ghi"].sum() / 1000).round(1),
        "dni_kWh_m2": (g["dni"].sum() / 1000).round(1),
        "dhi_kWh_m2": (g["dhi"].sum() / 1000).round(1),
        "wind_mean_ms": g["wind_speed"].mean().round(2),
    })


def build(site_key, era5_dir, out_dir, point=None, suffix="", elevation=True, correction=None, release_suffix="", force=False):
    """correction: path of a bias_correct.py table (JSON) or None. release_suffix: letter added to
    the release name ("" = plain ERA5 as 2026.2; e.g. "c" = station-corrected), so files of
    different processing never share a name and old projects keep theirs."""
    site = dict(SITES[site_key])
    if point:
        site.update(point)
    version0, _ = release()
    existing = Path(out_dir) / f"IRQ_{site['name']}_ERA5-Shams_{version0}{release_suffix}{suffix}.epw"
    if existing.exists() and not force:
        # A published release is never rewritten: old projects must find the same numbers.
        print(f"{existing.name} exists; not rebuilt (new processing needs --release-suffix, or --force)")
        return existing
    df, model_z, source, grid = load_era5(site_key, era5_dir, site["lat"], site["lon"])
    if not elevation:
        model_z = None
    utc = convert(df, site["lat"], site["lon"], model_z, site["elevation_m"])
    corr_meta = None
    if correction:
        import bias_correct
        tables, corr_meta = bias_correct.load_tables(correction)
        if corr_meta.get("site") != site_key:
            raise SystemExit(f"{correction} was fitted for {corr_meta.get('site')}, not {site_key}")
        if bool(corr_meta.get("elevation", True)) != (model_z is not None):
            print("warning: correction was fitted with a different elevation setting")
        utc = bias_correct.correct_frame(utc, tables)
    check_accumulation(utc)
    local = utc.copy()
    local.index = local.index + pd.Timedelta(hours=site["tz"]) - pd.Timedelta(hours=1)  # label = start of hour
    _, months = release()
    start = pd.Timestamp(year=months[0][0], month=months[0][1], day=1)
    end = pd.Timestamp(year=months[-1][0], month=months[-1][1], day=1) + pd.offsets.MonthBegin(1)
    local = local[(local.index >= start) & (local.index < end)]
    chosen, detail = select_typical_months(local)
    year = assemble_year(local, chosen)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    version, months = release()
    version += release_suffix
    period = f"{months[0][0]}-{months[0][1]:02d} to {months[-1][0]}-{months[-1][1]:02d}"
    stem = f"IRQ_{site['name']}_ERA5-Shams_{version}{suffix}"
    processing = {
        "grid": "nearest ERA5 grid point" if grid else "bilinear interpolation",
        "era5_grid_point": grid,
        "elevation_adjustment": None if model_z is None else {
            "model_height_m": round(model_z, 1), "site_m": site["elevation_m"],
            "dz_m": round(site["elevation_m"] - model_z, 1), "lapse_K_per_km": LAPSE_RATE * 1000,
            "humidity": "relative humidity held constant", "pressure": "hypsometric"},
        "station_correction": None if corr_meta is None else {
            "station": corr_meta["station"], "hours": corr_meta.get("hours"),
            "pairs": corr_meta.get("pairs"), "cv": corr_meta.get("cv"),
            "obs_first": corr_meta.get("obs_first"), "obs_last": corr_meta.get("obs_last")},
    }
    write_epw(year, site, chosen, out / f"{stem}.epw", version, period, processing)
    summ = monthly_summary(year)
    summ.to_csv(out / f"{stem}_monthly.csv")
    report = {
        "release": version, "period": period, "site": site, "source": source, "era5_model_height_m": None if model_z is None else round(model_z, 1), "hours_loaded": len(df),
        "processing": processing,
        "first": str(df.index[0]), "last": str(df.index[-1]),
        "typical_months": chosen, "selection_detail": detail,
        "annual": {
            "dry_bulb_mean_C": round(float(year["dry_bulb"].mean()), 2),
            "ghi_kWh_m2": round(float(year["ghi"].sum() / 1000), 1),
            "dni_kWh_m2": round(float(year["dni"].sum() / 1000), 1),
            "dhi_kWh_m2": round(float(year["dhi"].sum() / 1000), 1),
            "wind_mean_ms": round(float(year["wind_speed"].mean()), 2),
        },
    }
    (out / f"{stem}_report.json").write_text(json.dumps(report, indent=2, default=str))
    print(json.dumps(report["annual"], indent=2))
    print("typical months:", chosen)
    return out / f"{stem}.epw"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("site", choices=sorted(SITES))
    ap.add_argument("--era5", default="data/era5")
    ap.add_argument("--out", default="data/epw")
    ap.add_argument("--compare-point", action="store_true",
                    help="also build a file at the comparison point (e.g. airport station)")
    ap.add_argument("--no-elevation", action="store_true",
                    help="skip the elevation adjustment (reproduces release 2026.2)")
    ap.add_argument("--station-correction", metavar="TABLE.json",
                    help="apply a bias_correct.py table (licence: docs/climate-licences.md)")
    ap.add_argument("--release-suffix", default="",
                    help='letter appended to the release name, e.g. "c" for station-corrected files')
    ap.add_argument("--force", action="store_true", help="overwrite an existing release file")
    a = ap.parse_args()
    if a.station_correction and not a.release_suffix:
        ap.error("--station-correction needs --release-suffix (e.g. c) so corrected files get their own release name")
    kw = dict(elevation=not a.no_elevation, correction=a.station_correction, release_suffix=a.release_suffix, force=a.force)
    print("wrote", build(a.site, a.era5, a.out, **kw))
    if a.compare_point:
        cp = SITES[a.site]["compare_point"]
        print("wrote", build(a.site, a.era5, a.out, point=cp, suffix="_airport", **kw))


if __name__ == "__main__":
    main()
