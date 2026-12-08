"""Tests for the climate tools (synthetic data; no network, no ERA5, no station files).

Run from the repo root:  python -m pytest tools/climate/tests -q
"""
import gzip
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import bias_correct as bc  # noqa: E402
import build_epw  # noqa: E402
import dni_check  # noqa: E402
import isd_fetch  # noqa: E402
from config import SITES  # noqa: E402

REPO = HERE.parents[2]


# ----------------------------------------------------------------- synthetic climate


def synthetic(years=range(2011, 2021), seed=1):
    """'Observed' hourly T/RH with seasonal and diurnal cycles, and an 'ERA5' that is a distorted
    copy: too warm at night, too cool by day, too smooth, too humid, plus its own noise."""
    rng = np.random.default_rng(seed)
    idx = pd.date_range(f"{years[0]}-01-01", f"{years[-1]}-12-31 23:00", freq="h")
    doy = idx.dayofyear.to_numpy()
    hr = idx.hour.to_numpy()
    season = -np.cos(2 * np.pi * (doy - 15) / 365)
    diurnal = -np.cos(2 * np.pi * (hr - 3) / 24)  # UTC; max ~12 UTC (15 local)
    weather = pd.Series(rng.normal(0, 1, len(idx))).rolling(72, min_periods=1).mean().to_numpy() * 6
    t_obs = 23 + 12 * season + (7 + 2 * season) * diurnal + weather + rng.normal(0, 0.8, len(idx))
    rh_obs = np.clip(45 - 25 * season - 12 * diurnal - 1.5 * weather + rng.normal(0, 4, len(idx)), 3, 100)
    t_mod = 24 + 11 * season + 0.7 * (7 + 2 * season) * diurnal + 0.8 * weather + rng.normal(0, 0.8, len(idx))
    rh_mod = np.clip(rh_obs * 0.8 + 12 + rng.normal(0, 3, len(idx)), 1, 100)
    return pd.DataFrame({"t_obs": t_obs, "t_mod": t_mod, "rh_obs": rh_obs, "rh_mod": rh_mod}, index=idx)


def pairs_of(df, var, hours=None):
    p = pd.DataFrame({"mod": df[f"{var}_mod"], "obs": df[f"{var}_obs"]})
    if hours is not None:
        p = p[np.isin(p.index.hour, hours)]
    return p


# ------------------------------------------------------------------ quantile mapping


def test_identity_gives_no_correction():
    df = synthetic(range(2011, 2015))
    p = pd.DataFrame({"mod": df.t_mod, "obs": df.t_mod})
    tab = bc.fit(p, df.t_mod, "t")
    y = bc.apply(df.t_mod, tab)
    assert np.abs(y - df.t_mod).max() < 1e-6


def test_constant_offset_is_removed():
    df = synthetic(range(2011, 2015))
    p = pd.DataFrame({"mod": df.t_obs + 2.0, "obs": df.t_obs})
    tab = bc.fit(p, df.t_obs + 2.0, "t")
    y = bc.apply(df.t_obs + 2.0, tab)
    assert abs((y - df.t_obs).mean()) < 0.01
    assert np.abs(y - df.t_obs).max() < 0.05


def test_cross_validation_improves_distribution():
    df = synthetic()
    pairs = {"t": pairs_of(df, "t"), "rh": pairs_of(df, "rh")}
    allv = {"t": df.t_mod, "rh": df.rh_mod}
    cv = bc.cross_validate(pairs, allv, folds=5)
    for v in ("t", "rh"):
        b, a = cv[v]["before"], cv[v]["after"]
        assert a["quantile_mae"] < 0.35 * b["quantile_mae"], (v, b, a)
        assert abs(a["bias"]) < 0.25 * abs(b["bias"]) + 0.05
    # daily extremes: ERA5 too smooth -> Tmax too low, Tmin too high; mapping fixes both
    assert abs(cv["t"]["after"]["dmax_bias"]) < 0.5 * abs(cv["t"]["before"]["dmax_bias"])
    assert abs(cv["t"]["after"]["dmin_bias"]) < 0.5 * abs(cv["t"]["before"]["dmin_bias"])


