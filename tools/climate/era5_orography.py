"""Download ERA5 model terrain height (surface geopotential, time-invariant) for Iraq.

Usage:  python tools/climate/era5_orography.py [--out data/era5] [--source auto|arco|cds] [--cds-wait-min 30] [--cds-job ID] [--force]

One small NetCDF (37 x 45 grid points at 0.25 deg) covering every site and reference station:
data/era5/era5_orography.nc. build_epw.py reads it to adjust temperature, humidity and pressure
from the ERA5 terrain height to the real site elevation; for the time-series files it uses the
same grid point as the series (checked), for monthly files bilinear interpolation.

Geopotential z (m2/s2) / g = terrain height (m). It does not change in time, so one hour is
enough (2020-01-01 00 UTC). Both sources serve the same ERA5 field (Copernicus C3S / ECMWF,
CC-BY-4.0):
- arco: ARCO-ERA5, Google's public copy of ERA5 (anonymous HTTPS, no key, no queue). One
  ~4 MB request, seconds. Needs numcodecs (pip install numcodecs).
- cds:  Copernicus Climate Data Store; needs ~/.cdsapirc. A one-field request can sit in the CDS
  queue for hours (2026-12-08: still "accepted" after 4.7 h), so the wait is capped.
auto (default) tries ARCO first and falls back to CDS. Whatever the source, the file is checked
(grid, coverage of every site, finite, plausible heights) before it replaces anything.
"""
import argparse
import datetime as dt
import time
import urllib.request
from pathlib import Path

import numpy as np

from config import DATASET, SITES

# N, W, S, E on the 0.25 deg grid, so the grid points match the time-series dataset's points.
AREA = [38.0, 38.0, 29.0, 49.0]
G = 9.80665
ARCO = "https://storage.googleapis.com/gcp-public-data-arco-era5/ar/full_37-1h-0p25deg-chunk-1.zarr-v3"
HOUR = dt.datetime(2020, 1, 1)
# Iraq's ERA5 terrain is about -10 m (Gulf) to 2,600 m (Zagros); anything far outside is a bad file.
PLAUSIBLE_M = (-100.0, 4500.0)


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


def check(path, area=AREA):
    """Open a written file and refuse it unless it is a usable terrain field for every site.
    Returns (n_points, min_m, max_m)."""
    import xarray as xr
    n, w, s, e = area
    with xr.open_dataset(path) as ds:
        zvar = "z" if "z" in ds else list(ds.data_vars)[0]
        da = ds[zvar]
        for d in [d for d in da.dims if d not in ("latitude", "longitude")]:
            da = da.isel({d: 0})
        lat, lon = da["latitude"].values, da["longitude"].values
        if lat.min() > s + 1e-6 or lat.max() < n - 1e-6 or lon.min() > w + 1e-6 or lon.max() < e - 1e-6:
            raise ValueError(f"{path}: grid {lat.min()}..{lat.max()} N, {lon.min()}..{lon.max()} E does not cover {area}")
        if not np.allclose(np.diff(np.sort(lat)), 0.25, atol=1e-4) or not np.allclose(np.diff(lon), 0.25, atol=1e-4):
            raise ValueError(f"{path}: not the 0.25 deg ERA5 grid")
        h = da.values.astype("float64") / G
        if not np.isfinite(h).all():
            raise ValueError(f"{path}: missing values in the terrain field")
        lo_m, hi_m = float(h.min()), float(h.max())
        if lo_m < PLAUSIBLE_M[0] or hi_m > PLAUSIBLE_M[1]:
            raise ValueError(f"{path}: terrain {lo_m:.0f} to {hi_m:.0f} m is not plausible for Iraq (wrong units or field?)")
        return h.size, lo_m, hi_m


def _get(url, timeout=60, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=timeout) as r:
                return r.read()
        except OSError:
            if i == tries - 1:
                raise
            time.sleep(2 ** i)


