# Code packs: design

Owner's idea (climatestudio-comparison.md §8, "Code profiles"): the user picks, per project,
which building codes Noor checks against. One pack per region (Iraq, US, EU/UK, Gulf, China,
International/EDGE), each versioned, and every check names **code, edition and clause**.
The research behind the shipped values is in `research/code-packs-sources.md`.

## 1. Principles

1. **Accuracy over coverage.** A value ships with a plain verdict only when a person checked it
   against the official PDF itself (§2). A value transcribed from an extraction of a freely and
   officially published text, with URL and page/table recorded, gets a verdict that is labelled
   provisional. Anything else ships as a requirement *row* (so the user sees the gap) with **no
   value used and no verdict**.
2. **Never invent, never recall.** No limit is typed from memory. A value read only by a machine
   pass over OCR text, or read from a secondary source, is a *candidate*: stored separately,
   shown greyed, never used.
3. **No code text is reprinted.** The pack stores numbers, units, clause numbers and a short
   paraphrased label (urban-analysis-part2.md §1.2: "cite values with clause; do not reprint
   the code text"). Paid standards (ISO, EN, ASHRAE, CIBSE, ICC) are not transcribed.
4. **Noor defaults stay the default.** Today's behaviour is the pack `noor-defaults`; a project
   with no pack choice behaves exactly as before.

## 2. Provenance status (per value)

| `status` (JSON) | Shown as | Verdict? | Binds an existing check (§5)? |
|---|---|---|---|
| `verified` | "verified from official PDF" | yes, plain | yes |
| `transcribed-pending` | "transcribed, source check pending" | yes, labelled "provisional: pending check against the official PDF" (`data-provisional="yes"`) | no |
| `needs-purchase` | "needs purchased standard" (the standard is paid; the row says which) | no: greyed | no |
| `not-transcribed` | "not yet transcribed" (free but not read yet, blocked, scanned images, or a machine reading that still needs a human) | no: greyed | no |
| `source-unavailable` | "source not available" (the official copy is no longer published where it was found, e.g. Iraqi code 508) | no: greyed | no |

**Update:** the laptop's source check (commits 76186ca, 93863ed) verified 40 rows (ADL 2021/2026,
AD O, Iraqi 501 Table 4-8/1); 19 remain `transcribed-pending`. **Before that check,** all 59 shipped values were `transcribed-pending`. Eight are
Iraqi code 501 Table 4-8/1 (PDF p. 127), read once from the page image by the laptop session
(the page's text layer has wrong digits, so `verify-pdf.mjs` will report them NOT FOUND in the
text: judge them on the PNG); they await the owner's confirmation. The other 51 are as follows. They were
read by the Claude agent from an automated fetch-and-extract service's answers about the official
PDFs. For table cells, two questions were asked and both answers agree, but both came from the
same cached text extraction, so they are not independent reads; the review (reviews/review-code-packs.md)
read them a third time from the same extraction. Nobody has yet looked at the PDF page itself
(no raw PDF could be downloaded in the agent's sandbox). `verifiedBy` says exactly this, row by row.

**Promotion to `verified`** (`tools/codepacks/verify-pdf.mjs`, run on a machine that can
download the PDFs):

```sh
npm i --no-save pdfjs-dist@4.10.38          # optional; without it the tool uses poppler (pdftotext, pdftoppm)
node tools/codepacks/verify-pdf.mjs ADL2_2026.pdf --page 26            # page text | rows citing this PDF
node tools/codepacks/verify-pdf.mjs ADL2_2026.pdf --page 26 --promote uk.adl2-2026.t3-1.wall,uk.adl2-2026.t3-1.roof --by "Name"
```

The tool prints the PDF's sha256, renders the page to a 150 dpi PNG (look at it: text layers can
shift table columns), dumps the page text with layout, and prints side by side every pack row
whose source URL has the same file name (or `--match <text>`), with its cited page, value and the
line numbers where that value appears on the page ("NOT FOUND" otherwise). `--promote` sets the
named rows to `verified` and writes `verifiedBy` = "<name>, <date>: checked against <file> (sha256
<16 hex>…), page N, with tools/codepacks/verify-pdf.mjs"; `--set id=value` gives a value to a
row that had none (its candidate is dropped). Then run `npx vitest run test/architect-codepacks*`:
the format test checks that every `verified` row carries such a record.

