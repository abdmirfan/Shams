"""Build a typical-year EPW for one site from monthly ERA5 NetCDF files.

Usage:  python build_epw.py baghdad [--era5 data/era5] [--out data/epw]

Steps (all documented in the app's methods page):
 1. Load hourly ERA5 fields and interpolate bilinearly to the site.
 2. Adjust temperature (-6.5 K/km) and pressure (hypsometric) from the ERA5
    model terrain height to the real site elevation.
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
        source = "ERA5 monthly files (bilinear interpolation)"
    df.index = pd.DatetimeIndex(df.index.get_level_values(-1) if isinstance(df.index, pd.MultiIndex) else df.index)
    df = df[~df.index.duplicated()].sort_index()
    missing_vars = [c for c in KEEP if c not in df]
    if missing_vars:
        raise SystemExit(f"ERA5 data lacks variables {missing_vars}")
    oro = d / f"{site_key}_orography.nc"
    if oro.exists():
        with xr.open_dataset(oro) as ds:
            zvar = "z" if "z" in ds else list(ds.data_vars)[0]
            z = float(_bilinear(ds[zvar], lat, lon).squeeze()) / G
    else:
        z = None
    return df, z, source


# ------------------------------------------------------------- conversion


def rh_from_dew(t_c, td_c):
    """Relative humidity (%) from Magnus formula over water (Alduchov & Eskridge 1996)."""
    a, b = 17.625, 243.04
    return np.clip(100 * np.exp(a * td_c / (b + td_c) - a * t_c / (b + t_c)), 1, 100)


def convert(df, lat, lon, model_z, site_z):
    """Return hourly DataFrame in UTC with EPW-ready physical quantities."""
    out = pd.DataFrame(index=df.index)
    dz = site_z - model_z
    t_k = df["t2m"] - 0.0065 * dz
    td_k = np.minimum(df["d2m"] - 0.0065 * dz, t_k)
    out["dry_bulb"] = t_k - 273.15
    out["dew_point"] = td_k - 273.15
    out["rh"] = rh_from_dew(out["dry_bulb"], out["dew_point"])
    t_mean = (df["t2m"] + t_k) / 2
    out["pressure"] = df["sp"] * np.exp(-G * dz / (287.05 * t_mean))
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


def write_epw(year, site, chosen, path, version, period):
    days = pd.date_range("2023-01-01", periods=8760, freq="h")  # 2023: non-leap, starts Sunday
    lines = [
        f"LOCATION,{site['name']},,{site['country']},ERA5-Shams,-,{site['lat']:.4f},{site['lon']:.4f},{site['tz']:.1f},{site['elevation_m']:.1f}",
        "DESIGN CONDITIONS,0",
        "TYPICAL/EXTREME PERIODS,0",
        "GROUND TEMPERATURES,0",
        "HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0",
        "COMMENTS 1," + CREDIT.replace(",", ";"),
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


def build(site_key, era5_dir, out_dir, point=None, suffix=""):
    site = dict(SITES[site_key])
    if point:
        site.update(point)
    df, model_z, source = load_era5(site_key, era5_dir, site["lat"], site["lon"])
    utc = convert(df, site["lat"], site["lon"], site["elevation_m"] if model_z is None else model_z, site["elevation_m"])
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
    period = f"{months[0][0]}-{months[0][1]:02d} to {months[-1][0]}-{months[-1][1]:02d}"
    stem = f"IRQ_{site['name']}_ERA5-Shams_{version}{suffix}"
    write_epw(year, site, chosen, out / f"{stem}.epw", version, period)
    summ = monthly_summary(year)
    summ.to_csv(out / f"{stem}_monthly.csv")
    report = {
        "release": version, "period": period, "site": site, "source": source, "era5_model_height_m": None if model_z is None else round(model_z, 1), "hours_loaded": len(df),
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
    a = ap.parse_args()
    print("wrote", build(a.site, a.era5, a.out))
    if a.compare_point:
        cp = SITES[a.site]["compare_point"]
        print("wrote", build(a.site, a.era5, a.out, point=cp, suffix="_airport"))


if __name__ == "__main__":
    main()
