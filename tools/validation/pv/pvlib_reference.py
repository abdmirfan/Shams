"""
Reference PV yields for Noor's PV tests (test/pv/pv-validation.test.ts), made
with pvlib-python (BSD-3; NOT shipped with Noor, used only as an oracle).

Same weather and the same model chain Noor implements, computed independently:
SPA sun position at hh:30 local standard time, Perez 1990 transposition
(pvlib 'perez', dni_extra, relative air mass Kasten-Young), isotropic ground
albedo 0.2, physical IAM with AR coating n_ar = 1.29 on beam and Marion's
integrated IAM on sky diffuse and ground, SAM NOCT cell temperature
(T_NOCT 45, eta 0.19, array height 1), PVWatts DC with gamma -0.0037.

Run:  python tools/validation/pv/pvlib_reference.py data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw > test/fixtures/pv/baghdad-pvlib.json
      python tools/validation/pv/pvlib_reference.py data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw > test/fixtures/pv/baghdad-pvlib-2026.2d.json
"""
import json, sys
import numpy as np, pandas as pd, pvlib
from functools import partial

epw, meta = pvlib.iotools.read_epw(sys.argv[1], coerce_year=2019)
lat, lon, tz = meta["latitude"], meta["longitude"], meta["TZ"]
# EPW record hh covers hh:00-hh+1:00 local standard time; evaluate at hh:30.
idx = pd.date_range("2019-01-01 00:30", periods=8760, freq="h", tz=f"Etc/GMT{-int(tz):+d}")
dni = epw["dni"].to_numpy(float); dhi = epw["dhi"].to_numpy(float); ghi = epw["ghi"].to_numpy(float)
tair = epw["temp_air"].to_numpy(float); wind = epw["wind_speed"].to_numpy(float)
dni = np.where(dni > 0, dni, 0); dhi = np.where(dhi > 0, dhi, 0)

sp = pvlib.solarposition.get_solarposition(idx, lat, lon, altitude=meta.get("altitude", 0), method="nrel_numpy")
zen = sp["apparent_zenith"].to_numpy(); az = sp["azimuth"].to_numpy()
cosz = np.cos(np.radians(zen))
ghi_c = dhi + dni * np.maximum(cosz, 0)  # closure GHI, as Noor's ground uses DHI + DNI sin(alt)
dni_extra = pvlib.irradiance.get_extra_radiation(idx).to_numpy()
am = pvlib.atmosphere.get_relative_airmass(zen)

iam_ar = partial(pvlib.iam.physical, n_ar=1.29)
planes = [(0, 180), (20, 180), (33, 180), (45, 180), (90, 180), (90, 90), (90, 270), (90, 0), (30, 135), (60, 225)]
out = {"pvlib": pvlib.__version__, "epw": sys.argv[1].split("/")[-1], "planes": []}
for tilt, azim in planes:
    poa = pvlib.irradiance.get_total_irradiance(tilt, azim, zen, az, dni, ghi_c, dhi, dni_extra=dni_extra,
                                                airmass=am, albedo=0.2, model="perez")
    aoi = pvlib.irradiance.aoi(tilt, azim, zen, az)
    fd = pvlib.iam.marion_diffuse("physical", tilt, n_ar=1.29)
    beam = np.nan_to_num(np.asarray(poa["poa_direct"])); sky = np.nan_to_num(np.asarray(poa["poa_sky_diffuse"])); gnd = np.nan_to_num(np.asarray(poa["poa_ground_diffuse"]))
    eff = beam * iam_ar(aoi) + sky * fd["sky"] + gnd * fd["ground"]
    eff = np.nan_to_num(eff)
    glob = beam + sky + gnd
    tc = pvlib.temperature.noct_sam(glob, tair, wind, 45, 0.19, array_height=1)
    pdc = pvlib.pvsystem.pvwatts_dc(eff, tc, 1.0, -0.0037)  # kW per kWp for one hour = kWh/kWp
    pdc = np.where(glob > 0, np.maximum(pdc, 0), 0)
    months = idx.month.to_numpy() - 1
    # Glazed flat-plate collector (IEA SHC 2004 typical: 0.78, 3.2, 0.015), plain glass IAM, Tm 50 °C.
    fdg = pvlib.iam.marion_diffuse("physical", tilt)
    effg = np.nan_to_num(beam * pvlib.iam.physical(aoi) + sky * fdg["sky"] + gnd * fdg["ground"])
    dT = 50 - tair
    q = np.where(glob > 0, np.maximum(0, 0.78 * effg - 3.2 * dT - 0.015 * dT * dT), 0)
    out["planes"].append({
        "tilt": tilt, "azimuth": azim,
        "poa": float(glob.sum() / 1000), "poaBeam": float(beam.sum() / 1000), "poaSky": float(sky.sum() / 1000), "poaGround": float(gnd.sum() / 1000),
        "eff": float(eff.sum() / 1000),
        "specific": float(pdc.sum()),
        "thermal": float(q.sum() / 1000),
        "monthly": [float(pdc[months == m].sum()) for m in range(12)],
    })
print(json.dumps(out, indent=1))
