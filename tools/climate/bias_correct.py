"""Station bias correction of ERA5 temperature and humidity by empirical quantile mapping.

    python tools/climate/bias_correct.py fit baghdad [--hours all|synoptic] [--folds 5]
    python tools/climate/bias_correct.py epw-vs-station data/epw/2026.2 [sites...]

Method (documented on the Methods page, "Weather data"):

* Training pairs: hourly ISD-Lite observations at the city's reference station
  (config.STATIONS) and ERA5 at the station's nearest grid point, converted exactly like the
  city series (build_epw.thermo: same Magnus formula, same elevation adjustment, here to the
  station's elevation), over the years both cover (ISD ends 2025-08). UTC hours; only hours with
  both values. Station reports are quality-controlled first (isd_fetch.quality_control).
* Variables: dry-bulb temperature (deg C) and relative humidity (%). Dew point is not mapped; it is
  recomputed from corrected T and RH, so T >= Td always holds.
* Month-by-hour tables: for calendar month m and UTC hour h, samples are pooled over the month
  plus `pad_days` either side (default 15) and hours h-1..h+1 (circular), then
  P = 99 probabilities 1 %..99 % are taken. The correction is the quantile difference
  delta_mh(p) = Q_obs(p) - Q_era5(p); it is smoothed with a 1-2-1 kernel across neighbouring
  hours and months (both circular).
  Hours without observations (3-hourly stations; or --hours synoptic, which keeps only the
  00/06/12/18 UTC reports, see docs/climate-licences.md) get delta interpolated linearly across
  hours (circular).
* Mapping: for a value x of month m, hour h: p = F_era5,mh(x) from the ERA5 quantiles of all
  training hours; y = x + delta_mh(p). Target quantiles are forced monotonic. Tails: outside the
  1 %..99 % range the correction of the nearest end quantile is used unchanged (constant
  extrapolation, Boe et al. 2007, Int. J. Climatol. 27:1643-1655), so extremes keep their
  distance from the ERA5 tail and no new records are invented. To avoid steps at month joins,
  y is a linear blend of the two month tables around each hour's position (weights by days
  from the month centres).
* RH after mapping is bounded to 1..100 %.
* Cross-validation: years are split into `folds` contiguous blocks; each block is held out, the
  tables are fitted on the other years and applied to the held-out ERA5; errors before/after are
  reported (bias, RMSE, quantile error of the month-by-hour distributions, daily max/min bias).

Order in the pipeline (build_epw.py --station-correction): ERA5 -> elevation adjustment ->
quantile mapping of every hour of the 15-year record -> ISO 15927-4 typical-month selection.
Correcting before selection matters: ISO 15927-4 ranks each candidate month by how close its
daily-mean distribution is to the long-term one; the mapping changes those distributions, so
selecting first would pick months that are typical of the uncorrected climate. Mapping the full
record also keeps the statistic the correction was fitted on (all hours of all years).
"""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

PROBS = np.linspace(0.01, 0.99, 99)
VARS = ("t", "rh")
SYNOPTIC_HOURS = (0, 6, 12, 18)
MONTH_DAYS = np.array([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])
MONTH_START = np.concatenate([[0], np.cumsum(MONTH_DAYS)[:-1]])          # day-of-year (0-based, no leap)
MONTH_CENTRE = MONTH_START + MONTH_DAYS / 2.0


# ------------------------------------------------------------------ humidity

A, B = 17.625, 243.04  # Magnus over water (Alduchov & Eskridge 1996), same as build_epw.rh_from_dew


def rh_from_dew(t_c, td_c):
    t_c, td_c = np.asarray(t_c, float), np.asarray(td_c, float)
    return 100 * np.exp(A * td_c / (B + td_c) - A * t_c / (B + t_c))


def dew_from_rh(t_c, rh):
    """Inverse Magnus: dew point (deg C) from T (deg C) and RH (%)."""
    t_c = np.asarray(t_c, float)
    g = np.log(np.clip(np.asarray(rh, float), 0.1, 100) / 100) + A * t_c / (B + t_c)
    return B * g / (A - g)


# ------------------------------------------------------------ calendar helpers


def _doy(idx):
    """Day of year 0..364.99 (Feb 29 folded onto Feb 28), fractional with the hour."""
    idx = pd.DatetimeIndex(idx)
    d = MONTH_START[idx.month - 1] + np.minimum(idx.day - 1, MONTH_DAYS[idx.month - 1] - 1)
    return d + idx.hour / 24.0


