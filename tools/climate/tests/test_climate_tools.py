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
    doy = idx.day_of_year.to_numpy()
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
    assert "adjusted for elevation" in txt and "nearest ERA5 grid point" in txt and "CC-BY-4.0" in txt
    proc["elevation_adjustment"] = None
    assert "not adjusted for elevation" in build_epw.credit_text(proc)
    # there is no fixed default notice any more: it can only come from what a build did
    with pytest.raises(ValueError):
        build_epw.credit_text(None)
    assert "elevation" not in build_epw.CREDIT and "interpolated" not in build_epw.CREDIT


def test_credit_has_no_commas_inside_steps():
    proc = {"grid": "nearest ERA5 grid point", "elevation_adjustment": None, "station_correction": None,
            "month_joins": build_epw.MONTH_JOINS}
    steps = build_epw.credit_text(proc).split("Changes by Noor: ")[1]
    assert "," not in steps  # commas would become ";" in the EPW header and break the step list


@pytest.mark.parametrize("epw", sorted((REPO / "data" / "epw").glob("*/*.epw")), ids=lambda p: p.name)
def test_shipped_comments1_matches_report(epw):
    """COMMENTS 1 (the CC-BY change notice) of every file in data/epw must state exactly what its
    report JSON says was done: no elevation claim without an elevation adjustment, etc."""
    import credit_header
    import json
    line = next(l for l in epw.read_text(encoding="utf-8").splitlines() if l.startswith("COMMENTS 1,"))
    assert line == credit_header.expected_line(epw)
    rep = json.loads(Path(str(epw)[:-4] + "_report.json").read_text(encoding="utf-8"))
    proc = build_epw.processing_from_report(rep)
    if not proc["elevation_adjustment"]:
        assert "not adjusted for elevation" in line
    assert ("nearest ERA5 grid point" in line) == ("nearest" in proc["grid"])
    assert "Shams" not in line.split("Changes by")[1]


def test_release_window_is_fixed_by_the_name():
    from config import current_release, parse_release, release, release_window, window_is_final
    import datetime as dt
    w = release_window("2026.2")
    assert w[0] == (2011, 7) and w[-1] == (2026, 6) and len(w) == 180
    assert release_window("2026.2b") == w and release_window("2026.2c") == w
    w1 = release_window("2027.1")
    assert w1[0] == (2012, 1) and w1[-1] == (2026, 12)
    # the same release gives the same window whatever the date of the run
    assert release("2026.2", today=dt.date(2027, 3, 1)) == ("2026.2", w)
    assert release("2026.2b", today=dt.date(2026, 8, 1)) == ("2026.2", w)
    assert current_release(dt.date(2027, 1, 2)) == "2027.1" and current_release(dt.date(2026, 12, 8)) == "2026.2"
    assert window_is_final("2026.2", dt.date(2026, 12, 1)) and not window_is_final("2026.2", dt.date(2026, 11, 30))
    assert parse_release("2026.2b") == ("2026.2", "b")
    for bad in ("2026.3", "26.2", "2026.2bc", "latest"):
        with pytest.raises(ValueError):
            parse_release(bad)


def _repeating_record(years=range(2011, 2016)):
    """Every year identical (values depend on day of year and hour only), with a daily cycle."""
    idx = pd.date_range(f"{years[0]}-01-01", f"{years[-1]}-12-31 23:00", freq="h")
    doy = np.minimum(idx.day_of_year.to_numpy(), 365) - (idx.is_leap_year & (idx.day_of_year > 59)).astype(int)
    hr = idx.hour.to_numpy()
    t = 22 + 12 * -np.cos(2 * np.pi * (doy - 15) / 365) + 8 * np.sin(2 * np.pi * (hr - 9) / 24)
    td = t - 12 - 4 * np.sin(2 * np.pi * (hr - 9) / 24)
    df = pd.DataFrame({"dry_bulb": t, "dew_point": td, "pressure": 100000 + 50 * np.sin(2 * np.pi * hr / 24),
                       "ir_h": 350 + 30 * np.sin(2 * np.pi * (hr - 12) / 24)}, index=idx)
    df["rh"] = build_epw.rh_from_dew(df.dry_bulb, df.dew_point)
    df["ghi"] = 0.0
    return df


