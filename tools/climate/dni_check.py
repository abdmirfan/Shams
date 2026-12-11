"""DNI plausibility check for our EPW files.

Usage:  python tools/climate/dni_check.py data/epw/2026.2 [--out research/dni_check_2026.2.md]

For every IRQ_*_ERA5-Shams_*.epw in the folder:

 1. Closure test, hour by hour:  GHI = DNI * cos(z) + DHI.
    Our EPW hour h is the hour *ending* at h (local standard time), and
    GHI/DNI/DHI are hourly means, so cos(z) is the mean of max(cos z, 0)
    over that hour (the same definition build_epw.py uses). The residual is
    also shown with cos(z) at mid-hour, the convention most simulation
    programs assume when they rebuild beam-on-surface from DNI.
 2. Our DNI (from ERA5 direct-horizontal radiation `fdir`) against DNI
    obtained by separating our own GHI with published decomposition models:
      - Erbs, Klein & Duffie (1982), Solar Energy 28(4):293-302
        (hourly diffuse fraction from the clearness index; the model ASHRAE
        and many TMY tools use);
      - Engerer2, hourly coefficients of Bright & Engerer (2019),
        J. Renewable Sustainable Energy 11:033701 (needs clear-sky GHI; here
        Ineichen & Perez (2002) with the Remund et al. (2003) Linke-turbidity
        climatology, via pvlib);
      - DIRINT, Perez et al. (1992), "Dynamic global-to-direct irradiance
        conversion models", ASHRAE Trans. 98(1):354-369 (via pvlib).
    DIRINT and Engerer2 need pvlib (pip install pvlib); Erbs does not.
 3. Clear-sky test: in hours our GHI is within 5 % of the clear-sky GHI
    (sun higher than 20 deg), the ratio of our DNI to Ineichen clear-sky DNI.
    ERA5 uses an aerosol climatology rather than actual dust, so a ratio well
    above 1 on clear hours points to too little aerosol extinction.

The numbers support a decision; they are not ground truth (there is no
pyranometer/pyrheliometer record in this repo).
"""
import argparse
import re
from pathlib import Path

import numpy as np
import pandas as pd

from solar import SOLAR_CONSTANT, hourly_mean_cosz, sun_position

ERBS_MIN_COSZ = 0.065  # ~86.3 deg; below this the clearness index is meaningless


def read_epw(path):
    """Return (location dict, hourly frame with local-standard hour-ending timestamps)."""
    lines = Path(path).read_text(encoding="utf-8", errors="replace").splitlines()
    loc = lines[0].split(",")
    site = {"name": loc[1], "lat": float(loc[6]), "lon": float(loc[7]), "tz": float(loc[8]), "elev": float(loc[9])}
    rows = [r.split(",") for r in lines[8:] if r.strip()]
    ts = pd.to_datetime([f"2023-{int(r[1]):02d}-{int(r[2]):02d}" for r in rows]) + pd.to_timedelta([int(r[3]) for r in rows], unit="h")
    df = pd.DataFrame({
        "dry_bulb": [float(r[6]) for r in rows],
        "ghi": [float(r[13]) for r in rows],
        "dni": [float(r[14]) for r in rows],
        "dhi": [float(r[15]) for r in rows],
    }, index=ts)
    return site, df


def erbs_kd(kt):
    """Erbs et al. (1982) hourly diffuse fraction."""
    kt = np.asarray(kt, float)
    return np.where(kt <= 0.22, 1.0 - 0.09 * kt,
                    np.where(kt <= 0.80, 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4, 0.165))


# Bright & Engerer (2019), Table: 60-minute coefficients (C, b0..b5).
ENGERER2_60MIN = (-0.0097539, -5.3169, 8.5084, 0.013241, 0.0074356, -3.0329, 0.56403)


def engerer2_kd(kt, ast_h, zen_deg, ktc, kde):
    c, b0, b1, b2, b3, b4, b5 = ENGERER2_60MIN
    k = c + (1 - c) / (1 + np.exp(b0 + b1 * kt + b2 * ast_h + b3 * zen_deg + b4 * (ktc - kt))) + b5 * kde
    return np.clip(k, 0, 1)


def split_with_kd(ghi, kd, cosz, etr_n):
    dhi = kd * ghi
    with np.errstate(divide="ignore", invalid="ignore"):
        dni = np.where(cosz > ERBS_MIN_COSZ, (ghi - dhi) / cosz, 0.0)
    return np.clip(np.minimum(dni, etr_n), 0, None)


