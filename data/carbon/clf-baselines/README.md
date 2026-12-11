# CLF North American Material Baselines (data for Noor)

Separately licensed data: **CC BY-SA 4.0** (see `LICENSE`). Noor's code is not
covered by this licence; it reads `clf-baselines.json` as data.

- Source: Waldman, B., Habchi, R. and Palmeri, J. (2025). *2025 CLF North American
  Material Baselines Report.* Carbon Leadership Forum.
  https://doi.org/10.6084/m9.figshare.30979495.v1 — licence CC BY-SA 4.0, stated on the
  report's copyright page (p. 3 of the PDF; the figshare licence field is empty).
- Scope: A1-A3, GWP in kgCO2e per declared unit, North American industry and product
  averages. Tables ES.1 (all categories except ready-mixed concrete), ES.2 (USA ready-mixed
  concrete by region and strength) and ES.3 (Canadian ready-mixed concrete).

## How the file is made

1. On a machine with the report PDF (SHA-256 `89a0f305…19c2`, 205 pages):
   ```
   npm i --no-save pdfjs-dist@4.10.38
   node tools/carbon/clf-pdf-dump.mjs "<report>.pdf" --pages 8-18,36,50,52,67,68,70,76,81,83,85,91,93,97,103,117,121,146,154,163,177 --out data/carbon/clf-baselines/source/clf-2025-pages.txt
   ```
   This writes the text of those pages with x positions (`source/clf-2025-pages.txt`, also CC BY-SA 4.0).
2. Anywhere:
   ```
   node tools/carbon/clf-pdf-convert.mjs
   ```
   This reads the dump and writes `clf-baselines.json`. A test checks that the committed JSON is
   exactly what the converter makes from the committed dump, and compares 13 steel, glass and gypsum
   values and the national ready-mix row with values read separately from the PDF.

Every entry records its table and printed page (`source.table`, `source.page`). No value is typed
by hand. The changes Noor makes are listed in the file's `changes` field. Rows printed as "--"
(no baseline) or "See …" are left out.

`tools/carbon/clf-convert.mjs` converts the CLF Table of Values spreadsheet instead, if one
becomes downloadable; its entries record the sheet and row.
