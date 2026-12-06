"""Fast alternative to era5_download.py: the ERA5 hourly *time-series* dataset
(ARCO, single grid point, served without the MARS queue).

Usage:  python era5_timeseries.py baghdad [--out data/era5]

Same ERA5 data (CC-BY), but the nearest 0.25-degree grid point is used instead
of bilinear interpolation, and terrain height is not included (build_epw.py
then skips the small elevation adjustment unless an orography file exists).
"""
import argparse
from pathlib import Path

import cdsapi

from config import SITES, VARIABLES, download_months, release

DATASET = "reanalysis-era5-single-levels-timeseries"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("site", choices=sorted(SITES))
    ap.add_argument("--out", default="data/era5")
    a = ap.parse_args()
    site = SITES[a.site]
    version, window = release()
    months = download_months(window)
    (y0, m0), (y1, m1) = months[0], months[-1]
    import calendar
    last_day = calendar.monthrange(y1, m1)[1]
    out = Path(a.out) / a.site
    out.mkdir(parents=True, exist_ok=True)
    target = out / f"{a.site}_timeseries_{y0}{m0:02d}-{y1}{m1:02d}.nc"
    if target.exists() and target.stat().st_size > 1000:
        print("already have", target.name)
        return
    print(f"release {version}: requesting {y0}-{m0:02d}-01 to {y1}-{m1:02d}-{last_day} at {site['lat']}, {site['lon']}", flush=True)
    req = {
        "variable": VARIABLES,
        "location": {"latitude": site["lat"], "longitude": site["lon"]},
        "date": [f"{y0}-{m0:02d}-01/{y1}-{m1:02d}-{last_day:02d}"],
        "data_format": "netcdf",
    }
    tmp = target.with_suffix(".part")
    cdsapi.Client(quiet=False, progress=False).retrieve(DATASET, req, str(tmp))
    tmp.replace(target)
    print("ok", target.name, f"{target.stat().st_size/1e6:.1f} MB")


if __name__ == "__main__":
    main()
