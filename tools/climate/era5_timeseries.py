"""Fast alternative to era5_download.py: the ERA5 hourly *time-series* dataset
(ARCO, single grid point, served without the MARS queue).

Usage:  python era5_timeseries.py baghdad [--out data/era5]
        python era5_timeseries.py baghdad --station   # ERA5 T, Td, p at the reference station

Same ERA5 data (CC-BY), but the nearest 0.25-degree grid point is used instead
of bilinear interpolation, and terrain height is not included (build_epw.py
then skips the small elevation adjustment unless an orography file exists).
"""
import argparse
from pathlib import Path

import cdsapi

from config import SITES, STATION_VARIABLES, VARIABLES, download_months, pin_release, release, station_timeseries_name, timeseries_name

DATASET = "reanalysis-era5-single-levels-timeseries"


def _finish(tmp, target):
    """CDS may send a ZIP (one NetCDF per variable group) instead of a NetCDF.
    Unzip it and merge the parts into one file."""
    with open(tmp, "rb") as f:
        is_zip = f.read(2) == b"PK"
    if not is_zip:
        tmp.replace(target)
        return
    import tempfile
    import zipfile
    import xarray as xr
    with tempfile.TemporaryDirectory() as d, zipfile.ZipFile(tmp) as z:
        names = [n for n in z.namelist() if n.endswith(".nc")]
        if not names:
            raise SystemExit("CDS ZIP holds no NetCDF file")
        for n in names:
            z.extract(n, d)
        parts = [xr.open_dataset(Path(d) / n) for n in names]
        try:
            xr.merge(parts, compat="override", join="outer").to_netcdf(target)
        finally:
            for p in parts:
                p.close()
    tmp.unlink()
    print(f"unzipped {len(names)} part(s)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("site", choices=sorted(SITES))
    ap.add_argument("--out", default="data/era5")
    ap.add_argument("--station", action="store_true",
                    help="fetch T, Td and pressure at the site's reference station (config.STATIONS) for bias_correct.py")
    ap.add_argument("--release", metavar="YYYY.N", required=True,
                    help="release whose fixed data window to fetch, e.g. 2026.2 (required: never taken from today's date)")
    a = ap.parse_args()
    pin_release(a.release)
    site = SITES[a.site]
    if a.station:
        if "station" not in site:
            raise SystemExit(f"{a.site} has no reference station in config.py")
        site = site["station"]
    version, window = release()
    months = download_months(window)
    (y0, m0), (y1, m1) = months[0], months[-1]
    import calendar
    last_day = calendar.monthrange(y1, m1)[1]
    out = Path(a.out) / a.site
    out.mkdir(parents=True, exist_ok=True)
    target = out / (station_timeseries_name if a.station else timeseries_name)(a.site, months)
    if target.exists() and target.stat().st_size > 1000:
        print("already have", target.name)
        return
    print(f"release {version}: requesting {y0}-{m0:02d}-01 to {y1}-{m1:02d}-{last_day} at {site['lat']}, {site['lon']}", flush=True)
    req = {
        "variable": STATION_VARIABLES if a.station else VARIABLES,
        "location": {"latitude": site["lat"], "longitude": site["lon"]},
        "date": [f"{y0}-{m0:02d}-01/{y1}-{m1:02d}-{last_day:02d}"],
        "data_format": "netcdf",
    }
    tmp = target.with_suffix(".part")
    cdsapi.Client(quiet=False, progress=False).retrieve(DATASET, req, str(tmp))
    _finish(tmp, target)
    print("ok", target.name, f"{target.stat().st_size/1e6:.1f} MB")


if __name__ == "__main__":
    main()