def test_month_joins_keep_the_daily_cycle():
    """If every year is the same, joining months from different years must change nothing:
    the blend follows each month's own continuation, not a straight line across the join."""
    rec = _repeating_record()
    chosen = {m: 2011 + (m % 5) for m in range(1, 13)}
    year = build_epw.assemble_year(rec, chosen)
    days = pd.date_range("2023-01-01", periods=8760, freq="h")
    ref = _repeating_record(range(2023, 2024)).reindex(days)
    for c in ("dry_bulb", "dew_point", "pressure", "ir_h"):
        assert np.abs(year[c].to_numpy() - ref[c].to_numpy()).max() < 1e-9, c


def test_month_joins_fall_back_at_the_window_edge():
    """Month continuations outside the record use the same hour one day away, never NaN."""
    rec = _repeating_record(range(2011, 2013))
    # July 2012 is the last month in the record: its continuation into August is missing
    rec = rec[rec.index < "2012-08-01"]
    chosen = {m: 2012 if m <= 7 else 2011 for m in range(1, 13)}
    year = build_epw.assemble_year(rec, chosen)
    assert not year[["dry_bulb", "dew_point", "rh", "pressure", "ir_h"]].isna().any().any()
    j = int(np.flatnonzero(year["src_time"].dt.month.to_numpy() == 8)[0])
    assert np.abs(np.diff(year["dry_bulb"].to_numpy()[j - 8:j + 8])).max() < 3


def _rh_gap(t, td, rh):
    return np.abs(build_epw.rh_from_dew(t, td) - rh)


def test_month_joins_keep_rh_consistent():
    """Synthetic months from different years with different humidity: after the join blend, RH is
    still the RH of (T, Td) at every hour (the old blend broke this by up to 18 points)."""
    rng = np.random.default_rng(5)
    rec = _repeating_record()
    off = {y: rng.normal(0, 3) for y in range(2011, 2016)}
    yrs = rec.index.year.to_numpy()
    rec["dry_bulb"] += np.vectorize(off.get)(yrs)
    rec["dew_point"] -= np.vectorize(off.get)(yrs) * 1.5
    rec["dew_point"] = np.minimum(rec["dew_point"], rec["dry_bulb"])
    rec["rh"] = build_epw.rh_from_dew(rec.dry_bulb, rec.dew_point)
    chosen = {m: 2011 + (m * 7) % 5 for m in range(1, 13)}
    year = build_epw.assemble_year(rec, chosen)
    assert _rh_gap(year.dry_bulb, year.dew_point, year.rh).max() < 1e-9
    assert (year.dew_point <= year.dry_bulb).all()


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
    _, months = release("2026.2")
    dm = download_months(months)
    idx = pd.date_range(f"{dm[0][0]}-{dm[0][1]:02d}-01", f"{dm[-1][0]}-{dm[-1][1]:02d}-01", freq="h")
    idx = idx[:-1].append(pd.date_range(idx[-1] + pd.Timedelta(hours=1), periods=24 * 30, freq="h"))
    rng = np.random.default_rng(seed)
    doy, hr = idx.day_of_year.to_numpy(), idx.hour.to_numpy()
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
    f0 = build_epw.build("baghdad", era5, out, elevation=True, release_name="2026.2")
    rep0 = (out / f0.name.replace(".epw", "_report.json")).read_text()
    mtime = f0.stat().st_mtime_ns
    assert build_epw.build("baghdad", era5, out, release_name="2026.2") == f0 and f0.stat().st_mtime_ns == mtime  # never rewritten
    assert '"elevation_adjustment": null' in rep0  # no orography file: nothing adjusted
    with pytest.raises(SystemExit, match="terrain"):  # a "b" file without the terrain file would be mislabelled
        build_epw.build("baghdad", era5, out, elevation=True, release_name="2026.2b")
    assert not (out / "IRQ_Baghdad_ERA5-Shams_2026.2b.epw").exists()
    _write_orography(era5, 134.0)  # grid 100 m above the city (34 m)
    f1 = build_epw.build("baghdad", era5, out, elevation=True, release_name="2026.2b")
    assert f1.name == "IRQ_Baghdad_ERA5-Shams_2026.2b.epw"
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
    with pytest.raises(SystemExit, match="internal"):  # never into the shippable data/epw
        build_epw.build("baghdad", era5, REPO / "data" / "epw" / "2026.2c", elevation=True,
                        correction=tmp_path / "qm.json", release_name="2026.2c")
    assert not (REPO / "data" / "epw" / "2026.2c").exists()
    f2 = build_epw.build("baghdad", era5, out, elevation=True, correction=tmp_path / "qm.json", release_suffix="c",
                         release_name="2026.2")
    rep2 = json.loads((out / f2.name.replace(".epw", "_report.json")).read_text())
    assert abs(rep2["annual"]["dry_bulb_mean_C"] - rep1["annual"]["dry_bulb_mean_C"] - 1.0) < 0.2
    assert "quantile mapping" in f2.read_text().splitlines()[5]


