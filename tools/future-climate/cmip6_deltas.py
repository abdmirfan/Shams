"""
Monthly climate-change signals (deltas) from CMIP6 for Noor's built-in cities,
for morphing the ERA5 typical years into future weather files (Belcher,
Hacker & Powell 2005).

Data: the CMIP6 archive mirrored by the Pangeo/Google Cloud public dataset
(https://storage.googleapis.com/cmip6, zarr). Licence: the CMIP6 terms of use
(https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-2.html) say the licence in
the CMIP6 controlled vocabulary "supercedes the information stated in the
'license' global attribute" of each file; all groups relaxed to CC BY 4.0 or
CC0 in 2021-22 while older files still say CC BY-SA / CC BY-NC-SA. So a model
is used when its CV licence (WCRP-CMIP/CMIP6_CVs CMIP6_source_id.json,
license_info.id) is CC BY 4.0 or CC0 1.0; the file attributes are kept too.

For every model (one run each: r1i1p1f* when it exists) and scenario
(SSP2-4.5, SSP5-8.5), at each city (bilinear between the 4 surrounding grid
points; nearest point on curvilinear grids):
  baseline  = 2011-2025 (the ERA5 window of the 2026.x typical years; the
              historical run to 2014, then the scenario run)
  2050s     = 2041-2070,  2080s = 2071-2100 (30-year means, as CCWorldWeatherGen)
  delta per calendar month:
    tas, tasmax, tasmin : difference (K)
    hurs                : difference (percentage points)
    rsds, sfcWind       : ratio (future / baseline)
    psl                 : difference (Pa)

Resumable: each extracted series is cached in --cache as .npz.
Run:  python cmip6_deltas.py --out ../../data/future/cmip6-deltas.json [--models A,B] [--workers 8]
"""
import argparse, concurrent.futures as cf, datetime as dt, hashlib, json, os, re, sys, time, urllib.request
import numpy as np
import pandas as pd
import xarray as xr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "climate"))
from config import SITES  # noqa: E402

CATALOG = "https://storage.googleapis.com/cmip6/pangeo-cmip6.csv"
VARS = ["tas", "tasmax", "tasmin", "hurs", "rsds", "sfcWind", "psl"]
RATIO_VARS = {"rsds", "sfcWind"}
SCENARIOS = ["ssp245", "ssp585"]
BASE = (2011, 2025)
HORIZONS = {"2050": (2041, 2070), "2080": (2071, 2100)}
OPEN_LICENCE = re.compile(r"Creative Commons Attribution 4\.0|CC BY 4\.0|CC0|creativecommons\.org/(licenses/by/4\.0|publicdomain/zero)", re.I)


def https(zstore):
    return zstore.replace("gs://cmip6/", "https://storage.googleapis.com/cmip6/")


def pick_runs(cat):
    d = cat[(cat.table_id == "Amon") & cat.variable_id.isin(VARS) & cat.experiment_id.isin(["historical"] + SCENARIOS)]
    runs = {}
    for (src, mem), g in d.groupby(["source_id", "member_id"]):
        have = {(e, v): z for e, v, z in zip(g.experiment_id, g.variable_id, g.zstore)}
        if all((e, v) in have for e in ["historical"] + SCENARIOS for v in VARS):
            runs.setdefault(src, []).append((mem, have))
    def rank(mem):
        m = re.match(r"r(\d+)i(\d+)p(\d+)f(\d+)", mem)
        return tuple(int(x) for x in m.groups()) if m else (999,)
    return {src: sorted(v, key=lambda t: rank(t[0]))[0] for src, v in sorted(runs.items())}


def cities():
    return [(k, s["lat"], s["lon"]) for k, s in SITES.items()]


def extract(url, pts):
    """Monthly series at each point: (years, months, values[city, time]), plus attrs."""
    ds = xr.open_zarr(url, consolidated=True, decode_times=xr.coders.CFDatetimeCoder(use_cftime=True), chunks=None)
    var = [v for v in VARS if v in ds.data_vars][0]
    da = ds[var]
    if "height" in da.coords:
        da = da.drop_vars("height")
    t = da["time"].values
    years = np.array([x.year for x in t]); months = np.array([x.month for x in t])
    keep = (years >= BASE[0]) & (years <= 2100)
    da = da.isel(time=np.where(keep)[0])
    years, months = years[keep], months[keep]
    lat_name = "lat" if "lat" in da.dims else "latitude" if "latitude" in da.dims else None
    out = []
    if lat_name:
        lon_name = "lon" if "lon" in da.dims else "longitude"
        lons = da[lon_name].values
        for _, la, lo in pts:
            lo2 = lo % 360 if lons.max() > 180 else lo
            out.append(da.interp({lat_name: la, lon_name: lo2}, method="linear").values)
    else:  # curvilinear: nearest grid point
        la2 = ds["lat"].values if "lat" in ds else ds["latitude"].values
        lo2 = ds["lon"].values if "lon" in ds else ds["longitude"].values
        for _, la, lo in pts:
            lo_ = lo % 360 if np.nanmax(lo2) > 180 else lo
            dist = (la2 - la) ** 2 + ((lo2 - lo_) * np.cos(np.radians(la))) ** 2
            j, i = np.unravel_index(np.nanargmin(dist), dist.shape)
            dims = [d for d in da.dims if d != "time"]
            out.append(da.isel({dims[0]: j, dims[1]: i}).values)
    attrs = {k: str(ds.attrs.get(k, "")) for k in ["license", "source_id", "institution_id", "variant_label", "further_info_url", "tracking_id", "version"]}
    return years, months, np.array(out, dtype=np.float64), attrs


