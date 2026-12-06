"""NOAA solar position (Meeus-based NOAA Solar Calculator equations).

Our own implementation from NOAA's published equations; used here only to
convert ERA5 direct-horizontal radiation into direct normal irradiance and to
compute extraterrestrial radiation. Vectorised with numpy.
"""
import numpy as np


def julian_day(ts_utc):
    """ts_utc: pandas DatetimeIndex (UTC, naive)."""
    return ts_utc.to_julian_date().to_numpy()


def sun_position(ts_utc, lat, lon):
    """Return (zenith_deg, azimuth_deg, eccentricity_factor) without refraction."""
    jd = julian_day(ts_utc)
    jc = (jd - 2451545.0) / 36525.0
    l0 = np.mod(280.46646 + jc * (36000.76983 + jc * 0.0003032), 360.0)
    m = 357.52911 + jc * (35999.05029 - 0.0001537 * jc)
    e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)
    mr = np.radians(m)
    c = (np.sin(mr) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
         + np.sin(2 * mr) * (0.019993 - 0.000101 * jc) + np.sin(3 * mr) * 0.000289)
    true_long = l0 + c
    true_anom = m + c
    r = (1.000001018 * (1 - e * e)) / (1 + e * np.cos(np.radians(true_anom)))
    omega = 125.04 - 1934.136 * jc
    app_long = true_long - 0.00569 - 0.00478 * np.sin(np.radians(omega))
    mean_obl = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60
    obl = mean_obl + 0.00256 * np.cos(np.radians(omega))
    decl = np.degrees(np.arcsin(np.sin(np.radians(obl)) * np.sin(np.radians(app_long))))
    y = np.tan(np.radians(obl / 2)) ** 2
    l0r = np.radians(l0)
    eot = 4 * np.degrees(y * np.sin(2 * l0r) - 2 * e * np.sin(mr) + 4 * e * y * np.sin(mr) * np.cos(2 * l0r)
                         - 0.5 * y * y * np.sin(4 * l0r) - 1.25 * e * e * np.sin(2 * mr))
    minutes = ts_utc.hour.to_numpy() * 60 + ts_utc.minute.to_numpy() + ts_utc.second.to_numpy() / 60
    tst = np.mod(minutes + eot + 4 * lon, 1440)
    ha = np.where(tst / 4 < 0, tst / 4 + 180, tst / 4 - 180)
    latr, dr, har = np.radians(lat), np.radians(decl), np.radians(ha)
    cosz = np.sin(latr) * np.sin(dr) + np.cos(latr) * np.cos(dr) * np.cos(har)
    zen = np.degrees(np.arccos(np.clip(cosz, -1, 1)))
    az = np.degrees(np.arctan2(np.sin(har), np.cos(har) * np.sin(latr) - np.tan(dr) * np.cos(latr))) + 180
    return zen, np.mod(az, 360), 1.0 / (r * r)


SOLAR_CONSTANT = 1361.0  # W/m2 (Kopp & Lean 2011)


def hourly_mean_cosz(ts_end_utc, lat, lon, steps=12):
    """Mean of max(cos(zenith),0) over the hour ending at each timestamp."""
    import pandas as pd
    acc = np.zeros(len(ts_end_utc))
    for k in range(steps):
        t = ts_end_utc - pd.Timedelta(minutes=60 * (k + 0.5) / steps)
        z, _, _ = sun_position(t, lat, lon)
        acc += np.maximum(np.cos(np.radians(z)), 0)
    return acc / steps
