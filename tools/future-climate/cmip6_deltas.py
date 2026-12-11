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

Controlled vocabulary (licences, institutions, data citations) is read from
WCRP-CMIP/CMIP6_CVs at a PINNED commit (CV_COMMIT), recorded in the output:
  CMIP6_source_id.json           licence, institution_id per model
  CMIP6_institution_id.json      institution names
  docs/CMIP6_source_id_citation.html
                                 the CMIP6 Citation Service data references
                                 (author et al. (year). <inst> <model> model output
                                 prepared for CMIP6 <activity>. ESGF. doi:10.22033/ESGF/CMIP6.n)
The citations used are those of the activity (CMIP for historical, ScenarioMIP
for ssp245/ssp585) and the institution_id of the zarr stores actually read.

For every model (one run each: r1i1p1f* when it exists) and scenario
(SSP2-4.5, SSP5-8.5), at each city:
  interpolation: bilinear between the 4 surrounding grid points, weighted by
              the land fraction of each point (sftlf, fx) when the model
              publishes sftlf on the same grid: w_i * land_i / sum(w_j * land_j)
              (all-land neighbourhoods: plain bilinear). Without sftlf: plain
              bilinear. Curvilinear grids: nearest point (nearest point with
              >= 50 % land when sftlf exists). The method per model is recorded.
  baseline  = 2011-2025 (the ERA5 window of the 2026.x typical years; the
              historical run to 2014, then the scenario run)
  2050s     = 2041-2070,  2080s = 2071-2100 (30-year means, as CCWorldWeatherGen)
  delta per calendar month:
    tas, tasmax, tasmin : difference (K)
    hurs                : difference (percentage points)
    clt                 : difference (percentage points of cloud cover)
    rsds, sfcWind       : ratio (future / baseline)
    psl                 : difference (Pa)

Output (--out): the delta JSON, with "sha256" = SHA-256 of the canonical JSON
of the whole file without the keys "sha256" and "created" (keys sorted, no
spaces, integral floats written as integers, i.e. what JSON.stringify gives
in JavaScript with sorted keys). The app uses it as the delta-file version.
Next to it: cmip6-credits.json (the small attribution table the panel loads
on the UI thread) and CMIP6-CREDITS.txt (the full citation list, for the
credits / third-party notices).