def _month_window_mask(doy, m, pad_days):
    """Samples whose day-of-year lies in month m (1..12) widened by pad_days, circular."""
    lo = MONTH_START[m - 1] - pad_days
    hi = MONTH_START[m - 1] + MONTH_DAYS[m - 1] + pad_days
    d = np.asarray(doy)
    return ((d >= lo) & (d < hi)) | ((d + 365 >= lo) & (d + 365 < hi)) | ((d - 365 >= lo) & (d - 365 < hi))


def _hour_mask(hours, h, half):
    dh = np.abs(((np.asarray(hours) - h) + 12) % 24 - 12)
    return dh <= half


def _smooth_circular(a, axis):
    return 0.25 * np.roll(a, 1, axis) + 0.5 * a + 0.25 * np.roll(a, -1, axis)


def _fill_hours(delta, have):
    """delta [12, 24, P] with rows missing where have[m, h] is False: circular linear interpolation
    across hours within each month."""
    out = delta.copy()
    for m in range(12):
        hs = np.flatnonzero(have[m])
        if len(hs) == 0:
            continue
        if len(hs) == 1:
            out[m, :] = delta[m, hs[0]]
            continue
        ext = np.concatenate([hs - 24, hs, hs + 24])
        vals = np.concatenate([delta[m, hs]] * 3)
        for h in range(24):
            if have[m, h]:
                continue
            j = np.searchsorted(ext, h)
            h0, h1 = ext[j - 1], ext[j]
            w = (h - h0) / (h1 - h0)
            out[m, h] = (1 - w) * vals[j - 1] + w * vals[j]
    return out


# --------------------------------------------------------------------- fitting


def fit(pairs, era5_all, var, pad_days=15, hour_half=1, min_n=150, hours=None, smooth=True):
    """Fit month-by-hour quantile tables for one variable.

    pairs: DataFrame (UTC index) with columns `mod` and `obs` (only hours with both).
    era5_all: Series of ERA5 values over the training period, every hour (for F_era5).
    hours: restrict observations to these UTC hours (e.g. SYNOPTIC_HOURS).
    Returns a dict with arrays q_mod [12,24,P], delta [12,24,P] and counts n [12,24].
    """
    pairs = pairs.dropna()
    if hours is not None:
        pairs = pairs[np.isin(pairs.index.hour, hours)]
    era5_all = era5_all.dropna()
    p_doy, p_hour = _doy(pairs.index), pairs.index.hour.to_numpy()
    a_doy, a_hour = _doy(era5_all.index), era5_all.index.hour.to_numpy()
    mod, obs, allv = pairs["mod"].to_numpy(), pairs["obs"].to_numpy(), era5_all.to_numpy()
    P = len(PROBS)
    q_mod = np.full((12, 24, P), np.nan)
    delta = np.zeros((12, 24, P))
    n = np.zeros((12, 24), int)
    have = np.zeros((12, 24), bool)
    for m in range(1, 13):
        pm = _month_window_mask(p_doy, m, pad_days)
        am = _month_window_mask(a_doy, m, pad_days)
        for h in range(24):
            sa = am & _hour_mask(a_hour, h, hour_half)
            q_mod[m - 1, h] = np.quantile(allv[sa], PROBS)
            # Pair window: only the hour itself when the station reports at it; neighbours are
            # used to fill a thin bin but a missing hour stays missing (filled by interpolation).
            if not np.any(pm & (p_hour == h)):
                continue
            sp = pm & _hour_mask(p_hour, h, hour_half)
            n[m - 1, h] = int(sp.sum())
            if n[m - 1, h] < min_n:
                continue
            delta[m - 1, h] = np.quantile(obs[sp], PROBS) - np.quantile(mod[sp], PROBS)
            have[m - 1, h] = True
    if not have.any():
        raise ValueError(f"{var}: no month-hour bin has {min_n} paired values")
    delta = _fill_hours(delta, have)
    # Months with no data at all: interpolate across months (circular) from the neighbours.
    full = have.any(axis=1)
    if not full.all():
        ms = np.flatnonzero(full)
        for m in np.flatnonzero(~full):
            prev = ms[ms < m][-1] if (ms < m).any() else ms[-1] - 12
            nxt = ms[ms > m][0] if (ms > m).any() else ms[0] + 12
            w = (m - prev) / (nxt - prev)
            delta[m] = (1 - w) * delta[prev % 12] + w * delta[nxt % 12]
    if smooth:
        delta = _smooth_circular(_smooth_circular(delta, 1), 0)
    target = np.maximum.accumulate(q_mod + delta, axis=2)  # monotone target quantiles
    return {"var": var, "q_mod": q_mod, "delta": target - q_mod, "n": n, "have": have,
            "pad_days": pad_days, "hour_half": hour_half, "min_n": min_n,
            "hours": None if hours is None else list(hours)}


