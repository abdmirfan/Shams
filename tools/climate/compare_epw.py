"""Compare two EPW files month by month (e.g. Shams ERA5 vs a station-based TMY).

Usage: python compare_epw.py ours.epw reference.epw [--out comparison.md]
Flags months where mean temperature differs by > 1.5 C, and annual
irradiation totals that differ by > 5 % (spec acceptance thresholds).
"""
import argparse
from pathlib import Path

import pandas as pd

COLS = {6: "dry_bulb", 7: "dew_point", 8: "rh", 13: "ghi", 14: "dni", 15: "dhi", 21: "wind_speed"}


def read_epw(path):
    rows = Path(path).read_text(encoding="utf-8", errors="replace").splitlines()[8:]
    data = [r.split(",") for r in rows if r.strip()]
    df = pd.DataFrame({name: [float(r[i]) for r in data] for i, name in COLS.items()})
    df["month"] = [int(r[1]) for r in data]
    return df


def monthly(df):
    g = df.groupby("month")
    return pd.DataFrame({
        "T_mean": g["dry_bulb"].mean(), "T_max": g["dry_bulb"].max(), "T_min": g["dry_bulb"].min(),
        "RH_mean": g["rh"].mean(), "GHI_kWh": g["ghi"].sum() / 1000, "DNI_kWh": g["dni"].sum() / 1000,
        "DHI_kWh": g["dhi"].sum() / 1000, "Wind_mean": g["wind_speed"].mean(),
    })


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ours"); ap.add_argument("reference"); ap.add_argument("--out", default="comparison.md")
    a = ap.parse_args()
    mo, mr = monthly(read_epw(a.ours)), monthly(read_epw(a.reference))
    diff = (mo - mr).round(2)
    lines = [f"# Climate file comparison\n\nOurs: `{Path(a.ours).name}`  \nReference: `{Path(a.reference).name}`\n",
             "## Monthly differences (ours minus reference)\n", diff.to_markdown(), ""]
    flags = [f"- Month {m}: mean temperature differs by {d:+.2f} C" for m, d in diff["T_mean"].items() if abs(d) > 1.5]
    ann = {}
    for c in ("GHI_kWh", "DNI_kWh", "DHI_kWh"):
        o, r = mo[c].sum(), mr[c].sum()
        ann[c] = (o, r, 100 * (o - r) / r if r else float("nan"))
        if abs(ann[c][2]) > 5:
            flags.append(f"- Annual {c[:3]}: {o:.0f} vs {r:.0f} kWh/m2 ({ann[c][2]:+.1f} %)")
    lines += ["## Annual\n", "| | Ours | Reference | Diff % |", "|---|---|---|---|"]
    lines += [f"| {c[:3]} kWh/m2 | {o:.0f} | {r:.0f} | {p:+.1f} |" for c, (o, r, p) in ann.items()]
    lines += [f"| Mean temperature C | {mo['T_mean'].mean():.2f} | {mr['T_mean'].mean():.2f} | {mo['T_mean'].mean()-mr['T_mean'].mean():+.2f} C |"]
    lines += ["", "## Flags (spec thresholds: 1.5 C monthly mean, 5 % annual irradiation)\n", *(flags or ["- None"])]
    Path(a.out).write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