def test_three_hourly_station_fills_all_hours():
    df = synthetic(range(2011, 2017))
    hours = list(range(0, 24, 3))
    tab = bc.fit(pairs_of(df, "t", hours), df.t_mod, "t", hours=hours)
    assert tab["have"][:, hours].all() and not tab["have"][:, 1].any()
    # interpolated hour 1 lies between hours 0 and 3 at the median
    mid = len(bc.PROBS) // 2
    d0, d1, d3 = tab["delta"][6, 0, mid], tab["delta"][6, 1, mid], tab["delta"][6, 3, mid]
    assert min(d0, d3) - 0.3 <= d1 <= max(d0, d3) + 0.3
    # correction at the non-reported hours still helps
    y = bc.apply(df.t_mod, tab)
    off = ~np.isin(df.index.hour, hours)
    before = abs(df.t_mod[off].mean() - df.t_obs[off].mean())
    after = abs(y[off].mean() - df.t_obs[off].mean())
    assert after < 0.3 * before


def test_synoptic_only_training_cv():
    df = synthetic()
    hours = list(bc.SYNOPTIC_HOURS)
    tab = bc.fit(pairs_of(df, "t", hours), df.t_mod, "t", hours=hours)
    y = bc.apply(df.t_mod, tab)
    m_before = bc.metrics(df.t_mod, df.t_obs)
    m_after = bc.metrics(y, df.t_obs)
    assert m_after["quantile_mae"] < 0.5 * m_before["quantile_mae"]


def test_tail_extrapolation_is_constant_delta():
    df = synthetic(range(2011, 2015))
    p = pd.DataFrame({"mod": df.t_obs + 1.0, "obs": df.t_obs})
    tab = bc.fit(p, df.t_obs + 1.0, "t", smooth=False)
    jul = pd.DatetimeIndex(["2030-07-15 12:00", "2030-07-15 12:00"])
    hi = tab["q_mod"][6, 12, -1]
    y = bc.apply(pd.Series([hi + 10.0, hi + 20.0], index=jul), tab)
    d_end = tab["delta"][6, 12, -1]
    # outside the fitted range the correction equals the end-quantile delta (~ -1 K)
    assert np.allclose(y - np.array([hi + 10, hi + 20]), d_end, atol=0.05)
    assert abs(d_end + 1.0) < 0.2


def test_mapping_is_monotonic():
    df = synthetic(range(2011, 2015))
    tab = bc.fit(pairs_of(df, "t"), df.t_mod, "t")
    x = pd.Series(np.linspace(-10, 60, 500), index=pd.DatetimeIndex(["2030-03-10 09:00"] * 500))
    y = bc.apply(x, tab).to_numpy()
    assert np.all(np.diff(y) >= -1e-9)


def test_month_blend_is_continuous_across_month_join():
    df = synthetic(range(2011, 2015))
    tab = bc.fit(pairs_of(df, "t"), df.t_mod, "t")
    idx = pd.DatetimeIndex(["2030-03-31 12:00", "2030-04-01 12:00"])
    y = bc.apply(pd.Series([30.0, 30.0], index=idx), tab)
    assert abs(y.iloc[1] - y.iloc[0]) < 0.3


def test_correct_frame_physical_consistency():
    df = synthetic(range(2011, 2014))
    tabs = {"t": bc.fit(pairs_of(df, "t"), df.t_mod, "t"), "rh": bc.fit(pairs_of(df, "rh"), df.rh_mod, "rh")}
    frame = pd.DataFrame({"dry_bulb": df.t_mod, "dew_point": bc.dew_from_rh(df.t_mod, df.rh_mod)}, index=df.index)
    frame.loc[frame.index[:50], "dew_point"] = frame.dry_bulb[:50]  # saturated hours (RH 100)
    out = bc.correct_frame(frame, tabs)
    assert (out.rh >= 1).all() and (out.rh <= 100).all()
    assert (out.dew_point <= out.dry_bulb + 1e-9).all()
    rh_back = bc.rh_from_dew(out.dry_bulb, out.dew_point)
    assert np.abs(rh_back - out.rh).max() < 0.2


