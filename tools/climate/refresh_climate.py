"""Six-monthly climate-data refresh: download any new ERA5 months, rebuild the
typical-year EPW for each site, and compare with the previous release.

Usage (from D:\\Shams):  python tools/climate/refresh_climate.py --release 2027.1 [baghdad basra ...]   (no names = all sites)

The release name is required: it fixes the data window (config.release_window), never today's
date. The run stops if that window still contains preliminary ERA5T months.

"YYYY.N" is plain ERA5, so it is built with --no-elevation; --elevation-variant also builds the
elevation-adjusted "YYYY.Nb" (naming convention of src/climate/builtin.ts and releases.json).

Safe to re-run: finished downloads are skipped. Each release is written to
data/epw/<release>/ and never overwrites an earlier release, so old .noor
projects keep the data version they were made with. A new release ships only once it is
listed in data/epw/releases.json (npm run check:climate). Comparison-point builds and the
comparison reports are internal: data/internal/epw/<release>/.
"""
import argparse
import subprocess
import sys
from pathlib import Path

from config import SITES, parse_release, window_is_final

HERE = Path(__file__).resolve().parent


def run(*args):
    print(">", " ".join(args), flush=True)
    subprocess.run([sys.executable, *args], check=True, cwd=HERE.parent.parent)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("sites", nargs="*")
    ap.add_argument("--release", required=True, metavar="YYYY.N", help="release to build, e.g. 2027.1")
    ap.add_argument("--elevation-variant", action="store_true",
                    help="also build the elevation-adjusted variant YYYY.Nb into data/epw/YYYY.Nb/")
    a = ap.parse_args()
    version, letter = parse_release(a.release)
    if letter:
        raise SystemExit("refresh builds the plain release; build lettered variants with build_epw.py --release")
    if not window_is_final(version):
        raise SystemExit(f"the data window of {version} still has preliminary ERA5T months; wait until it is final")
    sites = a.sites or sorted(SITES)
    rel = ["--release", version]
    internal = f"data/internal/epw/{version}"
    if a.elevation_variant:
        # Terrain height for the elevation adjustment (one small file, downloaded once).
        run(str(HERE / "era5_orography.py"), "--out", "data/era5")
    for s in sites:
        # Fast path: ERA5 point time series (one request per site, no MARS queue); skipped if already downloaded.
        run(str(HERE / "era5_timeseries.py"), s, "--out", "data/era5", *rel)
        # "YYYY.N" is plain ERA5 (naming convention of builtin.ts and releases.json): no elevation adjustment.
        run(str(HERE / "build_epw.py"), s, "--era5", "data/era5", "--out", f"data/epw/{version}", "--no-elevation", *rel)
        if "compare_point" in SITES[s]:
            run(str(HERE / "build_epw.py"), s, "--era5", "data/era5", "--out", internal, "--compare-point-only", "--no-elevation", *rel)
        if a.elevation_variant:
            run(str(HERE / "build_epw.py"), s, "--era5", "data/era5", "--out", f"data/epw/{version}b", "--release", f"{version}b")
    root = HERE.parent.parent / "data" / "epw"
    older = sorted(p.name for p in root.iterdir() if p.is_dir() and p.name < version and p.name[-1].isdigit())
    if older:
        prev = older[-1]
        for s in sites:
            name = SITES[s]["name"]
            if not (root / prev / f"IRQ_{name}_ERA5-Shams_{prev}.epw").exists():
                continue  # new site: nothing to compare with yet
            (HERE.parent.parent / internal).mkdir(parents=True, exist_ok=True)
            run(str(HERE / "compare_epw.py"),
                f"data/epw/{version}/IRQ_{name}_ERA5-Shams_{version}.epw",
                f"data/epw/{prev}/IRQ_{name}_ERA5-Shams_{prev}.epw",
                "--out", f"{internal}/{s}_vs_{prev}.md")
    print(f"Release {version} built in data/epw/{version}. It ships only after it is added to "
          "data/epw/releases.json (see tools/climate/README.md).")


if __name__ == "__main__":
    main()
