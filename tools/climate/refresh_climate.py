"""Six-monthly climate-data refresh: download any new ERA5 months, rebuild the
typical-year EPW for each site, and compare with the previous release.

Usage (from D:\\Shams):  python tools/climate/refresh_climate.py [baghdad ...]

Safe to re-run: finished downloads are skipped. Each release is written to
data/epw/<release>/ and never overwrites an earlier release, so old .shams
projects keep the data version they were made with.
"""
import subprocess
import sys
from pathlib import Path

from config import SITES, release

HERE = Path(__file__).resolve().parent


def run(*args):
    print(">", " ".join(args), flush=True)
    subprocess.run([sys.executable, *args], check=True, cwd=HERE.parent.parent)


def main():
    sites = sys.argv[1:] or sorted(SITES)
    version, _ = release()
    for s in sites:
        run(str(HERE / "era5_download.py"), s, "--out", "data/era5")
        run(str(HERE / "build_epw.py"), s, "--era5", "data/era5", "--out", f"data/epw/{version}", "--compare-point")
    root = HERE.parent.parent / "data" / "epw"
    older = sorted(p.name for p in root.iterdir() if p.is_dir() and p.name < version)
    if older:
        prev = older[-1]
        for s in sites:
            name = SITES[s]["name"]
            run(str(HERE / "compare_epw.py"),
                f"data/epw/{version}/IRQ_{name}_ERA5-Shams_{version}.epw",
                f"data/epw/{prev}/IRQ_{name}_ERA5-Shams_{prev}.epw",
                "--out", f"data/epw/{version}/{s}_vs_{prev}.md")
    print(f"Release {version} ready in data/epw/{version}")


if __name__ == "__main__":
    main()