Resumable: each extracted series is cached in --cache as .npz.
Run:  python cmip6_deltas.py --out ../../data/future/cmip6-deltas.json [--models A,B] [--workers 8]
"""
import argparse, concurrent.futures as cf, datetime as dt, hashlib, html, json, os, re, sys, time, urllib.request
import numpy as np
import pandas as pd
import xarray as xr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "climate"))
from config import SITES  # noqa: E402

FORMAT_VERSION = 2
CATALOG = "https://storage.googleapis.com/cmip6/pangeo-cmip6.csv"
VARS = ["tas", "tasmax", "tasmin", "hurs", "clt", "rsds", "sfcWind", "psl"]
RATIO_VARS = {"rsds", "sfcWind"}
SCENARIOS = ["ssp245", "ssp585"]
ACTIVITY = {"historical": "CMIP", "ssp245": "ScenarioMIP", "ssp585": "ScenarioMIP"}
BASE = (2011, 2025)
HORIZONS = {"2050": (2041, 2070), "2080": (2071, 2100)}

CV_REPO = "https://github.com/WCRP-CMIP/CMIP6_CVs"
CV_COMMIT = "78a465a7dabb01e357928ea223bc5da871a6e6dc"  # main on 2026-12-11 (git ls-remote)
CV_RAW = f"https://raw.githubusercontent.com/WCRP-CMIP/CMIP6_CVs/{CV_COMMIT}/"
CV_FILES = ["CMIP6_source_id.json", "CMIP6_institution_id.json", "docs/CMIP6_source_id_citation.html"]

LICENCE_URL = {"CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/", "CC0 1.0": "https://creativecommons.org/publicdomain/zero/1.0/"}

# Text the CMIP6 Terms of Use 6.2 ask for (https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-2.html).
ACKNOWLEDGEMENT = (
    "We acknowledge the World Climate Research Programme, which, through its Working Group on Coupled Modelling, "
    "coordinated and promoted CMIP6. We thank the climate modeling groups for producing and making available their "
    "model output, the Earth System Grid Federation (ESGF) for archiving the data and providing access, and the "
    "multiple funding agencies who support CMIP6 and ESGF."
)
REFERENCES = [
    {"key": "Eyring2016", "text": "Eyring, V., Bony, S., Meehl, G. A., Senior, C. A., Stevens, B., Stouffer, R. J., and Taylor, K. E. (2016). "
     "Overview of the Coupled Model Intercomparison Project Phase 6 (CMIP6) experimental design and organization. "
     "Geoscientific Model Development 9, 1937-1958.", "doi": "10.5194/gmd-9-1937-2016"},
    {"key": "ONeill2016", "text": "O'Neill, B. C., Tebaldi, C., van Vuuren, D. P., Eyring, V., Friedlingstein, P., Hurtt, G., Knutti, R., "
     "Kriegler, E., Lamarque, J.-F., Lowe, J., Meehl, G. A., Moss, R., Riahi, K., and Sanderson, B. M. (2016). "
     "The Scenario Model Intercomparison Project (ScenarioMIP) for CMIP6. Geoscientific Model Development 9, 3461-3482.",
     "doi": "10.5194/gmd-9-3461-2016"},
]


def https(zstore):
    return zstore.replace("gs://cmip6/", "https://storage.googleapis.com/cmip6/")


def store_parts(zstore):
    """gs://cmip6/CMIP6/<activity>/<institution>/<source>/<experiment>/<member>/<table>/<var>/<grid>/<version>/"""
    p = zstore.rstrip("/").split("/")
    return {"activity": p[-9], "institution": p[-8], "grid": p[-2], "version": p[-1]}


def pick_runs(cat):
    """Best-ranked member per model with every (experiment, variable); exactly one zarr store each."""
    d = cat[(cat.table_id == "Amon") & cat.variable_id.isin(VARS) & cat.experiment_id.isin(["historical"] + SCENARIOS)]
    runs = {}
    for (src, mem), g in d.groupby(["source_id", "member_id"]):
        have = {}
        for e, v, z in zip(g.experiment_id, g.variable_id, g.zstore):
            have.setdefault((e, v), []).append(z)
        if all((e, v) in have for e in ["historical"] + SCENARIOS for v in VARS):
            runs.setdefault(src, []).append((mem, have))

    def rank(mem):
        m = re.match(r"r(\d+)i(\d+)p(\d+)f(\d+)", mem)
        return tuple(int(x) for x in m.groups()) if m else (999,)
    out = {}
    for src, v in sorted(runs.items()):
        mem, have = sorted(v, key=lambda t: rank(t[0]))[0]
        dup = {f"{e}/{var}": zs for (e, var), zs in have.items() if len(zs) > 1}
        if dup:  # several grids or versions for one variable: refuse to pick one silently
            raise ValueError(f"{src} {mem}: duplicate catalog entries {dup}")
        grids = {store_parts(zs[0])["grid"] for zs in have.values()}
        if len(grids) > 1:
            raise ValueError(f"{src} {mem}: mixed grids {sorted(grids)}")
        out[src] = (mem, {k: zs[0] for k, zs in have.items()})
    return out


def pick_sftlf(cat, src, mem, grid):
    """Land-area fraction (fx sftlf) of the model on the same grid: same member first, then any."""
    r = cat[(cat.source_id == src) & (cat.table_id == "fx") & (cat.variable_id == "sftlf") & (cat.grid_label == grid)]
    if not len(r):
        return None
    same = r[r.member_id == mem]
    r = same if len(same) else r
    pref = {"historical": 0, "piControl": 1}
    r = r.assign(_p=[pref.get(e, 2) for e in r.experiment_id]).sort_values(["_p", "experiment_id", "member_id", "zstore"])
    return r.zstore.iloc[0]


def cities():
    return [(k, s["lat"], s["lon"]) for k, s in SITES.items()]


