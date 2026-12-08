"""Check (or rewrite) the CC-BY change notice in the COMMENTS 1 line of built EPW files.

The notice must list exactly the changes the build made (CC-BY-4.0 section 3(a)(1)(B)); it is
derived from the file's report JSON by build_epw.credit_text, the same function the builder uses.

    python tools/climate/credit_header.py check data/epw/2026.2
    python tools/climate/credit_header.py fix   data/epw/2026.2

`fix` replaces only the COMMENTS 1 line; every other byte of the file (the other header lines,
all 8760 data rows and the line endings) stays as it was, so the numbers of a published release
never change.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # also under python -I
import build_epw  # noqa: E402


def expected_line(epw):
    report = Path(str(epw)[: -len(".epw")] + "_report.json")
    if not report.exists():
        raise SystemExit(f"{report.name} missing: the notice is derived from the report")
    return build_epw.comments1(build_epw.processing_from_report(json.loads(report.read_text(encoding="utf-8"))))


def _split_line(raw, prefix):
    """(start, end) byte offsets of the line starting with `prefix`, end excluding its line break."""
    start = raw.find(b"\n" + prefix)
    if start < 0:
        raise SystemExit(f"no {prefix.decode()} line")
    start += 1
    end = raw.find(b"\n", start)
    if end > 0 and raw[end - 1:end] == b"\r":
        end -= 1
    return start, end


def check(epw):
    raw = Path(epw).read_bytes()
    s, e = _split_line(raw, b"COMMENTS 1,")
    return raw[s:e].decode("utf-8") == expected_line(epw)


def fix(epw):
    raw = Path(epw).read_bytes()
    s, e = _split_line(raw, b"COMMENTS 1,")
    new = raw[:s] + expected_line(epw).encode("utf-8") + raw[e:]
    if new != raw:
        Path(epw).write_bytes(new)
        return True
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=("check", "fix"))
    ap.add_argument("folder")
    a = ap.parse_args()
    files = sorted(Path(a.folder).glob("*.epw"))
    if not files:
        raise SystemExit(f"no EPW files in {a.folder}")
    bad = []
    for f in files:
        if a.mode == "fix":
            print(("rewrote " if fix(f) else "ok      ") + f.name)
        elif not check(f):
            bad.append(f.name)
    if bad:
        print("COMMENTS 1 does not match the report:", *bad, sep="\n  ")
        sys.exit(1)


if __name__ == "__main__":
    main()
