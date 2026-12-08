"""Site and dataset settings for building Shams climate files from ERA5.

ERA5 licence: CC-BY-4.0. Attribution text is in CREDIT below and is written
into every EPW header (COMMENTS 1).
"""

SITES = {
    "baghdad": {
        "name": "Baghdad",
        "country": "IRQ",
        # City centre (Tahrir Square area). The app's built-in file is made here.
        "lat": 33.3152, "lon": 44.3661, "elevation_m": 34.0, "tz": 3.0,
        # Baghdad International Airport (ORBI): used only to compare against
        # station-based files, which are measured there.
        "compare_point": {"lat": 33.2625, "lon": 44.2346},
        # ERA5 request box (N, W, S, E) covering both points with margin.
        "area": [33.75, 44.0, 33.0, 44.75],
    },
    # The other 17 governorate capitals (2026-12-08). Same pipeline and release window as Baghdad.
    "basra": {
        "name": "Basra", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 30.5085, "lon": 47.7804, "elevation_m": 5.0, "tz": 3.0,
        "area": [30.884, 47.405, 30.134, 48.155],
    },
    "mosul": {
        "name": "Mosul", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 36.345, "lon": 43.145, "elevation_m": 223.0, "tz": 3.0,
        "area": [36.72, 42.77, 35.97, 43.52],
    },
    "erbil": {
        "name": "Erbil", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 36.1912, "lon": 44.0092, "elevation_m": 414.0, "tz": 3.0,
        "area": [36.566, 43.634, 35.816, 44.384],
    },
    "sulaymaniyah": {
        "name": "Sulaymaniyah", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 35.5613, "lon": 45.4355, "elevation_m": 882.0, "tz": 3.0,
        "area": [35.936, 45.06, 35.186, 45.81],
    },
    "duhok": {
        "name": "Duhok", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 36.8669, "lon": 42.9503, "elevation_m": 565.0, "tz": 3.0,
        "area": [37.242, 42.575, 36.492, 43.325],
    },
    "kirkuk": {
        "name": "Kirkuk", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 35.4681, "lon": 44.3922, "elevation_m": 350.0, "tz": 3.0,
        "area": [35.843, 44.017, 35.093, 44.767],
    },
    "baqubah": {
        "name": "Baqubah", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 33.7466, "lon": 44.6437, "elevation_m": 45.0, "tz": 3.0,
        "area": [34.122, 44.269, 33.372, 45.019],
    },
    "ramadi": {
        "name": "Ramadi", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 33.4258, "lon": 43.2992, "elevation_m": 50.0, "tz": 3.0,
        "area": [33.801, 42.924, 33.051, 43.674],
    },
    "tikrit": {
        "name": "Tikrit", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 34.6071, "lon": 43.6782, "elevation_m": 110.0, "tz": 3.0,
        "area": [34.982, 43.303, 34.232, 44.053],
    },
    "hillah": {
        "name": "Hillah", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 32.4637, "lon": 44.4196, "elevation_m": 34.0, "tz": 3.0,
        "area": [32.839, 44.045, 32.089, 44.795],
    },
    "karbala": {
        "name": "Karbala", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 32.616, "lon": 44.0249, "elevation_m": 35.0, "tz": 3.0,
        "area": [32.991, 43.65, 32.241, 44.4],
    },
    "najaf": {
        "name": "Najaf", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 32.0259, "lon": 44.3462, "elevation_m": 60.0, "tz": 3.0,
        "area": [32.401, 43.971, 31.651, 44.721],
    },
    "diwaniyah": {
        "name": "Diwaniyah", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 31.9929, "lon": 44.925, "elevation_m": 20.0, "tz": 3.0,
        "area": [32.368, 44.55, 31.618, 45.3],
    },
    "kut": {
        "name": "Kut", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 32.5128, "lon": 45.8182, "elevation_m": 20.0, "tz": 3.0,
        "area": [32.888, 45.443, 32.138, 46.193],
    },
    "amarah": {
        "name": "Amarah", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 31.8356, "lon": 47.1447, "elevation_m": 10.0, "tz": 3.0,
        "area": [32.211, 46.77, 31.461, 47.52],
    },
    "nasiriyah": {
        "name": "Nasiriyah", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 31.0439, "lon": 46.2575, "elevation_m": 5.0, "tz": 3.0,
        "area": [31.419, 45.883, 30.669, 46.633],
    },
    "samawah": {
        "name": "Samawah", "country": "IRQ",
        # Governorate capital, city centre (approximate). Elevation from public gazetteers (to check).
        "lat": 31.3099, "lon": 45.2803, "elevation_m": 10.0, "tz": 3.0,
        "area": [31.685, 44.905, 30.935, 45.655],
    },
}

WINDOW_YEARS = 15   # length of the rolling record used for the typical year
ERA5_LAG_MONTHS = 6  # skip the newest months: ERA5T (preliminary) data can still be revised


def release(today=None):
    """Climate-data release for a refresh run on `today`.

    Refreshes happen every 6 months: release "YYYY.1" (Jan-Jun) or "YYYY.2"
    (Jul-Dec). The record is the WINDOW_YEARS x 12 most recent complete months
    that are at least ERA5_LAG_MONTHS old, so every calendar month appears
    exactly WINDOW_YEARS times.
    """
    import datetime as dt
    today = today or dt.date.today()
    version = f"{today.year}.{1 if today.month <= 6 else 2}"
    end_index = today.year * 12 + (today.month - 1) - ERA5_LAG_MONTHS  # last full month allowed (0-based)
    months = [divmod(i, 12) for i in range(end_index - WINDOW_YEARS * 12 + 1, end_index + 1)]
    months = [(y, m + 1) for y, m in months]
    return version, months

DATASET = "reanalysis-era5-single-levels"
VARIABLES = [
    "2m_temperature",
    "2m_dewpoint_temperature",
    "surface_pressure",
    "10m_u_component_of_wind",
    "10m_v_component_of_wind",
    "surface_solar_radiation_downwards",          # GHI (accumulated J/m2)
    "total_sky_direct_solar_radiation_at_surface",  # direct horizontal (J/m2)
    "surface_thermal_radiation_downwards",        # sky longwave (J/m2)
    "total_cloud_cover",
    "total_precipitation",
]

CREDIT = (
    "Contains modified Copernicus Climate Change Service information 2026 "
    "(ERA5 hourly data on single levels; Hersbach et al.; DOI 10.24381/cds.adbb2d47; CC-BY-4.0). "
    "Typical year selected (ISO 15927-4); direct normal irradiance derived; values interpolated to site "
    "and adjusted for elevation by Shams. Neither the European Commission nor ECMWF is responsible for any use of this information."
)


def download_months(months):
    """Months to download: the window plus the month before it, because local
    time (UTC+3) and hour-ending accumulations need a few UTC hours earlier
    than the first local hour of the window."""
    y, m = months[0]
    prev = (y - 1, 12) if m == 1 else (y, m - 1)
    return [prev] + list(months)


def timeseries_name(site_key, months):
    """File name era5_timeseries.py saves for a release's download months."""
    (y0, m0), (y1, m1) = months[0], months[-1]
    return f"{site_key}_timeseries_{y0}{m0:02d}-{y1}{m1:02d}.nc"
