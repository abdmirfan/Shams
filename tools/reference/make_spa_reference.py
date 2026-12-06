"""Generate the NREL SPA reference table used by Shams' solar tests.

Requires pvlib (BSD-3). Output: test/fixtures/spa_reference.csv
Hourly, full year 2026, 10 Iraqi city locations, apparent elevation
(SPA refraction, standard 1010 hPa / 10 C) and azimuth.
"""
import pandas as pd
import pvlib

CITIES = {
    "Baghdad": (33.3152, 44.3661), "Basra": (30.5085, 47.7804), "Mosul": (36.3450, 43.1450),
    "Erbil": (36.1911, 44.0092), "Najaf": (32.0259, 44.3462), "Karbala": (32.6160, 44.0249),
    "Kirkuk": (35.4681, 44.3922), "Sulaymaniyah": (35.5613, 45.4373), "Nasiriyah": (31.0439, 46.2576),
    "Ramadi": (33.4206, 43.3078),
}
times = pd.date_range("2026-01-01", "2026-12-31 23:00", freq="h", tz="UTC")
rows = []
for name, (lat, lon) in CITIES.items():
    sp = pvlib.solarposition.get_solarposition(times, lat, lon, method="nrel_numpy")
    for t, el, tel, az in zip(times, sp.apparent_elevation, sp.elevation, sp.azimuth):
        rows.append((name, lat, lon, int(t.timestamp()), round(el, 5), round(tel, 5), round(az, 5)))
pd.DataFrame(rows, columns=["city", "lat", "lon", "utc_s", "apparent_elev", "true_elev", "azimuth"]).to_csv(
    "test/fixtures/spa_reference.csv", index=False)
print(len(rows))