A `candidate` value (number + where it was seen) may sit on a row without a value so the next
reviewer knows what to confirm; the panel shows it greyed with "unconfirmed reading".

## 3. Pack file format (`data/codepacks/<pack>/<packVersion>.json`)

```jsonc
{
  "format": "noor-codepack",
  "formatVersion": 1,
  "id": "eu-uk",                       // registry key, [a-z0-9-]
  "packVersion": "2026.12",            // the pack's own version (data), not a code edition
  "name": { "en": "EU / UK", "ar": "الاتحاد الأوروبي / المملكة المتحدة" },
  "summary": { "en": "...", "ar": "..." },
  "climateZones": "ashrae169",         // optional: zone system the pack's applicability uses
  "options": [                         // optional per-pack choices (rating level...)
    { "id": "level", "label": {"en":"…","ar":"…"}, "values": [{ "id": "silver", "label": {…} }], "default": "silver" }
  ],
  "requirements": [ Requirement, ... ]
}
```

`Requirement`:

| field | meaning |
|---|---|
| `id` | unique in the pack, e.g. `uk.adl2-2021.t4-1.wall` |
| `check` | what Noor evaluates (§5): `envelope.u`, `leed.sda.avg1`, `tm59.b.maxHours`, `info`... |
| `code` | e.g. "Approved Document L, Volume 2: Buildings other than dwellings" |
| `edition` | e.g. "2021 edition incorporating 2023 amendments" |
| `clause` | e.g. "para 4.5, Table 4.1" |
| `label` | `{en, ar}` short paraphrase of the row (not the code's wording) |
| `quantity`, `unit` | "U-value", "W/m²K" |
| `comparison` | `max` (value ≤ limit), `min` (value ≥ limit), `info` (no Noor value: shown as a fact) |
| `limit` | number for `verified` / `transcribed-pending` (unless `info`), null otherwise |
| `candidate` | optional `{ value, seen }`: unconfirmed reading, never used |
| `applicability` | optional: `element` (wall, roof, exposedFloor, groundFloor, window, rooflight, door, partyWall), `buildingTypes` (dwelling / nonDwelling), `zones` ({system, list}), `options` ([{id, values}], all must match; e.g. Dubai rows carry `level` and `jurisdiction: dubai`), `wwr` ({min?, max?, minExclusive?, maxExclusive?} in %; bounds inclusive unless flagged, so Iraq's "≤ 20 %" is `{max: 20}` and "> 20 %" is `{min: 20, minExclusive: true}`), `effectiveFrom` / `effectiveUntil` (ISO dates), `jurisdiction` (text) |
| `status` | §2 |
| `source` | `{ title, url, page?, accessed }` |
| `licence` | e.g. "Open Government Licence v3.0", "Free download; copyright Dubai Municipality: values cited, text not reprinted" |
| `verifiedBy` | §2: how the value was read; null for rows without a value |
| `note` | optional English note for the Methods page (why greyed, caveats) |

The loader (`format.ts`) validates every field and rejects the whole pack with a list of errors
if anything is wrong (unknown status, a valued row without limit/URL/clause/`source.page`/verifiedBy,
a limit or verifiedBy on a row without a value, a candidate on a valued row, duplicate ids, bad
dates, `wwr` min > max, the old single `option` field). A broken pack is never half-used. The registry
(`registry.ts`) holds the shipped packs (static JSON imports, a few kB each) and picks the
newest `packVersion` per id.

## 4. Project choice

Saved under `ProjectState.analyses.codePacks` (the panel's `getSettings`):

```jsonc
{ "v": 1, "pack": "eu-uk", "extras": ["international"], "buildingType": "nonDwelling",
  "options": { "gulf": { "level": "silver" } },
  "constructions": { "wall": "wall-brick-240", "roof": "roof-slab", ... } }
```

- One **primary** pack plus optional **extra** packs (e.g. Gulf + International for an EDGE
  project in Dubai). Default: `noor-defaults`, no extras.
- `active.ts` keeps the current selection for the whole app (module state, like the other
  architect modules' sources). The panel's `applySettings` sets it; `AnalysisPanels.apply()`
  creates the panel on project open whenever the project has `codePacks` settings. `ANALYSES`
  lists the code-pack module last, so other panels may apply their settings (and compute) first;
  they subscribe with `packWatcher()` (`wire.ts`, over `onActivePacks()`) and recompute when the
  selection arrives, or on their next show if hidden.
- The store keeps its own copy (`structuredClone`) and notifies only when something a check
  depends on changes (pack, extras, building type, options, zone letter), not on a construction
  change. A watcher reruns only when its keys' `codeRefs` actually change.
- The Gulf pack has a `jurisdiction` option (not set / Dubai / Abu Dhabi / Saudi Arabia / Qatar).
  Al Sa'fat rows apply only with Dubai; while it is not set, the jurisdiction-scoped rows are
  hidden and counted as "not applicable".

## 5. How existing checks read limits (`bind.ts`)

Each hard-coded threshold that a code can define gets a **check key**, and the module asks:

```ts
packLimit("tm59.b.maxHours", TM59B_MAX_HOURS)  // → { value, from: "pack" | "default", ref? }
```

Rule: the first active pack (primary, then extras) with an **applicable, in-force, `verified`**
row for that key supplies the value and its code/edition/clause. Otherwise the module's existing
constant is used, labelled "Noor default". `transcribed-pending` and the greyed statuses never
change a number. Rows with `applicability.wwr` never bind (the WWR is not known here); rows with
`applicability.zones` bind only when the project's zone is known and matches exactly (a zone
without a moisture letter does not bind a lettered row). Wired today:

| module | keys | default (unchanged) |
|---|---|---|
| compliance (LEED card) | `leed.sda.avg1/2/3`, `leed.sda.exemplary`, `leed.sda.space`, `leed.ase.max` | 0.40/0.55/0.75, 0.75, 0.55, 0.10 |
| overheating | `tm52.c1.share`, `tm52.c2.max`, `tm52.c3.max`, `tm59.b.limitC`, `tm59.b.maxHours` | 0.03, 6, 4, 26, 32 |
| condensation, thermal bridges | `iso13788.phiSiCr` | 0.8 |
| code-pack panel (new) | `envelope.u` per element | none: only packs define them |

Results show the reference: each of those panels gets a "Code references" block listing, for
each key, every active pack's row as "code, edition, clause: value (status)", or "Noor default:
no row in <pack>". With today's data every one of these keys is `needs-purchase` or
`not-transcribed` in the packs (CIBSE, ISO, EN and LEED texts are paid or blocked), so the
numbers do not change; the block says so plainly.

## 6. Envelope U-value check (new, in the code-pack panel)

Constructions: the project's construction per element, chosen in the panel, defaulting to the
energy engine's default set (`src/energy/assemble.ts` DEFAULT_CONSTRUCTION_SETS "iraq-typical").
U-values come from the same code as condensation/bridges: `constructionU()` (ISO 6946 via
`src/materials/uvalue.ts`, combined method for bridged layers) for opaque elements and the
library's EN 673 centre-of-glass U for glazing. Verdict rules:

- walls, roofs, exposed floors, doors: `U ≤ limit` → "meets", else "exceeds" (per element row);
  on a `transcribed-pending` row followed by "(provisional: pending check against the official PDF)";
- rows not yet in force: "would meet" / "would exceed" with the date it takes effect; rows past
  `effectiveUntil` (superseded): no verdict;
- ground floors: no verdict. Noor's U covers the layers only; codes mean the ISO 13370 floor U
  including the ground;
- windows/rooflights: no verdict. Codes limit the whole-window U (frame included, EN ISO
  10077); Noor has centre-of-glass only. The value is shown for information;
- rows with `applicability.wwr`: when the context carries a WWR (`ApplyContext.wwr`, %), rows
  whose range excludes it are hidden (`wwrIn`); without one, both rows are listed with no verdict
  (the panel does not pass a WWR yet: the energy result's envelope would give it);
- wording follows the compliance rule: "meets <code> <clause> for this element", never
  "compliant building".

## 7. Climate zone (`zones.ts`)

ASHRAE 169 thermal zone, as reproduced in IECC 2021 Table C301.3 (free ICC sample, see the
sources file): CDD10 and HDD18 from the project's climate file, with the daily mean taken as the
mean of the 24 hourly dry-bulb values (the free text does not state the daily basis; ASHRAE 169
itself is paid; stated in the result). Moisture letter from IECC C301.3 items 3-5: marine test
from monthly means; dry test `P < 20(T + 14)`, `20(T + 7)` or `20T` by the share of precipitation
in the high-sun half-year (Apr–Sep north, Oct–Mar south). The marine test reads "between" as
strict (`-3 < coldest < 18`) and requires winter rain > 0. Precipitation comes from the EPW rain
depth; when the file has none, fewer than 90 % of hours are readable, or every month is zero
(many EPW writers fill the column with 0 when they have no data) the letter is "not determined".
The result shows the margin between the year's precipitation and the dry limit, highlighted when
it is under 25 mm (one ERA5 year can flip B/A: Mosul P 456 mm against a limit of 455 mm).
The zone is computed from the plain built-in climate file of the project's release (not a
future-climate transform). A typical-year file gives one
year's rain, not a 30-year normal: said in the result. Zones are only used to filter
requirements whose `applicability.zones` uses that system. China's thermal design zones
(GB 50176) are not computed: their definitions were not verified from an official text.

## 8. Panel (Reports tab, "Code packs")

- Pick primary pack, extras, building type, pack options, constructions per element.
- Climate zone line (computed off the main thread's critical path: the EPW is parsed once and
  cached by `loadBuiltinClimate`; CDD/HDD is one pass over 8760 values, < 1 ms).
- Requirement list per pack, grouped by code: label, `code, edition, clause`, limit, Noor's
  value and verdict (provisional for `transcribed-pending`); greyed rows for `needs-purchase` and
  `not-transcribed` with their status and candidate.
- EN + AR; numbers, units, clause ids and Latin code names in LTR isolation (`⁦…⁩`) inside Arabic
  only (`isoFor(lang)`); Arabic text and the English UI get no isolates.
- Rendering is chunk-free: < 200 rows, no heavy work on the main thread.

## 9. Requests to the main build (files this thread must not edit)

1. `src/ui/analyses/services.ts` `HostClimate`: add `rainDepth` (EPW col 33) so the zone
   resolver can use the host climate service instead of loading the built-in file itself
   (a user EPW would then also give the moisture letter).
2. `src/project`: nothing needed (settings travel in `analyses.codePacks`). If the project file
   ever gets a top-level "codes" field, migrate from `analyses.codePacks`.
3. `src/export` / report PDF: print the active packs and the "Code references" lines in the
   methods appendix (§9 of climatestudio-comparison.md "Methods & proof").
4. Energy thread: pass the energy result's envelope (`EnvelopeSurface[]`) and the room
   construction sets to `setCodePackEnvelope()` so the envelope check uses the real per-room
   constructions and window-to-wall ratio instead of the panel's chosen set.
5. `THIRD_PARTY_NOTICES.md` / docs: list the official sources and licences of shipped values
   (UK: OGL v3.0; Dubai, IFC/EDGE, ICC sample: cited facts, no text reproduced).