def _map_one(x, q_mod, delta):
    """Map values x with one table row (P quantiles). Constant extrapolation beyond the ends."""
    qm = q_mod + np.arange(len(q_mod)) * 1e-9  # strictly increasing for interp (ties at RH 100 %)
    p = np.interp(x, qm, PROBS, left=PROBS[0], right=PROBS[-1])
    return x + np.interp(p, PROBS, delta)


def apply(series, table):
    """Apply a fitted table to a Series (UTC index). Month tables are blended linearly by the
    distance of each hour from the month centres."""
    x = series.to_numpy(float)
    idx = series.index
    doy = _doy(idx)
    hour = idx.hour.to_numpy()
    # neighbour months and weights
    m0 = np.searchsorted(MONTH_CENTRE, doy, side="right") - 1  # -1 before Jan centre
    m1 = m0 + 1
    c0 = np.where(m0 >= 0, MONTH_CENTRE[m0 % 12], MONTH_CENTRE[11] - 365)
    c1 = np.where(m1 <= 11, MONTH_CENTRE[m1 % 12], MONTH_CENTRE[0] + 365)
    w = (doy - c0) / (c1 - c0)
    m0, m1 = m0 % 12, m1 % 12
    y = np.full_like(x, np.nan)
    ok = ~np.isnan(x)
    for m in range(12):
        for h in range(24):
            for mm, ww in ((m0, 1 - w), (m1, w)):
                s = ok & (mm == m) & (hour == h)
                if not s.any():
                    continue
                part = _map_one(x[s], table["q_mod"][m, h], table["delta"][m, h]) * ww[s]
                y[s] = np.where(np.isnan(y[s]), part, y[s] + part)
    return pd.Series(y, index=idx, name=series.name)


def correct_frame(df, tables):
    """Correct a frame with dry_bulb and dew_point (deg C): T and RH mapped, Td recomputed."""
    out = df.copy()
    t_new = apply(df["dry_bulb"], tables["t"]) if "t" in tables else df["dry_bulb"]
    rh_old = np.clip(rh_from_dew(df["dry_bulb"], df["dew_point"]), 1, 100)
    rh_new = apply(pd.Series(rh_old, index=df.index), tables["rh"]) if "rh" in tables else pd.Series(rh_old, index=df.index)
    rh_new = np.clip(rh_new.to_numpy(), 1, 100)
    out["dry_bulb"] = t_new.to_numpy()
    out["rh"] = rh_new
    out["dew_point"] = np.minimum(dew_from_rh(out["dry_bulb"].to_numpy(), rh_new), out["dry_bulb"].to_numpy())
    return out


# ------------------------------------------------------------------ evaluation


def metrics(pred, obs, probs=(0.05, 0.25, 0.5, 0.75, 0.95)):
    """Errors of `pred` against `obs` (aligned Series, same UTC index)."""
    d = pd.DataFrame({"p": pred, "o": obs}).dropna()
    e = d.p - d.o
    res = {"n": int(len(d)), "bias": float(e.mean()), "rmse": float(np.sqrt((e ** 2).mean()))}
    qerr, mbias = [], []
    for m in range(1, 13):
        dm = d[d.index.month == m]
        if len(dm):
            mbias.append(abs(dm.p.mean() - dm.o.mean()))
        for h in range(24):
            s = dm[dm.index.hour == h]
            if len(s) >= 30:
                qerr.append(np.abs(np.quantile(s.p, probs) - np.quantile(s.o, probs)).mean())
    res["quantile_mae"] = float(np.mean(qerr)) if qerr else float("nan")
    res["month_bias_max"] = float(np.max(mbias)) if mbias else float("nan")
    daily = d.resample("D").agg(["max", "min", "count"])
    full = daily[("o", "count")] >= 8  # days with at least 8 reports (3-hourly stations)
    if full.any():
        res["dmax_bias"] = float((daily[("p", "max")] - daily[("o", "max")])[full].mean())
        res["dmin_bias"] = float((daily[("p", "min")] - daily[("o", "min")])[full].mean())
    return res