def _bracket(coord, x):
    """Indices (i0, i1) and weight of i1 for linear interpolation along a sorted 1-D coordinate."""
    asc = coord[-1] > coord[0]
    c = coord if asc else coord[::-1]
    k = int(np.searchsorted(c, x))
    k = min(max(k, 1), len(c) - 1)
    i0, i1 = k - 1, k
    w = (x - c[i0]) / (c[i1] - c[i0])
    if not asc:
        i0, i1 = len(c) - 1 - i0, len(c) - 1 - i1
    return i0, i1, float(w)


def land_grid(url):
    if not url:
        return None
    ds = xr.open_zarr(url, consolidated=True)
    f = ds["sftlf"].squeeze(drop=True).load()
    vals = f.values.astype(np.float64)
    if np.nanmax(vals) > 1.5:  # percent
        vals = vals / 100.0
    return f, np.nan_to_num(vals, nan=0.0)


def extract(url, pts, land_url=None):
    """Monthly series at each point: (years, months, plain[city, time], land[city, time], attrs).
    plain: bilinear (curvilinear: nearest). land: land-fraction weighted (see module doc), or = plain."""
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
    lg = land_grid(land_url)
    lat_name = "lat" if "lat" in da.dims else "latitude" if "latitude" in da.dims else None
    plain, landw, how = [], [], []
    if lat_name:
        lon_name = "lon" if "lon" in da.dims else "longitude"
        lats, lons = da[lat_name].values, da[lon_name].values
        land = None
        if lg is not None:
            f, fv = lg
            fl = f[lat_name].values if lat_name in f.dims else None
            fo = f[lon_name].values if lon_name in f.dims else None
            if fl is not None and fo is not None and fl.shape == lats.shape and fo.shape == lons.shape \
                    and np.allclose(fl, lats, atol=1e-3) and np.allclose(fo, lons, atol=1e-3):
                land = f.transpose(lat_name, lon_name).values.astype(np.float64)
                land = np.nan_to_num(land / 100.0 if np.nanmax(land) > 1.5 else land, nan=0.0)
        for _, la, lo in pts:
            lo2 = lo % 360 if lons.max() > 180 else lo
            a0, a1, wa = _bracket(lats, la)
            b0, b1, wb = _bracket(lons, lo2)
            sub = da.isel({lat_name: [a0, a1], lon_name: [b0, b1]}).transpose("time", lat_name, lon_name).values.astype(np.float64)
            w = np.array([[(1 - wa) * (1 - wb), (1 - wa) * wb], [wa * (1 - wb), wa * wb]])
            p = np.einsum("tij,ij->t", sub, w)
            plain.append(p)
            if land is not None:
                lf = land[np.ix_([a0, a1], [b0, b1])]
                wl = w * lf
                if wl.sum() > 1e-9:
                    landw.append(np.einsum("tij,ij->t", sub, wl / wl.sum()))
                    how.append(f"land-weighted bilinear (land {float((w * lf).sum()) * 100:.0f} %)")
                    continue
            landw.append(p)
            how.append("bilinear")
    else:  # curvilinear: nearest grid point
        la2 = ds["lat"].values if "lat" in ds else ds["latitude"].values
        lo2 = ds["lon"].values if "lon" in ds else ds["longitude"].values
        dims = [d for d in da.dims if d != "time"]
        land = lg[1] if lg is not None and lg[1].shape == la2.shape else None
        for _, la, lo in pts:
            lo_ = lo % 360 if np.nanmax(lo2) > 180 else lo
            dist = (la2 - la) ** 2 + ((lo2 - lo_) * np.cos(np.radians(la))) ** 2
            j, i = np.unravel_index(np.nanargmin(dist), dist.shape)
            p = da.isel({dims[0]: j, dims[1]: i}).values.astype(np.float64)
            plain.append(p)
            if land is not None:
                order = np.argsort(np.where(np.isfinite(dist), dist, np.inf), axis=None)[:4]
                cand = [np.unravel_index(o, dist.shape) for o in order if land[np.unravel_index(o, dist.shape)] >= 0.5]
                if cand:
                    jj, ii = cand[0]
                    landw.append(da.isel({dims[0]: jj, dims[1]: ii}).values.astype(np.float64))
                    how.append("nearest land point")
                    continue
            landw.append(p)
            how.append("nearest point")
    attrs = {k: str(ds.attrs.get(k, "")) for k in ["license", "source_id", "institution_id", "variant_label", "further_info_url", "tracking_id", "version"]}
    attrs["interp"] = how
    return years, months, np.array(plain), np.array(landw), attrs