def _read_epw_rows(f):
    rows = [l.split(",") for l in Path(f).read_text(encoding="utf-8").splitlines()[8:]]
    return (np.array([float(r[6]) for r in rows]), np.array([float(r[7]) for r in rows]),
            np.array([float(r[8]) for r in rows]))


def test_built_file_rh_consistent_every_hour(tmp_path):
    """Every hour of a built EPW: RH within 1 point of the RH of its own (T, Td), as written
    (T and Td to 0.1 degC, RH to 1 %), and Td <= T. Covers the month joins."""
    from config import timeseries_name
    s = SITES["baghdad"]
    era5 = tmp_path / "era5"
    _write_synthetic_era5(era5, "baghdad", timeseries_name, s["lat"], s["lon"], seed=11)
    f = build_epw.build("baghdad", era5, tmp_path / "epw", elevation=False, release_name="2026.2")
    t, td, rh = _read_epw_rows(f)
    assert len(t) == 8760
    gap = _rh_gap(t, td, rh)
    assert gap.max() <= 1.0, f"worst {gap.max():.2f} points at row {int(gap.argmax())}"
    assert (td <= t).all()
    head = f.read_text(encoding="utf-8").splitlines()
    assert head[5] == build_epw.comments1(build_epw.processing_from_report(
        __import__("json").loads((f.parent / (f.stem + "_report.json")).read_text())))
    assert "cosine weight" in head[5]


# ----------------------------------------------------------------- release naming and pinning (re-review N-b, N-c, N-d)


def test_new_builds_say_dew_point_is_capped_but_2026_2_keeps_its_notice():
    assert "dew point capped at dry bulb" in build_epw.MONTH_JOINS
    assert "capped" not in build_epw.LEGACY_MONTH_JOINS  # the 2026.2 rows were not built that way
    assert "," not in build_epw.MONTH_JOINS


def _main(module, argv, monkeypatch):
    monkeypatch.setattr(sys, "argv", [module.__name__ + ".py", *argv])
    module.main()


def test_build_refuses_names_that_misstate_the_elevation_adjustment(monkeypatch, capsys):
    calls = []
    monkeypatch.setattr(build_epw, "build", lambda *a, **k: calls.append(k) or Path("x.epw"))
    with pytest.raises(SystemExit):
        _main(build_epw, ["baghdad", "--release", "2027.1", "--out", "x"], monkeypatch)
    assert "plain-ERA5 name" in capsys.readouterr().err
    with pytest.raises(SystemExit):
        _main(build_epw, ["baghdad", "--release", "2027.1b", "--out", "x", "--no-elevation"], monkeypatch)
    assert calls == []
    _main(build_epw, ["baghdad", "--release", "2027.1", "--out", "x", "--no-elevation"], monkeypatch)
    _main(build_epw, ["baghdad", "--release", "2027.1b", "--out", "x"], monkeypatch)
    assert [c["elevation"] for c in calls] == [False, True]


def test_refresh_builds_the_plain_release_without_elevation(monkeypatch, tmp_path):
    import refresh_climate
    runs = []
    monkeypatch.setattr(refresh_climate, "run", lambda *a: runs.append(a))
    monkeypatch.setattr(refresh_climate, "window_is_final", lambda v: True)
    _main(refresh_climate, ["--release", "2027.1", "baghdad"], monkeypatch)
    builds = [r for r in runs if r[0].endswith("build_epw.py")]
    assert builds and all("--no-elevation" in r for r in builds)
    assert not any(r[0].endswith("era5_orography.py") for r in runs)
    runs.clear()
    _main(refresh_climate, ["--release", "2027.1", "--elevation-variant", "baghdad"], monkeypatch)
    variant = [r for r in runs if r[0].endswith("build_epw.py") and "2027.1b" in r]
    assert len(variant) == 1 and "--no-elevation" not in variant[0] and "data/epw/2027.1b" in variant[0]


