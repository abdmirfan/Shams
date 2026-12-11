# CLF North American Material Baselines (data for Noor)

Separately licensed data: **CC BY-SA 4.0** (see `LICENSE`). Noor's code is not
covered by this licence; it reads `clf-baselines.json` as data.

- Source: Carbon Leadership Forum, *CLF North American Material Baselines*
  (2025 report, rev. 2025-12-19; 2026 Table of Values spreadsheet, rev. 2026-07-20),
  https://carbonleadershipforum.org/clf-north-american-material-baselines/
- Suggested citation (from the CLF page): Waldman, B., Habchi, R., and Palmeri, J. (2026).
  *2026 CLF North American Material Baselines: Table of Values and Documentation Spreadsheet.*
  Carbon Leadership Forum.
- Scope: A1-A3, GWP in kgCO2e per declared unit, North American industry averages.

## How the file is made

```
node tools/carbon/clf-convert.mjs "<downloaded CLF spreadsheet>.xlsx" --version v2026 --revision 2026-07-20
```

Each entry is one spreadsheet row, with `source.sheet` and `source.row`, the value and
the declared unit as written. The input file's SHA-256 is stored under `input.sha256`.
The changes Noor makes are listed in the file's `changes` field.

## Current state

`status: "not-converted"`: the spreadsheet could not be downloaded from the build
environment on 2026-12-11 (see `statusNote`). The file ships with no entries and
Noor shows "no CLF value" until it is converted. No value was typed in by hand.