def test_magnus_roundtrip():
    t = np.array([-5.0, 10, 25, 45])
    for rh in (5.0, 30, 80, 100):
        td = bc.dew_from_rh(t, rh)
        assert np.allclose(bc.rh_from_dew(t, td), rh, atol=1e-6)
    assert np.allclose(build_epw.dew_from_rh(t, 50.0), bc.dew_from_rh(t, 50.0))


def test_tables_roundtrip(tmp_path):
    df = synthetic(range(2011, 2013))
    tabs = {"t": bc.fit(pairs_of(df, "t"), df.t_mod, "t")}
    bc.save_tables(tabs, tmp_path / "x.json", {"site": "baghdad"})
    back, meta = bc.load_tables(tmp_path / "x.json")
    y1 = bc.apply(df.t_mod[:500], tabs["t"])
    y2 = bc.apply(df.t_mod[:500], back["t"])
    assert meta["site"] == "baghdad" and np.abs(y1 - y2).max() < 1e-3


# ------------------------------------------------------------------ elevation


def era5_frame(t_c=30.0, td_c=10.0, sp=100000.0, n=3):
    idx = pd.date_range("2020-07-01", periods=n, freq="h")
    return pd.DataFrame({"t2m": t_c + 273.15, "d2m": td_c + 273.15, "sp": sp}, index=idx)


def test_elevation_none_keeps_values():
    out = build_epw.thermo(era5_frame(), None, 500.0)
    assert np.allclose(out.dry_bulb, 30.0) and np.allclose(out.dew_point, 10.0, atol=1e-9)
    assert np.allclose(out.pressure, 100000.0)


def test_elevation_lapse_rh_constant_and_hypsometric():
    df = era5_frame()
    up = build_epw.thermo(df, model_z=100.0, site_z=1100.0)  # site 1 km above the grid
    assert np.allclose(up.dry_bulb, 30.0 - 6.5)
    rh0 = build_epw.rh_from_dew(30.0, 10.0)
    assert np.allclose(up.rh, rh0, atol=1e-6)
    assert (up.dew_point < 10.0).all() and (up.dew_point <= up.dry_bulb).all()
    # hypsometric: p = p0 exp(-g dz / (R T_mean)), T_mean = 26.75 C
    expect = 100000.0 * np.exp(-9.80665 * 1000 / (287.05 * (273.15 + 26.75)))
    assert np.allclose(up.pressure, expect)
    # the standard atmosphere loses ~11 % of pressure in the first km
    assert 0.87 < up.pressure.iloc[0] / 100000.0 < 0.90
    down = build_epw.thermo(df, model_z=600.0, site_z=50.0)
    assert np.allclose(down.dry_bulb, 30.0 + 6.5 * 0.55) and (down.pressure > 100000.0).all()


def test_credit_text_lists_changes():
    proc = {"grid": "nearest ERA5 grid point", "elevation_adjustment": {"dz_m": -50},
            "station_correction": None}
    txt = build_epw.credit_text(proc)
    assert "adjusted for elevation" in txt and "nearest grid point" in txt and "CC-BY-4.0" in txt
    proc["elevation_adjustment"] = None
    assert "not adjusted for elevation" in build_epw.credit_text(proc)
    assert build_epw.credit_text(None) == build_epw.CREDIT


def test_orography_area_covers_sites():
    import era5_orography
    assert era5_orography.covers_all_sites()
    assert all(v % 0.25 == 0 for v in era5_orography.AREA)


# ------------------------------------------------------------------ ISD


