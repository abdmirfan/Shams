"""Correct the direct/diffuse split of a built EPW to satellite monthly diffuse fractions.

ERA5 gets global horizontal radiation (GHI) over Iraq right but puts too much of it into the
direct beam: its aerosols are a climatology, so dust and haze are too thin. Against
PVGIS-SARAH3 (2005-2023) the 2026.2b files have DNI 27-30 % high and DHI 27-29 % low, with
GHI within 3 %, in every month.

This keeps every hour's GHI and every other field, and adds an extra broadband extinction of
the beam for each calendar month (Beer-Lambert, optical depth d_tau times the relative air
mass of the hour, Kasten and Young 1989):

    DNI' = DNI * exp(-d_tau_m * AM)        DHI' = GHI - DNI' * cos(z)

d_tau_m is found by bisection so that the month's diffuse fraction sum(DHI') / sum(GHI) equals
the satellite value. Low sun loses more beam than high sun, as with real extra aerosol. DNI is
kept at or below the extraterrestrial normal radiation of the hour. cos(z) is the mean of the
hour, exactly as build_epw.convert computes it, so DNI * cos(z) is the beam the file already
implies.

Usage:
  python split_correct.py --targets kd.json --base data/epw/2026.2b --out data/epw/2026.2d
targets JSON: {"baghdad": {"kd": [12 monthly diffuse fractions]}, ...} keyed like config.SITES.
"""
import argparse
import json
import re
from pathlib import Path

import numpy as np
import pandas as pd

import credit_header
from config import SITES
from solar import hourly_mean_cosz

GHI, DNI, DHI, ETRN = 13, 14, 15, 11
MIN_COSZ = 0.035  # build_epw.convert: no beam below about 2 degrees


def air_mass(cosz):
    """Kasten and Young (1989) relative optical air mass from cos(zenith)."""
    z = np.degrees(np.arccos(np.clip(cosz, 0.0, 1.0)))
    return 1.0 / (cosz + 0.50572 * np.power(np.maximum(96.07995 - z, 1e-6), -1.6364))


def read_epw(path):
    lines = Path(path).read_text(encoding="utf-8").splitlines()
    head, rows = lines[:8], [l.split(",") for l in lines[8:] if l.strip()]
    if len(rows) not in (8760, 8784):
        raise ValueError(f"{path}: {len(rows)} data rows")
    return head, rows


def hour_cosz(rows, lat, lon, tz):
    """Mean cos(zenith) over each EPW hour (hour h local = the hour ending at h)."""
    ts = pd.to_datetime([f"{r[0]}-{int(r[1]):02d}-{int(r[2]):02d}" for r in rows]) \
        + pd.to_timedelta([int(r[3]) for r in rows], unit="h") - pd.Timedelta(hours=tz)
    return hourly_mean_cosz(pd.DatetimeIndex(ts), lat, lon)


def solve_month(ghi, dni, cosz, etrn, kd_target, iters=80):
    """d_tau for one month; returns (d_tau, new dni)."""
    am = np.where(cosz > MIN_COSZ, air_mass(np.maximum(cosz, MIN_COSZ)), 0.0)
    total = ghi.sum()
    if total <= 0:
        return 0.0, dni

    def beam(dt):
        d = np.minimum(dni * np.exp(-dt * am), etrn)
        d = np.where(cosz > MIN_COSZ, d, 0.0)
        return d, np.minimum(d * cosz, ghi)

    want = (1.0 - kd_target) * total
    lo, hi = -2.0, 10.0
    if beam(lo)[1].sum() < want or beam(hi)[1].sum() > want:
        raise ValueError(f"target diffuse fraction {kd_target:.3f} not reachable")
    for _ in range(iters):
        mid = 0.5 * (lo + hi)
        if beam(mid)[1].sum() > want:
            lo = mid
        else:
            hi = mid
    dt = 0.5 * (lo + hi)
    return dt, beam(dt)[0]


