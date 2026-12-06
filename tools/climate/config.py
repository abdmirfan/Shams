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