ISD_SAMPLE = (
    "2020 01 01 00    60    55 10178   270    10 -9999 -9999 -9999\n"
    "2020 01 01 03    90    40 -9999   290    21 -9999 -9999 -9999\n"
    "2020 01 01 06   180    60 10170   300    30     0 -9999 -9999\n"
    "2020 01 01 09   650    50 -9999   300    30     0 -9999 -9999\n"   # 65 C: out of range
    "2020 01 01 12   200   250 -9999   300    30     0 -9999 -9999\n"   # Td > T (and a Td spike)
    "2020 01 01 15   190 -9999 -9999   300    30     0 -9999 -9999\n"
    "2020 01 01 18   120    50 -9999   300    30     0 -9999 -9999\n"
    "2020 01 01 21   -90    40 -9999   300    30     0 -9999 -9999\n"   # spike (-9 C among 6-20 C)
    "2020 01 02 00    70    45 -9999   300    30     0 -9999 -9999\n"
    "2020 01 02 03   100    45 -9999   300    30     0 -9999 -9999\n"
)


def test_parse_isd_lite_and_qc(tmp_path):
    f = tmp_path / "406500-99999-2020.gz"
    f.write_bytes(gzip.compress(ISD_SAMPLE.encode()))
    obs = isd_fetch.parse_isd_lite(f)
    assert len(obs) == 10 and obs.index[1] == pd.Timestamp("2020-01-01 03:00")
    assert obs.t.iloc[0] == 6.0 and obs.td.iloc[0] == 5.5 and obs.slp.iloc[0] == 1017.8
    assert np.isnan(obs.td.iloc[5]) and obs.wspd.iloc[1] == 2.1
    clean, n = isd_fetch.quality_control(obs)
    assert np.isnan(clean.t.iloc[3]) and n["t_range"] == 1
    assert np.isnan(clean.td.iloc[4]) and n["td_above_t"] + n["td_spike"] >= 1
    assert np.isnan(clean.t.iloc[7]) and n["t_spike"] >= 1
    assert clean.t.notna().sum() == 8


def test_station_config():
    for k, s in SITES.items():
        st = s["station"]
        assert len(st["usaf"]) == 6 and st["usaf"].startswith("40")
        km = np.hypot((st["lat"] - s["lat"]) * 111, (st["lon"] - s["lon"]) * 111 * np.cos(np.radians(s["lat"])))
        assert km < 20, (k, km)
    assert SITES["baqubah"]["station"]["usaf"] == "406380"  # Al Khalis, not FOB War Horse


# ------------------------------------------------------------------ DNI


def test_erbs_continuity():
    kd = dni_check.erbs_kd(np.array([0.22, 0.2200001, 0.8, 0.8000001]))
    assert abs(kd[0] - kd[1]) < 1e-3 and abs(kd[2] - kd[3]) < 2e-3


@pytest.mark.parametrize("name", ["Baghdad", "Duhok"])
def test_epw_closure(name):
    f = REPO / "data" / "epw" / "2026.2" / f"IRQ_{name}_ERA5-Shams_2026.2.epw"
    if not f.exists():
        pytest.skip("release file not present")
    r = dni_check.analyse(f, use_pvlib=False)
    # integer rounding of three values plus the DNI cap: a few W/m2 at most
    assert r["closure_max_abs_Wm2"] < 6
    assert abs(r["closure_midhour_annual_pct"]) < 1
    assert r["dni_ours_kWh"] > r["dni_erbs_kWh"]


# ------------------------------------------------------------------ end to end (synthetic ERA5)