def cached(cache, key, fn):
    p = os.path.join(cache, hashlib.sha1(key.encode()).hexdigest()[:16] + ".npz")
    if os.path.exists(p):
        z = np.load(p, allow_pickle=False)
        return z["y"], z["m"], z["v"], z["vl"], json.loads(str(z["a"]))
    for attempt in range(4):
        try:
            y, m, v, vl, a = fn()
            break
        except Exception:  # network hiccups
            if attempt == 3:
                raise
            time.sleep(5 * (attempt + 1))
    tmp = p + ".tmp.npz"
    np.savez(tmp, y=y, m=m, v=v, vl=vl, a=json.dumps(a))
    os.replace(tmp, p)
    return y, m, v, vl, a


def climatology(y, m, v, span):
    sel = (y >= span[0]) & (y <= span[1])
    nyears = len(set(y[sel]))
    allowed = 1 if span[1] == 2100 else 0  # some runs stop in 2099; the baseline must be complete
    if nyears < span[1] - span[0] + 1 - allowed:
        raise ValueError(f"only {nyears} years in {span}")
    return np.array([[np.nanmean(v[c][sel & (m == k)]) for k in range(1, 13)] for c in range(v.shape[0])])


# ---- controlled vocabulary (pinned) -------------------------------------------------------------

_cv = {}


def cv_file(name, cache):
    """A CMIP6_CVs file at CV_COMMIT (cached in <cache>/cv-<commit>/)."""
    if name in _cv:
        return _cv[name]
    path = os.path.join(cache, f"cv-{CV_COMMIT[:12]}", name.replace("/", "_"))
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with urllib.request.urlopen(CV_RAW + name, timeout=60) as r:
            data = r.read()
        with open(path + ".tmp", "wb") as fh:
            fh.write(data)
        os.replace(path + ".tmp", path)
    with open(path, encoding="utf8") as fh:
        txt = fh.read()
    _cv[name] = json.loads(txt) if name.endswith(".json") else txt
    return _cv[name]


def cv_licence(source_id, cache):
    li = cv_file("CMIP6_source_id.json", cache)["source_id"].get(source_id, {}).get("license_info", {})
    return {"id": li.get("id", "unknown"), "history": li.get("history", ""), "url": li.get("url", ""),
            "source": CV_RAW + "CMIP6_source_id.json"}


def cv_citations(cache):
    """(source_id, institution_id, activity_id) -> {text, doi} from the CMIP6 Citation Service table."""
    t = cv_file("docs/CMIP6_source_id_citation.html", cache)
    rows = re.findall(r"<tr>\s*<td>(.*?)</td>\s*<td>(.*?)</td>\s*<td>(.*?)</td>\s*<td>(.*?)</td>\s*<td>(.*?)</td>\s*<td>(.*?)</td>\s*</tr>", t, re.S)
    out = {}
    for src, inst, act, ref, _lic, _doi in rows:
        ref = html.unescape(re.sub(r"<[^>]+>", "", ref)).strip()
        m = re.search(r"doi:\s*(?:https?://doi\.org/)?(10\.22033/ESGF/CMIP6\.\d+)", ref)
        key = (html.unescape(src).strip(), html.unescape(inst).strip(), html.unescape(act).strip())
        if key in out:
            raise ValueError(f"duplicate citation row {key}")
        text = re.sub(r"\s*doi:\s*https?://doi\.org/10\.22033/ESGF/CMIP6\.\d+\s*$", "", ref).strip()
        out[key] = {"text": text, "doi": m.group(1) if m else ""}
    return out


