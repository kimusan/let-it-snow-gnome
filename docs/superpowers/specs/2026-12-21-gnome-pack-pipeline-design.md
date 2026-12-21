# Gnome pack pipeline and livelier cadence — design

Date: Dec 21 2026. Status: approved in conversation (user picked
option B and directed the cadence change).

## Why

The delivered sprite sheets are not one uniform character scale
(fixed in the loader with a measured SHEET_SCALE table), and the
loader carries growing per-sheet complexity: five file opens per
personality, optional-sheet logic, and the scale table. Baking
uniform scale at build time and packing one file per gnome
removes most of that runtime code and gives art re-delivery a
clear workflow. Separately, live rounds show almost never more
than one gnome on screen: first arrival waits 60s idle and
further arrivals space 45s apart while a typical visit lasts
only ~15-30s, so gnomes rarely overlap and snowball fights
(the marquee v1.4 interaction, which needs company) almost never
get a chance.

## Pack pipeline (user-approved approach B)

- `gnomes/src/` holds the pristine delivered sheets: the 30
  PNGs and their slice JSONs move there (git mv). The slicer
  (`tools/slice-gnome-sheets.py`) paths update to `gnomes/src/`.
- New build tool `tools/pack-gnome-sheets.py`: per personality,
  reads the src sheets, rescales every auxiliary row to the
  main sheet's walk-row character scale (the measured
  SHEET_SCALE factors move into this tool — runtime scaling
  code becomes build-time), and packs all available action
  rows into `gnomes/packed/gnomeN.png` plus `gnomeN.json`
  (frame rects, row order = ACTIONS order, plus which action
  rows are present).
- Mandatory vs optional stays: main and `-2` sheets are
  required to pack a personality (as today); `-3/-4/-5` are
  optional and their rows are simply absent when the source
  sheet is missing — availability degrades per action.
- Loader (`gnomeLayer.js`): one packed open per personality;
  the availability mask comes from the rows present; main rows
  keep v1.3 per-frame scaling, auxiliary rows scale by the
  packed walk-reference height only (no SHEET_SCALE at
  runtime). Runtime dock-height downscale and premultiply stay
  (live geometry, not art).
- Validation: a new pure test module reads every
  `gnomes/packed/gnomeN.json` and pins structure — walk row
  always present, parachute row always present, frame rects
  inside the canvas, at most 14 rows — registered in
  `tests/runTests.js`.
- Shipping: the extension reads `gnomes/packed/` only;
  `gnomes/src/` is repo-only. If a release zip step is ever
  added, exclude `gnomes/src/`.

## Cadence (livelier population)

- `FIRST_ARRIVAL_MS` 60000 → 30000; `ARRIVAL_STEP_MS` 45000 →
  20000. `MAX_CONCURRENT` stays 3 (one per personality).
- Rationale: with ~15-30s visits, a 20s spacing means an idle
  stretch typically holds 2-3 gnomes concurrently after a
  minute — enough company for fights and group scenes, without
  backfilling the panel the instant a visit ends.
- The three director tests pinning 60s/45s update to the new
  numbers; README's "about a minute" wording updates to match.

## Non-goals

- No change to visit length, personality set, concurrency cap,
  or the brain's action logic.
- No automatic scale measurement in the tool (the measured
  table is explicit; re-delivered art is re-measured by hand).

## Anti-goals

- Any stutter or memory growth from the change: packed files
  are downscale-at-load exactly as before; fewer runtime file
  opens only make enable() cheaper.