def correct(path, kd, out_path, note, release=None):
    head, rows = read_epw(path)
    loc = head[0].split(",")
    lat, lon, tz = float(loc[6]), float(loc[7]), float(loc[8])
    a = np.array([[float(r[i]) for i in (GHI, DNI, DHI, ETRN)] for r in rows])
    ghi, dni, etrn = a[:, 0], a[:, 1], a[:, 3]
    cosz = hour_cosz(rows, lat, lon, tz)
    month = np.array([int(r[1]) for r in rows])
    new_dni = np.zeros_like(dni)
    taus = []
    for m in range(1, 13):
        sel = month == m
        dt, d = solve_month(ghi[sel], dni[sel], cosz[sel], etrn[sel], kd[m - 1])
        new_dni[sel] = d
        taus.append(round(dt, 4))
    dni_i = np.round(new_dni)
    dhi_i = np.round(np.maximum(ghi - np.minimum(dni_i * cosz, ghi), 0.0))
    for r, d, h in zip(rows, dni_i, dhi_i):
        r[DNI], r[DHI] = f"{d:.0f}", f"{h:.0f}"
    head = list(head)
    if not head[5].startswith("COMMENTS 1"):
        raise ValueError(f"{path}: line 6 is not COMMENTS 1")
    if note:
        head[5] = head[5] + " " + note.replace(",", ";")
    if release:
        old = re.search(r"Noor climate data release ([0-9.]+[a-z]?)", head[6])
        if not old:
            raise ValueError(f"{path}: COMMENTS 2 names no release")
        head[6] = head[6].replace(old.group(0), f"Noor climate data release {release}", 1)
    Path(out_path).write_text("\n".join(head + [",".join(r) for r in rows]) + "\n", encoding="utf-8")
    kd_out = [float(dhi_i[month == m].sum() / max(ghi[month == m].sum(), 1e-9)) for m in range(1, 13)]
    return {"d_tau": taus, "kd": [round(k, 4) for k in kd_out],
            "dni_kWh_m2": round(float(dni_i.sum() / 1000), 1), "dhi_kWh_m2": round(float(dhi_i.sum() / 1000), 1),
            "ghi_kWh_m2": round(float(ghi.sum() / 1000), 1)}


def side_files(base, out, release, kd, rep):
    """The build report and monthly summary of the new file, from the base release's."""
    b_rep = base.with_name(base.stem + "_report.json")
    if b_rep.exists():
        r = json.loads(b_rep.read_text(encoding="utf-8"))
        r["release"] = release
        r["processing"]["split_correction"] = {
            "method": "per-month extra beam extinction exp(-d_tau*AM) (Kasten-Young air mass), GHI kept",
            "targets": "PVGIS-SARAH3 2005-2023 monthly diffuse fraction, horizon off (PVGIS 5.3, EC JRC; CM SAF SARAH-3)",
            "kd_target": kd, "kd_result": rep["kd"], "d_tau": rep["d_tau"], "base_release": r.get("release_base", base.stem.split("_")[-1])}
        r["annual"]["dni_kWh_m2"], r["annual"]["dhi_kWh_m2"] = rep["dni_kWh_m2"], rep["dhi_kWh_m2"]
        out.with_name(out.stem + "_report.json").write_text(json.dumps(r, indent=1), encoding="utf-8")
    b_mon = base.with_name(base.stem + "_monthly.csv")
    if b_mon.exists():
        _, rows = read_epw(out)
        m = pd.read_csv(b_mon)
        month = np.array([int(r[1]) for r in rows])
        for col, idx in (("dni_kWh_m2", DNI), ("dhi_kWh_m2", DHI)):
            v = np.array([float(r[idx]) for r in rows])
            m[col] = [round(float(v[month == k].sum() / 1000), 1) for k in m["month"]]
        m.to_csv(out.with_name(out.stem + "_monthly.csv"), index=False)


NOTE = ("Direct/diffuse split corrected to PVGIS-SARAH3 monthly diffuse fractions (2005-2023;"
        " GHI kept; extra beam extinction per month); source: PVGIS of the European Commission JRC"
        " and EUMETSAT CM SAF SARAH-3.")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--targets", required=True)
    ap.add_argument("--base", required=True, help="folder of the base release (e.g. data/epw/2026.2b)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--release", default="2026.2d")
    a = ap.parse_args()
    targets = json.loads(Path(a.targets).read_text(encoding="utf-8"))
    Path(a.out).mkdir(parents=True, exist_ok=True)
    report = {}
    for key, site in SITES.items():
        if key not in targets:
            raise SystemExit(f"no target for {key}")
        base = next(Path(a.base).glob(f"IRQ_{site['name']}_ERA5-Shams_*.epw"))
        out = Path(a.out) / re.sub(r"_ERA5-Shams_[0-9.]+[a-z]?\.epw$", f"_ERA5-Shams_{a.release}.epw", base.name)
        report[key] = correct(base, targets[key]["kd"], out, None, a.release)
        side_files(base, out, a.release, targets[key]["kd"], report[key])
        credit_header.fix(out)  # COMMENTS 1 from the new report: the CC-BY list of changes gains this step
        print(out.name, report[key]["dni_kWh_m2"], report[key]["dhi_kWh_m2"])
    (Path(a.out) / "split-correction.json").write_text(json.dumps(report, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