def analyse(path, use_pvlib=True):
    site, df = read_epw(path)
    utc_end = df.index - pd.Timedelta(hours=site["tz"])          # hour-ending, UTC
    mid = utc_end - pd.Timedelta(minutes=30)
    cosz_mean = hourly_mean_cosz(utc_end, site["lat"], site["lon"])
    zen_mid, _, ecc = sun_position(mid, site["lat"], site["lon"])
    cosz_mid = np.maximum(np.cos(np.radians(zen_mid)), 0)
    etr_n = SOLAR_CONSTANT * ecc
    ghi, dni, dhi = df["ghi"].to_numpy(), df["dni"].to_numpy(), df["dhi"].to_numpy()
    day = ghi > 0
    res = {"site": site["name"]}

    # 1. closure
    r_mean = ghi - (dni * cosz_mean + dhi)
    r_mid = ghi - (dni * cosz_mid + dhi)
    res["closure_mean_abs_Wm2"] = float(np.abs(r_mean[day]).mean())
    res["closure_max_abs_Wm2"] = float(np.abs(r_mean[day]).max())
    res["closure_midhour_mean_abs_Wm2"] = float(np.abs(r_mid[day]).mean())
    res["closure_midhour_max_abs_Wm2"] = float(np.abs(r_mid[day]).max())
    res["closure_midhour_annual_pct"] = float(100 * (dni * cosz_mid + dhi)[day].sum() / ghi[day].sum() - 100)

    # 2. decomposition of our own GHI (hour-mean geometry: GHI_extra = mean over the hour)
    ghi_extra = etr_n * cosz_mean
    with np.errstate(divide="ignore", invalid="ignore"):
        kt = np.where(cosz_mean > ERBS_MIN_COSZ, np.clip(ghi / ghi_extra, 0, 1), 0)
    dni_erbs = split_with_kd(ghi, erbs_kd(kt), cosz_mean, etr_n)
    res["dni_ours_kWh"] = float(dni.sum() / 1000)
    res["dni_erbs_kWh"] = float(dni_erbs.sum() / 1000)
    res["dhi_ours_kWh"] = float(dhi.sum() / 1000)
    res["ghi_kWh"] = float(ghi.sum() / 1000)
    if use_pvlib:
        try:
            import pvlib
        except ImportError:
            use_pvlib = False
    if use_pvlib:
        loc = pvlib.location.Location(site["lat"], site["lon"], altitude=site["elev"])
        tmid = mid.tz_localize("UTC")
        sp = loc.get_solarposition(tmid)
        cs = loc.get_clearsky(tmid, model="ineichen")  # Linke turbidity climatology (Remund et al. 2003)
        ghi_cs, dni_cs = cs["ghi"].to_numpy(), cs["dni"].to_numpy()
        # Engerer2
        with np.errstate(divide="ignore", invalid="ignore"):
            ktc = np.where(cosz_mean > ERBS_MIN_COSZ, ghi_cs / ghi_extra, 0)
        kde = np.where(ghi > 0, np.maximum(ghi - ghi_cs, 0) / np.maximum(ghi, 1e-9), 0)
        kde = np.where(ghi - ghi_cs > 0.015, kde, 0)
        eot = pvlib.solarposition.equation_of_time_spencer71(tmid.day_of_year)
        ast = (tmid.hour + tmid.minute / 60 + site["lon"] / 15 + eot / 60).to_numpy() % 24
        dni_eng = split_with_kd(ghi, engerer2_kd(kt, ast, zen_mid, ktc, kde), cosz_mean, etr_n)
        res["dni_engerer2_kWh"] = float(dni_eng.sum() / 1000)
        # DIRINT (with dew point for precipitable water)
        dirint = pvlib.irradiance.dirint(pd.Series(ghi, index=tmid), sp["apparent_zenith"], tmid,
                                         temp_dew=None, use_delta_kt_prime=True)
        dirint = np.nan_to_num(dirint.to_numpy())
        dirint = np.minimum(np.where(cosz_mean > ERBS_MIN_COSZ, dirint, 0), etr_n)
        res["dni_dirint_kWh"] = float(dirint.sum() / 1000)
        # 3. clear-sky hours
        clear = (ghi > 0) & (zen_mid < 70) & (np.abs(ghi / np.maximum(ghi_cs, 1) - 1) < 0.05)
        res["clear_hours"] = int(clear.sum())
        res["clear_dni_over_ineichen"] = float(np.median(dni[clear] / np.maximum(dni_cs[clear], 1))) if clear.any() else float("nan")
        res["clear_dirint_over_ineichen"] = float(np.median(dirint[clear] / np.maximum(dni_cs[clear], 1))) if clear.any() else float("nan")
        res["clear_kd_ours"] = float(np.median(dhi[clear] / ghi[clear])) if clear.any() else float("nan")
        res["dni_cs_kWh"] = float(dni_cs[day].sum() / 1000)
    return res


def table(results):
    cols = ["site", "ghi_kWh", "dni_ours_kWh", "dni_erbs_kWh", "dni_engerer2_kWh", "dni_dirint_kWh",
            "closure_max_abs_Wm2", "closure_midhour_annual_pct", "clear_hours", "clear_dni_over_ineichen",
            "clear_dirint_over_ineichen", "clear_kd_ours"]
    df = pd.DataFrame(results)
    df = df[[c for c in cols if c in df]]
    for m in ("erbs", "engerer2", "dirint"):
        k = f"dni_{m}_kWh"
        if k in df:
            df[f"ours_vs_{m}_pct"] = 100 * (df["dni_ours_kWh"] / df[k] - 1)
    return df


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("folder")
    ap.add_argument("--out")
    ap.add_argument("--no-pvlib", action="store_true")
    a = ap.parse_args()
    files = sorted(p for p in Path(a.folder).glob("IRQ_*_ERA5-Shams_*.epw") if not re.search(r"_airport", p.name))
    df = table([analyse(p, not a.no_pvlib) for p in files])
    pd.set_option("display.width", 250)
    print(df.round(3).to_string(index=False))
    if a.out:
        Path(a.out).write_text(df.round(3).to_markdown(index=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