def from_arco(dest, area=AREA, get=_get):
    """Crop ERA5 surface geopotential from the ARCO-ERA5 Zarr store and write it as NetCDF."""
    import xarray as xr
    from numcodecs import Blosc
    codec = Blosc()
    lat = np.frombuffer(codec.decode(get(f"{ARCO}/latitude/0")), "<f4")
    lon = np.frombuffer(codec.decode(get(f"{ARCO}/longitude/0")), "<f4")
    t = int((HOUR - dt.datetime(1900, 1, 1)).total_seconds() // 3600)  # store's time axis: hours since 1900
    z = np.frombuffer(codec.decode(get(f"{ARCO}/geopotential_at_surface/{t}.0.0")), "<f4").reshape(lat.size, lon.size)
    n, w, s, e = area
    li = np.where((lat <= n + 1e-6) & (lat >= s - 1e-6))[0]
    lo = np.where((lon >= w - 1e-6) & (lon <= e + 1e-6))[0]
    sub = z[np.ix_(li, lo)].astype("float32")
    ds = xr.Dataset({"z": (("valid_time", "latitude", "longitude"), sub[None])},
                    coords={"valid_time": [np.datetime64(HOUR, "s")],
                            "latitude": lat[li].astype("float64"), "longitude": lon[lo].astype("float64")})
    ds["z"].attrs = {"units": "m**2 s**-2", "long_name": "Geopotential", "standard_name": "geopotential"}
    ds.attrs = {"source": f"ERA5 (Copernicus C3S/ECMWF, CC-BY-4.0) surface geopotential {HOUR:%Y-%m-%dT%H} UTC via "
                          f"ARCO-ERA5 {ARCO} (geopotential_at_surface, time index {t}); cropped to {area}"}
    ds.to_netcdf(dest)


def from_cds(dest, wait_min, job=None):
    """CDS request with a capped wait, so a stuck queue never blocks the build for hours. job: id
    of an earlier request to collect instead of queueing a new one (printed on every run)."""
    import cdsapi
    client = cdsapi.Client(quiet=True, progress=False).client  # ecmwf.datastores client; reads ~/.cdsapirc
    r = client.get_remote(job) if job else client.submit(DATASET, request())
    print(f"CDS job {r.request_id}: waiting up to {wait_min:g} min (rerun with --cds-job {r.request_id} to collect it later)")
    deadline, pause = time.monotonic() + wait_min * 60, 5
    while True:
        state = r.status
        if state == "successful":
            r.download(str(dest))
            return
        if state in ("failed", "rejected", "dismissed", "deleted"):
            raise RuntimeError(f"CDS job {r.request_id} {state}")
        if time.monotonic() > deadline:
            raise TimeoutError(f"CDS job {r.request_id} still '{state}' after {wait_min:g} min (left queued on the server)")
        time.sleep(pause)
        pause = min(pause * 2, 60)


def fetch(target, source="auto", wait_min=30, job=None, arco=from_arco, cds=from_cds):
    """Write a checked terrain file to target. Never leaves a half-written or unchecked file."""
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    order = {"auto": ["arco", "cds"], "arco": ["arco"], "cds": ["cds"]}[source]
    errors = []
    for name in order:
        tmp = target.with_suffix(f".{name}.part")
        tmp.unlink(missing_ok=True)
        try:
            arco(tmp) if name == "arco" else cds(tmp, wait_min, job)
            stats = check(tmp)
        except Exception as e:  # try the next source; report every failure if all fail
            errors.append(f"{name}: {type(e).__name__}: {e}")
            print(f"{name} failed: {e}")
            tmp.unlink(missing_ok=True)
            continue
        tmp.replace(target)
        return name, stats
    raise SystemExit("no terrain file:\n  " + "\n  ".join(errors))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/era5")
    ap.add_argument("--source", choices=["auto", "arco", "cds"], default="auto",
                    help="auto (default): ARCO-ERA5, then CDS")
    ap.add_argument("--cds-wait-min", type=float, default=30, help="longest wait for a queued CDS job (minutes)")
    ap.add_argument("--cds-job", help="collect this earlier CDS request instead of queueing a new one")
    ap.add_argument("--force", action="store_true", help="replace an existing file")
    a = ap.parse_args()
    if not covers_all_sites():
        raise SystemExit("AREA does not cover every site and station; widen it")
    target = Path(a.out) / "era5_orography.nc"
    if target.exists() and not a.force:
        try:
            npts, lo, hi = check(target)
            print(f"already have {target} ({npts} points, terrain {lo:.0f} to {hi:.0f} m)")
            return
        except Exception as e:
            print(f"existing {target} is not usable ({e}); fetching again")
    name, (npts, lo, hi) = fetch(target, a.source, a.cds_wait_min, a.cds_job)
    print(f"ok {target} from {name}: {npts} points, terrain {lo:.0f} to {hi:.0f} m")


if __name__ == "__main__":
    main()
