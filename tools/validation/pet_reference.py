#!/usr/bin/env python3
"""Generate test/fixtures/pet/pet_reference.csv from pythermalcomfort (MIT).

Used only as the oracle for src/climate/pet.ts (test/pet.test.ts). pythermalcomfort's
pet_steady is the Walther & Goestchel (2018) corrected MEMI. Run in a venv with
pythermalcomfort 4.8.1 and scipy:   python tools/validation/pet_reference.py [out.csv]

The oracle rounds PET to 0.01 K; this script switches that rounding off (module-level
`round` shadowed) and records whether both solves really balance (fsolve's flag and a residual below 1e-3 W/m2),
so the test can skip points where the oracle has no steady state.

Columns: person, ta, tmrt, v (m/s at body height), rh, p_hpa, pet, converged
"""
import csv
import sys
from pathlib import Path

import numpy as np
from scipy import optimize

import pythermalcomfort.models.pet_steady  # noqa: F401  (the package re-exports the function under this name)

mod = sys.modules["pythermalcomfort.models.pet_steady"]

_flags = []
_fsolve = optimize.fsolve


def _fsolve_flag(f, x0, args=(), **kw):
    x, info, ier, msg = _fsolve(f, x0, args=args, full_output=True, **kw)
    # fsolve can report success (ier 1, step tolerance) while stalled on a kink of the balances
    # with residuals of several W/m2, so a point counts as converged only if it really balances.
    resid = np.max(np.abs(np.atleast_1d(f(x, *args))))
    _flags.append(ier == 1 and resid < 1e-3)
    return x


mod.optimize = type("O", (), {"fsolve": staticmethod(_fsolve_flag)})
mod.round = lambda x, n=None: x  # keep full precision

# Persons: Hoeppe's standard person (RayMan defaults) and variants.
# met in the oracle's units: met * 58.2 = activity W added to the basal metabolism.
PERSONS = {
    "std": dict(met=80 / 58.2, clo=0.9, position="standing", age=35, sex="male", weight=75, height=1.75),
    "summer": dict(met=80 / 58.2, clo=0.5, position="standing", age=35, sex="male", weight=75, height=1.75),
    "female_sit": dict(met=1.2, clo=0.4, position="sitting", age=25, sex="female", weight=60, height=1.62),
    "walk": dict(met=2.0, clo=0.25, position="standing", age=50, sex="male", weight=90, height=1.8),
}
TA = (-5, 5, 15, 25, 35, 45, 50)
D = (-10, 0, 10, 25, 45, 60)
V = (0.1, 0.5, 1.5, 4.0)
RH = (8, 30, 70)
P = (1013.25, 1000.0)

out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "test/fixtures/pet/pet_reference.csv"
out.parent.mkdir(parents=True, exist_ok=True)
rows = []
for name, pers in PERSONS.items():
    for ta in TA:
        for d in D:
            for v in V:
                for rh in RH:
                    for p in P:
                        if p != 1013.25 and (v != 0.5 or rh != 30):
                            continue  # pressure only spot-checked
                        _flags.clear()
                        val = float(mod._pet_steady_vectorised(ta, ta + d, v, rh, pers["met"], pers["clo"], p,
                                                               pers["position"], pers["age"], pers["sex"],
                                                               pers["weight"], pers["height"], 0))
                        conv = all(_flags)
                        rows.append((name, ta, ta + d, v, rh, p, val, int(conv)))
with out.open("w", newline="") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(["person", "ta", "tmrt", "v", "rh", "p_hpa", "pet", "converged"])
    for r in rows:
        w.writerow([*r[:6], repr(r[6]), r[7]])
print(f"{len(rows)} rows ({sum(r[7] for r in rows)} converged) -> {out}")