def cross_validate(pairs_by_var, era5_by_var, folds=5, **kw):
    """Leave-block-of-years-out CV. Returns {var: {"before": metrics, "after": metrics, "folds": [...]}}."""
    years = sorted(set().union(*[set(p.index.year) for p in pairs_by_var.values()]))
    blocks = [list(b) for b in np.array_split(np.array(years), min(folds, len(years))) if len(b)]
    out = {}
    for var, pairs in pairs_by_var.items():
        allv = era5_by_var[var]
        preds = []
        for b in blocks:
            train = pairs[~np.isin(pairs.index.year, b)]
            test = pairs[np.isin(pairs.index.year, b)]
            if test.empty or train.empty:
                continue
            tab = fit(train, allv[~np.isin(allv.index.year, b)], var, **kw)
            y = apply(test["mod"], tab)
            if var == "rh":
                y = y.clip(1, 100)
            preds.append(y)
        pred = pd.concat(preds).sort_index()
        test_all = pairs.loc[pred.index]
        out[var] = {"before": metrics(test_all["mod"], test_all["obs"]), "after": metrics(pred, test_all["obs"]),
                    "blocks": [[int(y) for y in b] for b in blocks]}
    return out


# --------------------------------------------------------------------- storage


def save_tables(tables, path, meta):
    data = {"meta": meta, "probs": PROBS.tolist(), "tables": {}}
    for v, t in tables.items():
        data["tables"][v] = {k: (t[k].round(4).tolist() if isinstance(t[k], np.ndarray) and t[k].dtype.kind == "f"
                                 else t[k].tolist() if isinstance(t[k], np.ndarray) else t[k]) for k in t}
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(data), encoding="utf-8")


def load_tables(path):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not np.allclose(data["probs"], PROBS):
        raise SystemExit(f"{path}: probability grid differs from this version of bias_correct.py")
    tables = {}
    for v, t in data["tables"].items():
        tables[v] = {k: (np.array(x) if isinstance(x, list) and k in ("q_mod", "delta", "n", "have") else x) for k, x in t.items()}
    return tables, data["meta"]


# ----------------------------------------------------------------- training data


def training_pairs(site_key, era5_dir="data/era5", isd_dir="data/isd", hours=None):
    """Pair QC'd ISD-Lite with ERA5 at the station (elevation-adjusted to the station)."""
    import build_epw
    from config import SITES
    from isd_fetch import default_years, load_station, quality_control
    st = SITES[site_key]["station"]
    era5, grid, model_z = build_epw.load_station_era5(site_key, era5_dir)
    thermo = build_epw.thermo(era5, model_z, st["elevation_m"])
    obs, qc = quality_control(load_station(st, Path(isd_dir) / site_key, default_years()))
    last_obs = obs.dropna(how="all").index.max()
    first_obs = obs.dropna(how="all").index.min()
    thermo = thermo[(thermo.index >= first_obs) & (thermo.index <= last_obs)]
    obs = obs.reindex(thermo.index)
    rh_obs = rh_from_dew(obs.t, obs.td)
    rh_mod = np.clip(rh_from_dew(thermo.dry_bulb, thermo.dew_point), 1, 100)
    pairs = {
        "t": pd.DataFrame({"mod": thermo.dry_bulb, "obs": obs.t}).dropna(),
        # explicit index: with numpy >= 2.5 np.clip returns a bare array for a Series (dates lost)
        "rh": pd.DataFrame({"mod": np.asarray(rh_mod), "obs": np.clip(np.asarray(rh_obs), 1, 100)},
                           index=thermo.index).dropna(),
    }
    if hours is not None:
        pairs = {v: p[np.isin(p.index.hour, hours)] for v, p in pairs.items()}
    era5_all = {"t": thermo.dry_bulb, "rh": pd.Series(rh_mod, index=thermo.index)}
    info = {"station": st, "era5_grid_point": grid, "era5_model_height_m": model_z, "qc_removed": qc,
            "obs_first": str(first_obs), "obs_last": str(last_obs),
            "pairs": {v: int(len(p)) for v, p in pairs.items()}}
    return pairs, era5_all, info


