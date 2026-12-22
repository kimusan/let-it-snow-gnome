# Gnome pack pipeline and livelier cadence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bake uniform character scale at build time into one packed art file per gnome (removing the loader's scale table and optional-sheet logic), and make the population livelier so concurrent gnomes — and snowball fights — actually happen.

**Architecture:** A new build-time Python packer consumes the pristine delivered sheets from `gnomes/src/`, rescales auxiliary rows to walk scale, and writes `gnomes/packed/gnomeN.{png,json}` in ACTIONS row order; the GJS loader opens one packed file per personality and derives the availability mask from the rows present. The cadence change is two constants plus their pinned director tests.

**Tech Stack:** GNOME Shell 46 extension (GJS, Clutter), pure ES modules, Python/Pillow build tools, `gjs -m tests/runTests.js`.

**Spec:** `docs/superpowers/specs/2026-12-21-gnome-pack-pipeline-design.md`

## Global Constraints

- Pure modules (`gnomeBrain.js`, `snowball.js`, `weatherMap.js`) have no `gi://` imports and no `Math.random`; tests may import `gi://GLib` for file reads (the suite still runs under plain gjs).
- Suite: `gjs -m tests/runTests.js` deterministic, run 3 times per task; currently 201/201.
- Glue syntax check: `gjs -m src/creatures/gnomeLayer.js 2>&1` shows no SyntaxError (gi://Clutter ImportError is expected).
- The brain never emits an action the personality has no textures for; `walk` (action 0) is always available; a personality whose packed file is missing/corrupt is dropped entirely, as today.
- ACTIONS indices 0–13 unchanged: `['walk','shovel','umbrella','sleep','parachute','hang-on','sunglasses-walk','umbrella-walk','wind-walk','hat-sequence','kite','inside-out','snowball-throw','hit-face']`.
- Main-sheet rows keep v1.3 per-frame texture scaling; auxiliary rows scale by the packed walk-reference height only.
- Packed JSON schema (produced by the packer, consumed by the loader):
  `{"canvas": {"w", "h"}, "rows": [actionIndex, ...] (ascending), "frames": [{"x","y","w","h"}, ...]}` — exactly 4 frames per listed row, row-major in `rows` order; row 0 is the main walk row.
- No new gschema keys. Conventional commits with 2–3+ line bodies; no AI attribution lines.
- Work continues on branch `gnomes-v1.4`.

## Review Focus

- **Stale packed output:** src art re-delivered but `gnomes/packed/` not regenerated — the packer prints the exact command; the validation test pins presence of every expected row so a stale/partial pack fails the suite.
- **Corrupt/missing optional src sheet at pack time:** the packer warns and omits that sheet's rows (never fails the whole personality unless main or `-2` is unusable) — validated by the rows-present test.
- **Loader fed an unlisted action:** `rows.indexOf(a)` returns -1 → action has null textures and drops from the availability mask; the brain cannot pick it.
- **Walk-reference height drift:** `walkRefH` must come from the packed main walk row (row 0), not the tallest frame — a wrong reference resizes every auxiliary action.
- **Cadence regression to instant backfill:** arrivals still space from the last ARRIVAL (not per-present-gnome) and activity still resets the clock — the three updated director tests pin both.

---

### Task 1: Livelier cadence

**Files:**
- Modify: `src/creatures/gnomeBrain.js` (constants + comment)
- Modify: `tests/testGnomeBrain.js` (three director tests + any other pinned arrival timings)
- Modify: `README.md` (idle wording)

**Interfaces:**
- Produces: `FIRST_ARRIVAL_MS = 30000`, `ARRIVAL_STEP_MS = 20000` (unchanged names; `MAX_CONCURRENT` stays 3).

- [ ] **Step 1: Update the director tests to the new cadence (RED)**

`sends no one before X idle`: 30s idle → 0 arrivals; 90s idle with master off → 0.
`spaces arrivals 20s apart, caps at 3`: first at 30s; +10s since arrival → 0; +20s since → 1; third with population 2; population 3 → 0.
`departures free concurrency`: arrivals at 30s and 50s; both gone at 55s; 60s idle (10s since last arrival) → 0; 71s idle (21s since) → 1.
`activity resets the arrival clock`: rebase to the 30s first-arrival threshold.

- [ ] **Step 2: Run the suite — expect exactly the cadence tests FAIL**

Run: `gjs -m tests/runTests.js 2>&1 | grep -E "FAIL|PASS [0-9]"`

- [ ] **Step 3: Change the two constants and the cadence comment in `gnomeBrain.js`**

- [ ] **Step 4: Suite ×3 PASS (201/201); README "about a minute" → "about half a minute"**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(gnomes): livelier population cadence for real encounters

First arrival waits 30s idle instead of a minute, and further
arrivals space 20s apart instead of 45s. Visits run ~15-30s, so
the old spacing almost never put two gnomes on screen together
and the v1.4 group behaviors - snowball fights above all - had
no stage. The director still spaces from the last arrival (no
instant backfill) and user activity still resets the clock."
```

### Task 2: Move pristine sheets to gnomes/src/

**Files:**
- Move: `gnomes/*.png`, `gnomes/*.json` (30 pairs) → `gnomes/src/`
- Modify: `tools/slice-gnome-sheets.py` (paths)

**Interfaces:**
- Produces: `gnomes/src/gnomeN[-k].{png,json}` — the packer's only input; `gnomes/profiles/` untouched.

- [ ] **Step 1: `git mv` the 30 PNG+JSON pairs into `gnomes/src/`; update the slicer's output path**

- [ ] **Step 2: Re-run the slicer; verify byte-identical JSONs (bounds unchanged)**

Run: `python3 tools/slice-gnome-sheets.py && git status --short gnomes/src/` → empty.

- [ ] **Step 3: Suite PASS (loader still reads the old paths this task — none moved at runtime yet)**

Wait: the loader reads `gnomes/` at runtime — this task must also be sequenced with Task 4's loader switch. Resolution: this task only moves files and updates the slicer; the loader's runtime break is accepted for exactly the tasks 2→4 window on this branch, and Task 4 lands before any live round. Note it in the commit message.

- [ ] **Step 4: Commit**

```bash
git commit -m "chore(gnomes): pristine delivered sheets move to gnomes/src/

The packed runtime art will live in gnomes/packed/ (next tasks);
the originals the packer consumes get their own directory so
re-delivered art has one drop location. The slicer writes its
JSONs there now. The loader switches to packed/ in the next
tasks - no live round in between."
```

### Task 3: The packer

**Files:**
- Create: `tools/pack-gnome-sheets.py`

**Interfaces:**
- Consumes: `gnomes/src/gnomeN[-k].{png,json}`; the measured scale factors from `docs/superpowers/notes/art-pipeline-v1.4.md` (moved here as `SHEET_SCALE`: `-2` all 1.0; `-3` [1, 2, 1, 2, 2, 1.8]; `-4` all 1.2; `-5` [2.3, 2.1, 2.0, 2.3, 2.1, 2.2] — index = personality 0..5).
- Produces: `gnomes/packed/gnomeN.png` + `gnomeN.json` per personality, schema per Global Constraints. Row order = ACTIONS: main rows 0–3 from `gnomeN` rows 0–3; row 4 `parachute` and row 5 `hang-on` from `gnomeN-2` rows 0–1; rows 6–7 `sunglasses-walk`/`umbrella-walk` from `gnomeN-4` rows 0–1; rows 8–11 `wind-walk`/`hat-sequence`/`kite`/`inside-out` from `gnomeN-3` row 0 (the personality's one row serves all four — as `SHEET_ROWS` does today); row 12 `snowball-throw` from `gnomeN-4` row 2; row 13 `hit-face` from `gnomeN-5` row 0.

- [ ] **Step 1: Write the packer**

Per personality: require main + `-2` (missing/corrupt → skip personality with a warning); optional `-3/-4/-5` warn-and-omit. For each present action row: crop its 4 frames from the src sheet, rescale auxiliary (non-main) frames by `1 / SHEET_SCALE[suffix][p]` (LANCZOS), lay out row-major (4 columns, rows stacked, row height = tallest frame in the row), paste onto the packed canvas, record frame rects + the `rows` list. Self-validate before writing (schema invariants, frames inside canvas); print a per-personality summary.

- [ ] **Step 2: Run it; verify six packed pairs + summaries show every expected row**

Run: `python3 tools/pack-gnome-sheets.py && ls gnomes/packed/`
Expected: 12 files; all personalities list rows 0–13 (the delivered art is complete).

- [ ] **Step 3: Commit (art output + tool together)**

```bash
git commit -m "build(gnomes): per-gnome packer bakes uniform scale at build time

tools/pack-gnome-sheets.py consumes the pristine src sheets and
writes one packed PNG+JSON per gnome in ACTIONS row order,
rescaling the auxiliary rows to the main walk row's character
scale (the measured per-sheet factors move here from the loader).
Optional sheets warn-and-omit per row; main and -2 stay mandatory.
Re-delivered art is re-packed by rerunning the tool."
```

### Task 4: Loader reads packed art; structural validation test

**Files:**
- Modify: `src/creatures/gnomeLayer.js`
- Create: `tests/testGnomePacks.js` (registered in `tests/runTests.js`)

**Interfaces:**
- Consumes: packed JSON schema (Global Constraints); `ACTIONS` order.
- Produces: `_loadPersonality(dir, p)` unchanged signature/return (`[action][frame] -> {image,w,h}` + `this._avail[p]`).

- [ ] **Step 1: Write the failing validation test (RED)**

`tests/testGnomePacks.js`, pure, `gi://GLib` file reads of `gnomes/packed/gnomeN.json` for N=1..6. Assertions per personality: JSON parses; `rows` ascending, ≤14, contains 0 (walk), 4 (parachute), 5 (hang-on), and — complete art — all of 6..13; `frames.length === 4 * rows.length`; every frame `w>0, h>0, x+w <= canvas.w, y+h <= canvas.h`. Register in `runTests.js`.

- [ ] **Step 2: Run the suite — the new test passes against Task 3's output (it validates the pack, not the loader); then rewrite the loader and keep it green**

Loader: `_openPacked(dir, p)` reads `gnomes/packed/gnomeN.{png,json}` (try/catch → personality dropped with a warn). `walkRefH` = mean height of row 0's frames. Per action a: `i = cfg.rows.indexOf(a)`; missing → null slot; present → 4 frames, downscale `min(1, feetH / (a <= 3 ? fr.h : walkRefH))` — main-sheet rows 0-3 keep per-frame scaling (the actual v1.3 look); everything from the -2/-3/-4/-5 sheets (parachute and hang-on included) scales by the walk reference only — per-frame scaling there reintroduces the shrunken-canopy bug (review C1 corrected this plan's earlier `a <= 5`, which faithfully shipped the regression). Delete `SHEET_ROWS`, `SHEET_SCALE`, the five-file open logic, and `_tryOpenSheet`. `_spawnArrival` and the ball wiring read the same texture table — no other call sites change.

- [ ] **Step 3: Suite ×3 PASS; glue syntax check clean**

Run: `gjs -m tests/runTests.js` ×3 (expect 201 + new assertions); `gjs -m src/creatures/gnomeLayer.js 2>&1 | grep -c SyntaxError` → 0.

- [ ] **Step 4: Commit**

```bash
git commit -m "refactor(gnomes): loader reads one packed art file per gnome

The personality loader opens a single packed PNG+JSON instead of
five sheet files, derives the availability mask from the rows the
packer emitted, and scales main rows per frame (the v1.3 look)
and auxiliary rows by the packed walk reference. SHEET_ROWS,
SHEET_SCALE and the optional-sheet open/warn logic leave the
runtime entirely - uniform scale is baked at build time. A new
pure test module pins every packed JSON's structure: walk and
parachute rows always present, all four frames per row inside
the canvas."
```

### Task 5: Docs and final gate

**Files:**
- Modify: `docs/superpowers/notes/art-pipeline-v1.4.md` (pipeline section: src → pack → packed, re-measure note now points at the packer's table)
- Modify: `README.md` (nothing expected beyond Task 1's cadence wording — re-check)

- [ ] **Step 1: Update the art-pipeline note; ledger the stage in the SDD progress file**

- [ ] **Step 2: Full gate: suite ×3, both glue syntax checks**

- [ ] **Step 3: Commit**

```bash
git commit -m "docs: packed art pipeline replaces runtime sheet scaling"
```
