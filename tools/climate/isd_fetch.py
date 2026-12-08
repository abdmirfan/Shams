"""Fetch and read NOAA ISD-Lite hourly station files for the stations in config.py.

Usage:  python tools/climate/isd_fetch.py [baghdad basra ...] [--out data/isd] [--years 2011 2025]

Source: ISD-Lite on the NOAA Open Data Dissemination bucket (public HTTPS, no key):
    https://noaa-isd-pds.s3.amazonaws.com/isd-lite/data/<year>/<USAF>-<WBAN>-<year>.gz
NCEI's own HTTPS copy (www.ncei.noaa.gov/pub/data/noaa/isd-lite/) was retired on 2026-07-31 and
is tried only as a fallback. ISD is superseded by GHCNh and has no data after 2025-08-24.

Licence: see docs/climate-licences.md. The non-U.S. (Iraqi) data carry the WMO Resolution 40
notice: files go to data/isd/ (git-ignored) and are never committed or shipped.

ISD-Lite format (one line per hour, UTC, whitespace separated, -9999 = missing):
    year month day hour  temp(0.1 C)  dewpoint(0.1 C)  slp(0.1 hPa)  wdir(deg)  wspd(0.1 m/s)
    sky-code  precip-1h(0.1 mm)  precip-6h(0.1 mm)
Each value is the observation closest to the top of the hour (NCEI ISD-Lite technical document).
"""
import argparse
import gzip
import io
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

from config import SITES, release

URLS = (
    "https://noaa-isd-pds.s3.amazonaws.com/isd-lite/data/{y}/{id}-{y}.gz",
    "https://www.ncei.noaa.gov/pub/data/noaa/isd-lite/{y}/{id}-{y}.gz",
)
COLS = ["year", "month", "day", "hour", "t", "td", "slp", "wdir", "wspd", "sky", "p1", "p6"]


def station_id(st):
    return f"{st['usaf']}-{st.get('wban', '99999')}"


def fetch_year(st, year, out_dir, retries=3):
    """Download one station-year; returns the path or None when the year does not exist."""
    sid = station_id(st)
    target = Path(out_dir) / f"{sid}-{year}.gz"
    if target.exists() and target.stat().st_size > 0:
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    for url in URLS:
        url = url.format(y=year, id=sid)
        for k in range(retries):
            try:
                with urllib.request.urlopen(url, timeout=60) as r:
                    data = r.read()
                gzip.decompress(data)  # integrity check before saving
                tmp = target.with_suffix(".part")
                tmp.write_bytes(data)
                tmp.replace(target)
                return target
            except urllib.error.HTTPError as e:
                if e.code in (403, 404):
                    break  # not on this server: try the next one
                time.sleep(2 * (k + 1))
            except (urllib.error.URLError, OSError, EOFError):
                time.sleep(2 * (k + 1))
    return None


def parse_isd_lite(raw):
    """bytes (gz or plain) or path -> DataFrame indexed by UTC hour with t, td (deg C), slp (hPa),
    wdir (deg), wspd (m/s). Missing values are NaN."""
    if isinstance(raw, (str, Path)):
        raw = Path(raw).read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    df = pd.read_csv(io.BytesIO(raw), sep=r"\s+", header=None, names=COLS, dtype=float)
    df = df.replace(-9999.0, np.nan)
    idx = pd.to_datetime(dict(year=df.year, month=df.month, day=df.day, hour=df.hour))
    out = pd.DataFrame({
        "t": df.t / 10, "td": df.td / 10, "slp": df.slp / 10, "wdir": df.wdir, "wspd": df.wspd / 10,
    })
    out.index = pd.DatetimeIndex(idx, name="time")
    return out[~out.index.duplicated()].sort_index()


def quality_control(obs, spike_c=8.0, max_gap_h=3):
    """Plausibility checks on top of NCEI's own QC. Returns (clean frame, counts of removed values).

    - range: -25 <= T <= 55 C (Iraq record low/high about -18 / 53.9 C), dew point -40..35 C;
    - isolated spikes: a report more than `spike_c` above (or below) BOTH neighbouring reports,
      each at most `max_gap_h` hours away. Up-and-back-down is required, so a real diurnal swing
      between 3-hourly reports or a sudden change that persists (front, dust storm) is kept.
      This catches the single bad minima seen in some station-based files;
    - dew point above air temperature by more than 0.5 K: dew point removed, the rest kept
      (0.5 K tolerates rounding to 0.1 C in both).
    """
    o = obs.copy()
    n = {}
    bad = (o.t < -25) | (o.t > 55)
    n["t_range"] = int(bad.sum()); o.loc[bad, "t"] = np.nan
    bad = (o.td < -40) | (o.td > 35)
    n["td_range"] = int(bad.sum()); o.loc[bad, "td"] = np.nan
    for c in ("t", "td"):
        s = o[c].dropna()
        t = s.index.to_series()
        d_prev, d_next = s - s.shift(1), s - s.shift(-1)
        close = ((t - t.shift(1)) <= pd.Timedelta(hours=max_gap_h)) & ((t.shift(-1) - t) <= pd.Timedelta(hours=max_gap_h))
        bad = close & (np.sign(d_prev) == np.sign(d_next)) & (np.minimum(d_prev.abs(), d_next.abs()) > spike_c)
        n[f"{c}_spike"] = int(bad.sum())
        o.loc[bad[bad].index, c] = np.nan
    bad = o.td > o.t + 0.5  # after the spike check, so a bad T does not also cost the dew point
    n["td_above_t"] = int(bad.sum()); o.loc[bad, "td"] = np.nan
    return o, n


def load_station(st, isd_dir, years):
    """Concatenate the downloaded years of one station (missing years skipped)."""
    parts = []
    for y in years:
        f = Path(isd_dir) / f"{station_id(st)}-{y}.gz"
        if f.exists():
            parts.append(parse_isd_lite(f))
    if not parts:
        raise SystemExit(f"No ISD-Lite files for {station_id(st)} in {isd_dir}; run isd_fetch.py first")
    return pd.concat(parts).sort_index()


def default_years():
    _, months = release()
    return list(range(months[0][0], min(months[-1][0], 2025) + 1))  # ISD ends 2025-08


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("sites", nargs="*")
    ap.add_argument("--out", default="data/isd")
    ap.add_argument("--years", nargs=2, type=int)
    ap.add_argument("--release", metavar="YYYY.N", help="release whose fixed data window to fetch, e.g. 2026.2 (required unless --years is given: never taken from today's date)")
    a = ap.parse_args()
    if not a.release and not a.years:
        ap.error("--release is required (or give --years)")
    if a.release:
        from config import pin_release
        pin_release(a.release)
    sites = a.sites or sorted(k for k, s in SITES.items() if "station" in s)
    years = list(range(a.years[0], a.years[1] + 1)) if a.years else default_years()
    for s in sites:
        st = SITES[s].get("station")
        if not st:
            print(f"{s}: no station in config.py, skipped")
            continue
        got = [y for y in years if fetch_year(st, y, Path(a.out) / s)]
        print(f"{s}: {st['name']} {station_id(st)}: {len(got)}/{len(years)} years", flush=True)
        if not got:
            print("  nothing downloaded (network blocked or station absent)", file=sys.stderr)


if __name__ == "__main__":
    main()
