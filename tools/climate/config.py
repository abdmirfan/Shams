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

# Reference stations for the optional station correction (bias_correct.py). NOAA ISD-Lite ids
# (USAF-WBAN) and coordinates/elevations as listed in NOAA's isd-history.csv (2026-12-08).
# Distances to the city point are all <= 14 km. "reports": what ISD-Lite holds 2015-2025
# (most Iraqi stations send 3-hourly SYNOP only). Licence: docs/climate-licences.md; the files are
# never committed or shipped.
STATIONS = {
    "baghdad": {"usaf": "406500", "wban": "99999", "name": "Baghdad Intl Airport", "lat": 33.267, "lon": 44.233, "elevation_m": 34.7, "reports": "hourly"},
    "basra": {"usaf": "406890", "wban": "99999", "name": "Basrah Intl", "lat": 30.549, "lon": 47.662, "elevation_m": 3.4, "reports": "hourly"},
    "mosul": {"usaf": "406080", "wban": "99999", "name": "Mosul", "lat": 36.306, "lon": 43.147, "elevation_m": 216.1, "reports": "3-hourly, gap 2015-2016"},
    "erbil": {"usaf": "406356", "wban": "99999", "name": "Erbil Intl", "lat": 36.233, "lon": 43.967, "elevation_m": 408.7, "reports": "hourly"},
    "sulaymaniyah": {"usaf": "406230", "wban": "99999", "name": "Sulaymaniyah", "lat": 35.55, "lon": 45.45, "elevation_m": 853.0, "reports": "hourly from 2013"},
    # ISD lists 276 m, far below the town (~565 m): check in WMO OSCAR before use. Sparse, ends 2023-07.
    "duhok": {"usaf": "406060", "wban": "99999", "name": "Duhok", "lat": 36.867, "lon": 43.0, "elevation_m": 276.0, "reports": "sparse 3-hourly 2015-2023"},
    "kirkuk": {"usaf": "406210", "wban": "99999", "name": "Kirkuk AB", "lat": 35.469, "lon": 44.349, "elevation_m": 323.4, "reports": "3-hourly"},
    # Owner's choice (not FOB War Horse).
    "baqubah": {"usaf": "406380", "wban": "99999", "name": "Al Khalis", "lat": 33.833, "lon": 44.533, "elevation_m": 44.0, "reports": "partial 3-hourly from 2015"},
    "ramadi": {"usaf": "406450", "wban": "99999", "name": "Ramadi", "lat": 33.45, "lon": 43.317, "elevation_m": 48.0, "reports": "partial 3-hourly from 2017"},
    "tikrit": {"usaf": "406330", "wban": "99999", "name": "Tikrit", "lat": 34.567, "lon": 43.7, "elevation_m": 107.0, "reports": "sparse"},
    "hillah": {"usaf": "406570", "wban": "99999", "name": "Hillah", "lat": 32.45, "lon": 44.45, "elevation_m": 27.0, "reports": "3-hourly from 2015"},
    "karbala": {"usaf": "406560", "wban": "99999", "name": "Karbala", "lat": 32.567, "lon": 44.05, "elevation_m": 29.0, "reports": "3-hourly"},
    "najaf": {"usaf": "406700", "wban": "99999", "name": "Najaf", "lat": 31.95, "lon": 44.317, "elevation_m": 32.0, "reports": "hourly from 2013"},
    "diwaniyah": {"usaf": "406720", "wban": "99999", "name": "Diwaniyah", "lat": 31.95, "lon": 44.95, "elevation_m": 20.0, "reports": "3-hourly from 2014"},
    "kut": {"usaf": "406640", "wban": "99999", "name": "Kut", "lat": 32.5, "lon": 45.817, "elevation_m": 19.0, "reports": "3-hourly from 2015"},
    "amarah": {"usaf": "406800", "wban": "99999", "name": "Amarah", "lat": 31.85, "lon": 47.167, "elevation_m": 9.0, "reports": "3-hourly"},
    "nasiriyah": {"usaf": "406760", "wban": "99999", "name": "Nasiriyah", "lat": 31.017, "lon": 46.233, "elevation_m": 3.0, "reports": "3-hourly"},
    "samawah": {"usaf": "406740", "wban": "99999", "name": "Samawah", "lat": 31.267, "lon": 45.267, "elevation_m": 6.0, "reports": "3-hourly from 2012"},
}
for _k, _st in STATIONS.items():
    SITES[_k]["station"] = _st