def cached(cache, key, fn):
    p = os.path.join(cache, hashlib.sha1(key.encode()).hexdigest()[:16] + ".npz")
    if os.path.exists(p):
        z = np.load(p, allow_pickle=False)
        return z["y"], z["m"], z["v"], json.loads(str(z["a"]))
    for attempt in range(4):
        try:
            y, m, v, a = fn()
            break
        except Exception as e:  # network hiccups
            if attempt == 3:
                raise
            time.sleep(5 * (attempt + 1))
    tmp = p + ".tmp.npz"
    np.savez(tmp, y=y, m=m, v=v, a=json.dumps(a))
    os.replace(tmp, p)
    return y, m, v, a


def climatology(y, m, v, span):
    sel = (y >= span[0]) & (y <= span[1])
    nyears = len(set(y[sel]))
    if nyears < span[1] - span[0] + 1 - 1:  # allow one missing year at the end (some runs stop in 2099)
        raise ValueError(f"only {nyears} years in {span}")
    return np.array([[np.nanmean(v[c][sel & (m == k)]) for k in range(1, 13)] for c in range(v.shape[0])])


CV_URL = "https://raw.githubusercontent.com/WCRP-CMIP/CMIP6_CVs/main/CMIP6_source_id.json"
_cv = None


def cv_licence(source_id):
    """Current licence of a model from the CMIP6 controlled vocabulary (cached in .cache/)."""
    global _cv
    if _cv is None:
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "CMIP6_source_id.json")
        if not os.path.exists(path):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with urllib.request.urlopen(CV_URL, timeout=60) as r, open(path, "wb") as fh:
                fh.write(r.read())
        with open(path, encoding="utf8") as fh:
            _cv = json.load(fh)["source_id"]
    li = _cv.get(source_id, {}).get("license_info", {})
    return {"id": li.get("id", "unknown"), "history": li.get("history", ""), "url": li.get("url", ""), "source": CV_URL}


def run_model(src, mem, stores, pts, cache):
    series, licences = {}, {}
    for exp in ["historical"] + SCENARIOS:
        for var in VARS:
            url = https(stores[(exp, var)])
            y, m, v, a = cached(cache, url, lambda u=url: extract(u, pts))
            series[(exp, var)] = (y, m, v)
            licences[f"{exp}/{var}"] = a
    cv = cv_licence(src)
    lic_ok = cv["id"] in ("CC BY 4.0", "CC0 1.0")
    result = {"member": mem, "licence_ok": bool(lic_ok), "licence": cv, "licences": sorted({a["license"] for a in licences.values()}),
              "versions": {k: a["version"] for k, a in licences.items()}, "deltas": {}}
    for sc in SCENARIOS:
        result["deltas"][sc] = {}
        for var in VARS:
            hy, hm, hv = series[("historical", var)]
            sy, sm, sv = series[(sc, var)]
            y = np.concatenate([hy[hy < 2015], sy[sy >= 2015]])
            m = np.concatenate([hm[hy < 2015], sm[sy >= 2015]])
            v = np.concatenate([hv[:, hy < 2015], sv[:, sy >= 2015]], axis=1)
            base = climatology(y, m, v, BASE)
            for hz, span in HORIZONS.items():
                fut = climatology(y, m, v, span)
                d = fut / base if var in RATIO_VARS else fut - base
                result["deltas"][sc].setdefault(hz, {})[var] = np.round(d, 4).tolist()
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--cache", default=os.path.join(HERE, ".cache"))
    ap.add_argument("--catalog", default=CATALOG)
    ap.add_argument("--models", default="")
    ap.add_argument("--workers", type=int, default=6)
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)
    cat = pd.read_csv(a.catalog)
    runs = pick_runs(cat)
    if a.models:
        runs = {k: v for k, v in runs.items() if k in a.models.split(",")}
    pts = cities()
    models, errors = {}, {}
    with cf.ThreadPoolExecutor(a.workers) as ex:
        futs = {ex.submit(run_model, src, mem, stores, pts, a.cache): src for src, (mem, stores) in runs.items()}
        for f in cf.as_completed(futs):
            src = futs[f]
            try:
                models[src] = f.result()
                print(f"done {src}", flush=True)
            except Exception as e:
                errors[src] = repr(e)[:300]
                print(f"FAILED {src}: {e!r}"[:400], flush=True)
    out = {
        "version": 1,
        "created": dt.date.today().isoformat(),
        "source": "CMIP6 (Eyring et al. 2016) via the Pangeo/Google Cloud public mirror; only CC BY 4.0 / CC0 runs are used by Noor",
        "baseline": list(BASE), "horizons": {k: list(v) for k, v in HORIZONS.items()},
        "variables": {v: ("ratio" if v in RATIO_VARS else "difference") for v in VARS},
        "cities": [{"key": k, "lat": la, "lon": lo} for k, la, lo in pts],
        "models": dict(sorted(models.items())),
        "errors": errors,
    }
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    print(f"wrote {a.out}: {len(models)} models, {len(errors)} failed")


if __name__ == "__main__":
    main()