def institutions(source_id, cache):
    ids = cv_file("CMIP6_source_id.json", cache)["source_id"][source_id]["institution_id"]
    names = cv_file("CMIP6_institution_id.json", cache)["institution_id"]
    return [{"id": i, "name": names.get(i, "")} for i in ids]


# ---- per model --------------------------------------------------------------------------------

def run_model(src, mem, stores, pts, cache, cat, cites):
    grid = store_parts(next(iter(stores.values())))["grid"]
    sftlf = pick_sftlf(cat, src, mem, grid)
    series, attrs = {}, {}
    for exp in ["historical"] + SCENARIOS:
        for var in VARS:
            url = https(stores[(exp, var)])
            lurl = https(sftlf) if sftlf else None
            y, m, v, vl, a = cached(cache, f"v2|{url}|{lurl}", lambda u=url, l=lurl: extract(u, pts, l))
            series[(exp, var)] = (y, m, vl)
            attrs[f"{exp}/{var}"] = a
    lic = cv_licence(src, cache)
    lic_ok = lic["id"] in ("CC BY 4.0", "CC0 1.0")
    used = sorted({(ACTIVITY[exp], store_parts(z)["institution"]) for (exp, _v), z in stores.items()})
    citations = []
    for act, inst in used:
        c = cites.get((src, inst, act))
        if c is None:
            raise ValueError(f"no CMIP6 Citation Service entry for {src} {inst} {act}")
        citations.append({"activity": act, "institution": inst, **c})
    interp = attrs["historical/tas"]["interp"]
    result = {
        "member": mem, "grid": grid, "licence_ok": bool(lic_ok), "licence": lic,
        "licences": sorted({a["license"] for a in attrs.values()}),
        "institutions": institutions(src, cache),
        "citations": citations,
        "sftlf": sftlf or "",
        "interpolation": {k: h for (k, _la, _lo), h in zip(pts, interp)},
        "versions": {k: a["version"] for k, a in attrs.items()},
        "deltas": {},
    }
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


# ---- canonical hash and credits ------------------------------------------------------------------

def js_numbers(o):
    """Integral floats as ints, so json.dumps writes numbers as JavaScript's JSON.stringify does."""
    if isinstance(o, float):
        if o != o or o in (float("inf"), float("-inf")):
            raise ValueError("non-finite number")
        if o.is_integer():
            return int(o)
        if abs(o) < 1e-6 or abs(o) >= 1e16:  # where Python's repr and JavaScript's differ
            raise ValueError(f"number {o!r} has no shared canonical form")
        return o
    if isinstance(o, dict):
        return {k: js_numbers(v) for k, v in o.items()}
    if isinstance(o, list):
        return [js_numbers(v) for v in o]
    return o


