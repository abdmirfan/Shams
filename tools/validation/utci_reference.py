#!/usr/bin/env python3
"""Generate test/fixtures/utci/utci_reference.csv from pythermalcomfort (MIT).

Used only as the oracle for src/climate/utci.ts (test/utci.test.ts). Run in a venv that has
pythermalcomfort 4.8.1:   python tools/validation/utci_reference.py [out.csv]

Columns: ta, d (= tmrt - ta), tmrt, va, rh, pa_kpa, utci_raw, valid
  utci_raw  limit_inputs=False, round_output=False (the polynomial everywhere)
  valid     1 when pythermalcomfort's own limit_inputs=True run returns a number, else 0
"""
import csv
import warnings
import sys
from pathlib import Path

import numpy as np
import pythermalcomfort
from pythermalcomfort.models import utci

warnings.filterwarnings("ignore")  # out-of-range warnings are expected with limit_inputs=True
TA = range(-20, 51, 5)
D = range(-20, 71, 10)
VA = (0.5, 1, 3, 6, 10, 17)
RH = (5, 15, 30, 60, 100)

out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "test/fixtures/utci/utci_reference.csv"
rows = []
for ta in TA:
    for d in D:
        for va in VA:
            for rh in RH:
                tmrt = ta + d
                raw = float(np.asarray(utci(tdb=ta, tr=tmrt, v=va, rh=rh, limit_inputs=False, round_output=False).utci))
                lim = float(np.asarray(utci(tdb=ta, tr=tmrt, v=va, rh=rh, limit_inputs=True, round_output=False).utci))
                rows.append((ta, d, tmrt, va, rh, raw, 0 if np.isnan(lim) else 1))
with out.open("w", newline="") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(["ta", "d", "tmrt", "va", "rh", "utci_raw", "valid"])
    for r in rows:
        w.writerow([*r[:5], repr(r[5]), r[6]])
print(f"pythermalcomfort {pythermalcomfort.__version__ if hasattr(pythermalcomfort,'__version__') else '?'}: {len(rows)} rows -> {out}")