@pytest.mark.parametrize("module,argv", [
    ("era5_download", ["baghdad"]),
    ("era5_timeseries", ["baghdad"]),
    ("isd_fetch", ["baghdad"]),
    ("bias_correct", ["fit", "baghdad"]),
])
def test_download_and_correction_tools_need_an_explicit_release(module, argv, monkeypatch, capsys):
    import importlib
    import types
    if "cdsapi" not in sys.modules:  # the download client is not needed to parse the arguments
        monkeypatch.setitem(sys.modules, "cdsapi", types.ModuleType("cdsapi"))
    mod = importlib.import_module(module)
    with pytest.raises(SystemExit) as ex:
        _main(mod, argv, monkeypatch)
    assert ex.value.code == 2  # argparse usage error, before any download or fit
    assert "--release" in capsys.readouterr().err


def _fake_terrain(height_m, nan=False, lat_top=38.0):
    """A source function that writes an ERA5-like terrain file (as ARCO or CDS would)."""
    def write(dest, *args):
        import xarray as xr
        lats = np.arange(lat_top, 28.99, -0.25)
        lons = np.arange(38.0, 49.01, 0.25)
        z = np.full((1, len(lats), len(lons)), height_m * build_epw.G)
        if nan:
            z[0, 3, 4] = np.nan
        xr.Dataset({"z": (("valid_time", "latitude", "longitude"), z)},
                   coords={"valid_time": [np.datetime64("2020-01-01T00:00", "s")], "latitude": lats, "longitude": lons}) \
            .to_netcdf(dest)
    return write


def _fail(*args):
    raise TimeoutError("queued")


def test_orography_falls_back_and_never_keeps_a_bad_file(tmp_path):
    import era5_orography as eo
    target = tmp_path / "era5" / "era5_orography.nc"
    # ARCO works: CDS is never asked
    called = []
    name, (n, lo, hi) = eo.fetch(target, "auto", arco=_fake_terrain(50.0), cds=lambda *a: called.append(a))
    assert name == "arco" and not called and abs(lo - 50) < 1e-6 and n == 37 * 45
    # ARCO down -> CDS
    target.unlink()
    assert eo.fetch(target, "auto", arco=_fail, cds=_fake_terrain(60.0))[0] == "cds"
    # a source that writes a bad field is refused and the next one tried; nothing half-written stays
    target.unlink()
    assert eo.fetch(target, "auto", arco=_fake_terrain(50.0, nan=True), cds=_fake_terrain(70.0))[0] == "cds"
    assert not list(target.parent.glob("*.part"))
    for bad in (_fake_terrain(50.0, lat_top=36.0), _fake_terrain(500000.0)):  # misses northern sites / wrong units
        with pytest.raises(SystemExit, match="no terrain file"):
            eo.fetch(tmp_path / "x" / "era5_orography.nc", "arco", arco=bad)
        assert not (tmp_path / "x" / "era5_orography.nc").exists()
    # both sources fail: a clear error naming each, and the good file from before is untouched
    before = target.read_bytes()
    with pytest.raises(SystemExit, match="arco: TimeoutError.*\n.*cds: TimeoutError"):
        eo.fetch(target, "auto", arco=_fail, cds=_fail)
    assert target.read_bytes() == before


def test_split_correct_hits_monthly_diffuse_fraction_and_keeps_everything_else(tmp_path):
    import split_correct as sc
    base = HERE.parents[2] / "data" / "epw" / "2026.2b" / "IRQ_Baghdad_ERA5-Shams_2026.2b.epw"
    if not base.exists():
        pytest.skip("shipped Baghdad file not present")
    kd = [0.41, 0.39, 0.38, 0.38, 0.37, 0.31, 0.32, 0.32, 0.30, 0.39, 0.39, 0.41]
    out = tmp_path / "b.epw"
    rep = sc.correct(base, kd, out, sc.NOTE)
    assert np.allclose(rep["kd"], kd, atol=0.002)
    _, rows0 = sc.read_epw(base)
    _, rows = sc.read_epw(out)
    for r0, r in zip(rows0, rows):
        assert [v for i, v in enumerate(r0) if i not in (sc.DNI, sc.DHI)] == \
               [v for i, v in enumerate(r) if i not in (sc.DNI, sc.DHI)]
        assert 0 <= float(r[sc.DNI]) <= float(r[sc.ETRN]) + 0.5
        assert 0 <= float(r[sc.DHI]) <= float(r[sc.GHI]) + 0.5
    assert all(t > 0 for t in rep["d_tau"])  # beam only ever loses here