def cmd_fit(a):
    from config import pin_release, release
    pin_release(a.release)  # required: a correction table is trained on its release's window
    version, _ = release()
    hours = SYNOPTIC_HOURS if a.hours == "synoptic" else None
    pairs, era5_all, info = training_pairs(a.site, a.era5, a.isd, hours)
    kw = dict(pad_days=a.pad_days, min_n=a.min_n)
    cv = cross_validate(pairs, era5_all, folds=a.folds, **kw)
    tables = {v: fit(pairs[v], era5_all[v], v, hours=hours, **kw) for v in VARS}
    meta = {"site": a.site, "release": version, "hours": a.hours, **info, "cv": cv,
            "elevation": info["era5_model_height_m"] is not None,
            "method": "month-by-hour empirical quantile mapping (bias_correct.py)", **kw}
    out = Path(a.out) / version / f"{a.site}_qm.json"
    save_tables(tables, out, meta)
    print(json.dumps({"site": a.site, "pairs": info["pairs"], "cv": cv}, indent=1, default=str))
    print("wrote", out)


def cmd_epw_vs_station(a):
    """Our EPW (typical year) against the station's climatology at the reported hours: monthly
    mean T and RH differences. Diagnostic only; nothing is written to the release."""
    from config import SITES
    from dni_check import read_epw
    from isd_fetch import default_years, load_station, quality_control
    sites = a.sites or [k for k in SITES if "station" in SITES[k]]
    rows = []
    for s in sites:
        name = SITES[s]["name"]
        files = sorted(Path(a.folder).glob(f"IRQ_{name}_ERA5-Shams_*.epw"))
        if not files:
            continue
        loc, epw = read_epw(files[0])
        lines = files[0].read_text(encoding="utf-8").splitlines()[8:]
        epw["dew_point"] = [float(r.split(",")[7]) for r in lines]
        epw.index = epw.index - pd.Timedelta(hours=loc["tz"])  # hour-ending local -> UTC
        try:
            obs, _ = quality_control(load_station(SITES[s]["station"], Path(a.isd) / s, default_years()))
        except SystemExit:
            continue
        obs = obs.dropna(subset=["t"])
        # month-by-hour means, only cells with >= 100 reports (ignores sporadic off-hour reports),
        # then the mean over those hours: the comparison is not biased by the station's report times
        rh_o = pd.Series(np.clip(rh_from_dew(obs.t, obs.td), 1, 100), index=obs.index)
        rh_e = pd.Series(np.clip(rh_from_dew(epw.dry_bulb, epw.dew_point), 1, 100), index=epw.index)
        key_o = [obs.index.month.rename("m"), obs.index.hour.rename("h")]
        key_e = [epw.index.month.rename("m"), epw.index.hour.rename("h")]
        cnt = obs.t.groupby(key_o).count()
        cells = cnt[cnt >= 100].index
        dt = (epw.dry_bulb.groupby(key_e).mean() - obs.t.groupby(key_o).mean()).reindex(cells)
        dr = (rh_e.groupby(key_e).mean() - rh_o.groupby(key_o).mean()).reindex(cells)
        mt, mr = dt.groupby(level=0).mean(), dr.groupby(level=0).mean()
        obs_h = set(cells.get_level_values(1))
        rows.append({"site": s, "station": SITES[s]["station"]["name"], "hours": len(obs_h), "obs_n": len(obs),
                     "dT_annual": round(float(mt.mean()), 2), "dT_min_month": round(float(mt.min()), 2),
                     "dT_max_month": round(float(mt.max()), 2), "dRH_annual": round(float(mr.mean()), 1),
                     "dRH_min_month": round(float(mr.min()), 1), "dRH_max_month": round(float(mr.max()), 1)})
    df = pd.DataFrame(rows)
    print(df.to_string(index=False))
    return df


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fit")
    f.add_argument("site")
    f.add_argument("--hours", choices=("all", "synoptic"), default="all")
    f.add_argument("--folds", type=int, default=5)
    f.add_argument("--pad-days", type=int, default=15)
    f.add_argument("--min-n", type=int, default=150)
    f.add_argument("--era5", default="data/era5")
    f.add_argument("--isd", default="data/isd")
    f.add_argument("--out", default="data/corrections")
    f.add_argument("--release", metavar="YYYY.N", required=True,
                   help="release whose fixed data window to fetch, e.g. 2026.2 (required: never taken from today's date)")

    f.set_defaults(func=cmd_fit)
    e = sub.add_parser("epw-vs-station")
    e.add_argument("folder")
    e.add_argument("sites", nargs="*")
    e.add_argument("--isd", default="data/isd")
    e.set_defaults(func=cmd_epw_vs_station)
    a = ap.parse_args()
    a.func(a)


if __name__ == "__main__":
    main()
