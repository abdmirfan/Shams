"""Download ERA5 hourly single-level data for one site, one file per month.

Usage:  python era5_download.py baghdad [--out D:/Shams/data/era5] [--workers 3]

Needs a CDS account with the ERA5 licence accepted and ~/.cdsapirc set up.
Already-downloaded months are skipped, so the script can simply be re-run
after an interruption or failure.
"""
import argparse
import concurrent.futures as cf
import os
import sys
import time
from pathlib import Path

import cdsapi

from config import DATASET, SITES, VARIABLES, download_months, pin_release, release


def request(site, year, month, area):
    return {
        "product_type": ["reanalysis"],
        "variable": VARIABLES,
        "year": [str(year)],
        "month": [f"{month:02d}"],
        "day": [f"{d:02d}" for d in range(1, 32)],
        "time": [f"{h:02d}:00" for h in range(24)],
        "area": area,
        "data_format": "netcdf",
        "download_format": "unarchived",
    }


def fetch(site, year, month, area, out_dir, tries=4):
    target = out_dir / f"{site}_{year}_{month:02d}.nc"
    if target.exists() and target.stat().st_size > 1000:
        return f"skip {target.name}"
    tmp = target.with_suffix(".part")
    print(f"     request {target.name}", flush=True)
    client = cdsapi.Client(quiet=False, progress=False)  # one per thread; queue status goes to stderr
    for attempt in range(1, tries + 1):
        try:
            t0 = time.time()
            client.retrieve(DATASET, request(site, year, month, area), str(tmp))
            os.replace(tmp, target)
            return f"ok   {target.name} ({target.stat().st_size/1e6:.1f} MB, {time.time()-t0:.0f} s)"
        except Exception as e:  # noqa: BLE001 - report and retry
            msg = str(e).splitlines()[0][:200]
            if attempt == tries:
                return f"FAIL {target.name}: {msg}"
            time.sleep(30 * attempt)


def fetch_orography(client, area, out_dir, site):
    target = out_dir / f"{site}_orography.nc"
    if target.exists():
        return
    client.retrieve(DATASET, {
        "product_type": ["reanalysis"], "variable": ["geopotential"],
        "year": ["2020"], "month": ["01"], "day": ["01"], "time": ["00:00"],
        "area": area, "data_format": "netcdf", "download_format": "unarchived",
    }, str(target))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("site", choices=sorted(SITES))
    ap.add_argument("--out", default="data/era5")
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--release", metavar="YYYY.N", required=True,
                    help="release whose fixed data window to fetch, e.g. 2026.2 (required: never taken from today's date)")
    a = ap.parse_args()
    pin_release(a.release)
    site = SITES[a.site]
    out_dir = Path(a.out) / a.site
    out_dir.mkdir(parents=True, exist_ok=True)
    version, window = release()
    jobs = download_months(window)
    print(f"release {version}: {window[0][0]}-{window[0][1]:02d} to {window[-1][0]}-{window[-1][1]:02d}", flush=True)
    failed = 0
    with cf.ThreadPoolExecutor(a.workers) as ex:
        futs = [ex.submit(fetch, a.site, y, m, site["area"], out_dir) for y, m in jobs]
        for i, f in enumerate(cf.as_completed(futs), 1):
            line = f.result()
            failed += line.startswith("FAIL")
            print(f"[{i}/{len(jobs)}] {line}", flush=True)
    print("fetching orography (terrain height)", flush=True)
    fetch_orography(cdsapi.Client(quiet=True, progress=False), site["area"], out_dir, a.site)
    print("DONE" if not failed else f"DONE with {failed} failures; re-run to retry them")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