def canonical_sha256(obj):
    body = {k: v for k, v in obj.items() if k not in ("sha256", "created")}
    s = json.dumps(js_numbers(body), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(s.encode("utf8")).hexdigest()


def credits_text(out):
    """Full CMIP6 credit list (plain text, English): for Methods / credits / THIRD_PARTY_NOTICES."""
    L = []
    L.append("CMIP6 climate-model data in Noor's Future climate panel")
    L.append("")
    L.append("Noor's future weather files contain data derived from CMIP6 model output (the CMIP6 multi-model ensemble; "
             "Eyring et al. 2016). Changes by Noor: monthly change factors (2041-2070 and 2071-2100 against 2011-2025; "
             "SSP2-4.5 and SSP5-8.5) interpolated to the cities, averaged over the models, and applied to Noor's ERA5 "
             "typical years by morphing (Belcher, Hacker and Powell 2005). The CMIP6 data producers are not responsible "
             "for these changes or for any use of the result.")
    L.append("")
    L.append("Licences (CMIP6 controlled vocabulary, which supersedes the files' own 'license' attributes): "
             "CC BY 4.0, https://creativecommons.org/licenses/by/4.0/ ; models licensed CC0 1.0, "
             "https://creativecommons.org/publicdomain/zero/1.0/ , are marked.")
    L.append("")
    L.append("Acknowledgement (CMIP6 Terms of Use): " + ACKNOWLEDGEMENT)
    L.append("")
    L.append("References:")
    for r in out["references"]:
        L.append(f"  {r['text']} https://doi.org/{r['doi']}")
    L.append("")
    L.append("Models, institutions and data citations (CMIP6 Citation Service, via WCRP-CMIP/CMIP6_CVs "
             f"commit {CV_COMMIT}):")
    for name, m in out["models"].items():
        if not m["licence_ok"]:
            continue
        inst = "; ".join(f"{i['id']} ({i['name']})" for i in m["institutions"])
        L.append(f"- {name} [{m['licence']['id']}{', ' + LICENCE_URL.get(m['licence']['id'], '')}], run {m['member']}. {inst}")
        for c in m["citations"]:
            L.append(f"    {c['text']} https://doi.org/{c['doi']}")
    return "\n".join(L) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--cache", default=os.path.join(HERE, ".cache"))
    ap.add_argument("--catalog", default=CATALOG, help="URL or a local copy of the Pangeo catalog (the JSON records the URL)")
    ap.add_argument("--models", default="")
    ap.add_argument("--workers", type=int, default=6)
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)
    cat = pd.read_csv(a.catalog)
    runs = pick_runs(cat)
    if a.models:
        runs = {k: v for k, v in runs.items() if k in a.models.split(",")}
    pts = cities()
    cites = cv_citations(a.cache)
    cv_file("CMIP6_source_id.json", a.cache); cv_file("CMIP6_institution_id.json", a.cache)
    models, errors = {}, {}
    with cf.ThreadPoolExecutor(a.workers) as ex:
        futs = {ex.submit(run_model, src, mem, stores, pts, a.cache, cat, cites): src for src, (mem, stores) in runs.items()}
        for f in cf.as_completed(futs):
            src = futs[f]
            try:
                models[src] = f.result()
                print(f"done {src}", flush=True)
            except Exception as e:
                errors[src] = repr(e)[:300]
                print(f"FAILED {src}: {e!r}"[:400], flush=True)
    out = {
        "version": FORMAT_VERSION,
        "created": dt.date.today().isoformat(),
        "source": "CMIP6 (Eyring et al. 2016) via the Pangeo/Google Cloud public mirror; only CC BY 4.0 / CC0 runs are used by Noor",
        "catalog": CATALOG,
        "cv": {"repo": CV_REPO, "commit": CV_COMMIT, "files": [CV_RAW + f for f in CV_FILES]},
        "licenceUrls": LICENCE_URL,
        "acknowledgement": ACKNOWLEDGEMENT,
        "references": REFERENCES,
        "baseline": list(BASE), "horizons": {k: list(v) for k, v in HORIZONS.items()},
        "variables": {v: ("ratio" if v in RATIO_VARS else "difference") for v in VARS},
        "cities": [{"key": k, "lat": la, "lon": lo} for k, la, lo in pts],
        "models": dict(sorted(models.items())),
        "errors": errors,
    }
    out["sha256"] = canonical_sha256(out)
    outdir = os.path.dirname(os.path.abspath(a.out))
    os.makedirs(outdir, exist_ok=True)
    with open(a.out, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    text = credits_text(out)
    with open(os.path.join(outdir, "CMIP6-CREDITS.txt"), "w", encoding="utf8") as fh:
        fh.write(text)
    small = {
        "deltaSha256": out["sha256"], "cv": out["cv"], "licenceUrls": LICENCE_URL, "acknowledgement": ACKNOWLEDGEMENT,
        "references": REFERENCES,
        "models": {n: {"licence": m["licence"]["id"], "institutions": [i["id"] for i in m["institutions"]],
                       "citations": [{"activity": c["activity"], "doi": c["doi"]} for c in m["citations"]]}
                   for n, m in out["models"].items() if m["licence_ok"]},
        "text": text,
    }
    with open(os.path.join(outdir, "cmip6-credits.json"), "w", encoding="utf8") as fh:
        json.dump(small, fh, ensure_ascii=False, indent=1)
    print(f"wrote {a.out}: {len(models)} models, {len(errors)} failed; sha256 {out['sha256']}")


if __name__ == "__main__":
    main()