def _write_synthetic_era5(d, site_key, name_fn, lat, lon, full=True, seed=3):
    import xarray as xr
    from config import download_months, release
    from solar import hourly_mean_cosz
    _, months = release()
    dm = download_months(months)
    idx = pd.date_range(f"{dm[0][0]}-{dm[0][1]:02d}-01", f"{dm[-1][0]}-{dm[-1][1]:02d}-01", freq="h")
    idx = idx[:-1].append(pd.date_range(idx[-1] + pd.Timedelta(hours=1), periods=24 * 30, freq="h"))
    rng = np.random.default_rng(seed)
    doy, hr = idx.dayofyear.to_numpy(), idx.hour.to_numpy()
    t = 296 + 12 * -np.cos(2 * np.pi * (doy - 15) / 365) + 6 * -np.cos(2 * np.pi * (hr - 3) / 24) + rng.normal(0, 1, len(idx))
    data = {"t2m": t, "d2m": t - 15 - rng.uniform(0, 5, len(idx)), "sp": np.full(len(idx), 100500.0)}
    if full:
        cz = hourly_mean_cosz(idx, lat, lon)
        ghi = 1050 * cz ** 1.15 * rng.uniform(0.85, 1.0, len(idx))
        data.update(ssrd=ghi * 3600, fdir=0.8 * ghi * 3600, strd=np.full(len(idx), 380 * 3600.0),
                    u10=rng.normal(1, 2, len(idx)), v10=rng.normal(1, 2, len(idx)),
                    tcc=rng.uniform(0, 0.3, len(idx)), tp=np.zeros(len(idx)))
    ds = xr.Dataset({k: ("valid_time", v) for k, v in data.items()}, coords={
        "valid_time": idx, "latitude": round(lat * 4) / 4, "longitude": round(lon * 4) / 4})
    out = Path(d) / site_key
    out.mkdir(parents=True, exist_ok=True)
    ds.to_netcdf(out / name_fn(site_key, dm))


def _write_orography(d, height_m):
    import xarray as xr
    lats = np.arange(38.0, 28.99, -0.25)
    lons = np.arange(38.0, 49.01, 0.25)
    z = np.full((len(lats), len(lons)), height_m * build_epw.G)
    xr.Dataset({"z": (("latitude", "longitude"), z)}, coords={"latitude": lats, "longitude": lons}) \
        .to_netcdf(Path(d) / "era5_orography.nc")


def test_build_end_to_end(tmp_path):
    from config import timeseries_name
    s = SITES["baghdad"]
    era5 = tmp_path / "era5"
    _write_synthetic_era5(era5, "baghdad", timeseries_name, s["lat"], s["lon"])
    out = tmp_path / "epw"
    f0 = build_epw.build("baghdad", era5, out, elevation=True)
    rep0 = (out / f0.name.replace(".epw", "_report.json")).read_text()
    mtime = f0.stat().st_mtime_ns
    assert build_epw.build("baghdad", era5, out) == f0 and f0.stat().st_mtime_ns == mtime  # never rewritten
    assert '"elevation_adjustment": null' in rep0  # no orography file: nothing adjusted
    _write_orography(era5, 134.0)  # grid 100 m above the city (34 m)
    f1 = build_epw.build("baghdad", era5, out, elevation=True, release_suffix="b")
    assert f1.name.endswith("b.epw") and f1.name.startswith("IRQ_Baghdad_ERA5-Shams_")
    import json
    rep1 = json.loads((out / f1.name.replace(".epw", "_report.json")).read_text())
    assert rep1["processing"]["elevation_adjustment"]["dz_m"] == -100.0
    assert abs(rep1["annual"]["dry_bulb_mean_C"] - json.loads(rep0)["annual"]["dry_bulb_mean_C"] - 0.65) < 0.1
    head = f1.read_text().splitlines()
    assert "adjusted for elevation" in head[5] and "not adjusted" not in head[5]
    assert f"release {f1.stem.split('_')[-1]}" in head[6]
    # correction table: +1 K constant shift -> mean +1 K
    df = synthetic(range(2011, 2015))
    p = pd.DataFrame({"mod": df.t_obs, "obs": df.t_obs + 1.0})
    tabs = {"t": bc.fit(p, df.t_obs, "t")}
    bc.save_tables(tabs, tmp_path / "qm.json", {"site": "baghdad", "station": s["station"], "elevation": True})
    f2 = build_epw.build("baghdad", era5, out, elevation=True, correction=tmp_path / "qm.json", release_suffix="c")
    rep2 = json.loads((out / f2.name.replace(".epw", "_report.json")).read_text())
    assert abs(rep2["annual"]["dry_bulb_mean_C"] - rep1["annual"]["dry_bulb_mean_C"] - 1.0) < 0.2
    assert "quantile mapping" in f2.read_text().splitlines()[5]
