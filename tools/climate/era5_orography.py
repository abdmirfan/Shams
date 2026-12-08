"""Download ERA5 model terrain height (surface geopotential, time-invariant) for Iraq.

Usage:  python tools/climate/era5_orography.py [--out data/era5]

One small NetCDF (about 45 x 45 grid points at 0.25 deg) covering every site and reference
station: data/era5/era5_orography.nc. build_epw.py reads it to adjust temperature, humidity and
pressure from the ERA5 terrain height to the real site elevation; for the time-series files it
uses the same grid point as the series (checked), for monthly files bilinear interpolation.

Geopotential z (m2/s2) / g = terrain height (m). ERA5 stores it with the analysis fields; it does
not change in time, so one hour is enough (2020-01-01 00 UTC). Same CDS key and licence
(CC-BY-4.0) as the other ERA5 downloads; needs ~/.cdsapirc.
"""
import argparse
from pathlib import Path

from config import DATASET, SITES

# N, W, S, E on the 0.25 deg grid, so the grid points match the time-series dataset's points.
AREA = [38.0, 38.0, 29.0, 49.0]


def covers_all_sites(area=AREA):
    n, w, s, e = area
    pts = [(v["lat"], v["lon"]) for v in SITES.values()] + [(v["station"]["lat"], v["station"]["lon"]) for v in SITES.values() if "station" in v]
    return all(s + 0.25 <= la <= n - 0.25 and w + 0.25 <= lo <= e - 0.25 for la, lo in pts)


def request():
    return {
        "product_type": ["reanalysis"], "variable": ["geopotential"],
        "year": ["2020"], "month": ["01"], "day": ["01"], "time": ["00:00"],
        "area": AREA, "data_format": "netcdf", "download_format": "unarchived",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/era5")
    a = ap.parse_args()
    if not covers_all_sites():
        raise SystemExit("AREA does not cover every site and station; widen it")
    target = Path(a.out) / "era5_orography.nc"
    if target.exists() and target.stat().st_size > 1000:
        print("already have", target)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    import cdsapi
    tmp = target.with_suffix(".part")
    cdsapi.Client(quiet=False, progress=False).retrieve(DATASET, request(), str(tmp))
    tmp.replace(target)
    import xarray as xr
    from build_epw import G
    with xr.open_dataset(target) as ds:
        z = ds["z"] / G
        print(f"ok {target}: {z.size} points, terrain {float(z.min()):.0f} to {float(z.max()):.0f} m")


if __name__ == "__main__":
    main()
