#!/usr/bin/env python3
"""Compares Noor's BESTEST runs (eplusout.sql in <runs>/<case>/out) with reference.json.

Usage: python3 -I compare.py <runs dir> [out.md]

Heating/cooling: annual sensible energy (MWh) and the peak hourly sensible load (kW), from the
ideal-loads sensible outputs that the test adds. Free floating: hourly zone air temperature
(minimum, maximum, annual mean). Verdicts: inside the acceptance limits (annual loads), inside the
range of the reference programs, and the difference from EnergyPlus's own reference result.
"""
import json
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REF = json.load(open(os.path.join(HERE, "reference.json")))
EPI = REF["programs"].index("EnergyPlus")


def series(db, name):
    q = """select d.Value from ReportData d join ReportDataDictionary k on d.ReportDataDictionaryIndex = k.ReportDataDictionaryIndex
           join Time t on d.TimeIndex = t.TimeIndex
           where k.Name = ? and k.ReportingFrequency = 'Hourly' and (t.EnvironmentPeriodIndex in
             (select EnvironmentPeriodIndex from EnvironmentPeriods where EnvironmentType = 3)) order by d.TimeIndex"""
    return [r[0] for r in db.execute(q, (name,))]


def results(case_dir):
    db = sqlite3.connect(os.path.join(case_dir, "out", "eplusout.sql"))
    out = {}
    h = series(db, "Zone Ideal Loads Zone Sensible Heating Energy")
    if h:
        c = series(db, "Zone Ideal Loads Zone Sensible Cooling Energy")
        assert len(h) == 8760 and len(c) == 8760, (case_dir, len(h), len(c))
        out["heat"] = sum(h) / 3.6e9
        out["cool"] = sum(c) / 3.6e9
        out["peakHeat"] = max(h) / 3.6e6
        out["peakCool"] = max(c) / 3.6e6
    else:
        t = series(db, "Zone Mean Air Temperature")
        assert len(t) == 8760, (case_dir, len(t))
        out["minT"], out["maxT"], out["meanT"] = min(t), max(t), sum(t) / len(t)
    err = open(os.path.join(case_dir, "out", "eplusout.err"), errors="replace").read()
    out["warnings"] = err.count("** Warning **")
    out["severe"] = err.count("** Severe  **") + err.count("**  Fatal  **")
    return out


def main():
    runs = sys.argv[1]
    rows, fails = [], 0
    for case in sorted(os.listdir(runs), key=lambda s: (s.endswith("FF"), s)):
        d = os.path.join(runs, case)
        base = case.replace("-simple", "")
        ref = REF["cases"].get(base)
        if not ref or not os.path.isfile(os.path.join(d, "in.idf")):
            continue
        if not os.path.isfile(os.path.join(d, "out", "eplusout.sql")):
            # EnergyPlus did not finish: a failure, not a skipped case.
            fails += 1
            rows.append((case, "errors", "no results", None, False, None, None, False, None, "?", None))
            continue
        r = results(d)
        if r["severe"]:
            fails += 1
        for k in ("heat", "cool", "peakHeat", "peakCool", "minT", "maxT", "meanT"):
            if k not in r or k not in ref:
                continue
            v, e = r[k], ref[k]
            progs = [p for p in e.get("programs", []) if not (p == 0 and base == "960")]
            lo_p, hi_p = (min(progs), max(progs)) if progs else e["range"]
            in_progs = lo_p - 1e-9 <= v <= hi_p + 1e-9
            lim = e.get("limits")
            in_lim = None
            if lim:
                lo, hi = min(lim), max(lim)
                in_lim = lo - 1e-9 <= v <= hi + 1e-9
            ep = e["programs"][EPI] if "programs" in e else None
            diff = (v - ep) if ep is not None else None
            rel = (diff / ep * 100) if ep else None
            if in_lim is False and not case.endswith("-simple"):
                fails += 1
            rows.append((case, k, v, lim, False, in_lim, (lo_p, hi_p), in_progs, ep, diff, rel))
        rows.append((case, "errors", r["warnings"], None, False, None, None, r["severe"] == 0, None, r["severe"], None))
    md = ["| Case | Quantity | Noor | Acceptance limits | In limits | Reference programs | In range | EnergyPlus ref | Noor - E+ |", "|---|---|---|---|---|---|---|---|---|"]
    for case, k, v, lim, doubtful, in_lim, rng, in_r, ep, diff, rel in rows:
        if k == "errors":
            md.append(f"| {case} | EnergyPlus warnings / severe | {v} / {diff} | | | | {'yes' if in_r else '**NO**'} | | |")
            continue
        unit = {"heat": "MWh", "cool": "MWh", "peakHeat": "kW", "peakCool": "kW"}.get(k, "°C")
        lim_s = "" if not lim else f"{min(lim):.2f}-{max(lim):.2f}" + (" (doubtful)" if doubtful else "")
        in_l = "" if in_lim is None else ("yes" if in_lim else "**NO**")
        ep_s = "" if ep is None else f"{ep:.3f}"
        d_s = "" if diff is None else (f"{diff:+.3f} ({rel:+.1f} %)" if rel is not None and unit != "°C" else f"{diff:+.2f}")
        md.append(f"| {case} | {k} {unit} | {v:.3f} | {lim_s} | {in_l} | {rng[0]:.3f}-{rng[1]:.3f} | {'yes' if in_r else 'no'} | {ep_s} | {d_s} |")
    text = "\n".join(md) + f"\n\nFailures (outside the acceptance limits, severe errors or no results; simple-glazing comparison runs not counted): {fails}\n"
    if len(sys.argv) > 2:
        open(sys.argv[2], "w").write(text)
    print(text)
    sys.exit(1 if fails else 0)


main()