WINDOW_YEARS = 15   # length of the rolling record used for the typical year
ERA5_LAG_MONTHS = 6  # skip the newest months: ERA5T (preliminary) data can still be revised


RELEASE_RE = r"^(\d{4})\.([12])([a-z]?)$"


def parse_release(name):
    """Split a release name such as "2026.2" or "2026.2b" into ("2026.2", "b")."""
    import re
    m = re.match(RELEASE_RE, str(name))
    if not m:
        raise ValueError(f'release must look like "2026.2" or "2026.2b", not {name!r}')
    return f"{m.group(1)}.{m.group(2)}", m.group(3)


def release_window(version):
    """The fixed data window of a release, set by its name alone (never by the run date).

    "YYYY.2" uses the WINDOW_YEARS x 12 months ending in June of YYYY, "YYYY.1" the months
    ending in December of YYYY-1: the window a run in December (YYYY.2) or June (YYYY.1)
    has always used, so 2026.2 is 2011-07 to 2026-06. A letter suffix (2026.2b, 2026.2c)
    is a different processing of the same window.
    """
    base, _ = parse_release(version)
    year, half = (int(x) for x in base.split("."))
    end_y, end_m = (year, 6) if half == 2 else (year - 1, 12)
    end_index = end_y * 12 + (end_m - 1)
    months = [divmod(i, 12) for i in range(end_index - WINDOW_YEARS * 12 + 1, end_index + 1)]
    return [(y, m + 1) for y, m in months]


def current_release(today=None):
    """Release name of a six-monthly refresh run on `today`: "YYYY.1" (Jan-Jun) or "YYYY.2" (Jul-Dec)."""
    import datetime as dt
    today = today or dt.date.today()
    return f"{today.year}.{1 if today.month <= 6 else 2}"


def window_is_final(version, today=None):
    """True when every month of the release window is at least ERA5_LAG_MONTHS old on `today`
    (ERA5T, the preliminary data of the newest months, can still be revised)."""
    import datetime as dt
    today = today or dt.date.today()
    y, m = release_window(version)[-1]
    return y * 12 + (m - 1) <= today.year * 12 + (today.month - 1) - ERA5_LAG_MONTHS


_PINNED = None


def pin_release(version):
    """Pin the release for this process (the tools' --release option). Returns the base name."""
    global _PINNED
    base, _ = parse_release(version)
    _PINNED = base
    return base


def release(version=None, today=None):
    """(release name, data window) for a build.

    The window always follows from the release name (release_window), so a release can be
    rebuilt identically at any later date. Order: `version` if given, else the release pinned
    with --release (pin_release), else the release of a refresh run on `today`, which is
    printed so it is never chosen silently.
    """
    if version is None:
        version = _PINNED
    if version is None:
        version = current_release(today)
        import sys
        print(f"note: no --release given; using {version} (from the date), window "
              f"{_fmt_window(release_window(version))}", file=sys.stderr)
    base, _ = parse_release(version)
    return base, release_window(base)


def _fmt_window(months):
    (y0, m0), (y1, m1) = months[0], months[-1]
    return f"{y0}-{m0:02d} to {y1}-{m1:02d}"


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

# Attribution head of every EPW (COMMENTS 1). The list of changes is NOT part of it: build_epw.py
# writes it per build from what that build really did (credit_text), as CC-BY-4.0 3(a)(1)(B) asks.
CREDIT = (
    "Contains modified Copernicus Climate Change Service information 2026 "
    "(ERA5 hourly data on single levels; Hersbach et al.; DOI 10.24381/cds.adbb2d47; CC-BY-4.0)."
)
CREDIT_TAIL = "Neither the European Commission nor ECMWF is responsible for any use of this information."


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


def station_timeseries_name(site_key, months):
    """File name era5_timeseries.py --station saves (ERA5 at the reference station's grid point)."""
    (y0, m0), (y1, m1) = months[0], months[-1]
    return f"{site_key}_station_timeseries_{y0}{m0:02d}-{y1}{m1:02d}.nc"


# Variables needed at a reference station (bias_correct.py): temperature, dew point, pressure.
STATION_VARIABLES = ["2m_temperature", "2m_dewpoint_temperature", "surface_pressure"]
