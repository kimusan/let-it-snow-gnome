# Snow density knob and release packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user-ownable particle budget (auto-performance toggle + widened budget key), a small heavy-rate raise, and a tag-push workflow that tests, packages, releases, and uploads the extension.

**Architecture:** One boolean decides who owns the budget: the BudgetController (auto, today's shrink/recover) or the user (manual: the key is literal). Packaging is a workflow with an explicit exclude-list copy, then murar8/gnome-extensions-action.

**Tech Stack:** GNOME Shell 46 extension (GJS), gschema, Adwaita prefs, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-21-density-and-release-design.md`

## Global Constraints

- Suite `gjs -m tests/runTests.js` deterministic ×3; currently 205/205.
- No per-tick allocation on step paths; watchdog math unchanged while auto is on.
- Schema defaults reproduce shipped behavior (auto on, budget 400).
- The zip ships ONLY runtime files: extension.js, prefs.js, metadata.json, README.md, src/, schemas/ (XML + compiled), gnomes/packed/, gnomes/profiles/, gnomes/Gnomes.zip if referenced at runtime. Never docs/, tests/, tools/, gnomes/src/, .superpowers/, .git.
- Conventional commits, no AI attribution lines. Branch `gnomes-v1.4`.

## Review Focus

- **Auto-mode purity:** with auto on, reportCost/shrink/recover/set_int behavior must be byte-identical to today (existing watchdog tests are the guard).
- **Manual-mode write-back:** with auto off, the extension must NEVER write `watchdog-budget` (otherwise the manual value gets silently rewritten by the tick).
- **Mode flip hygiene:** toggling auto off→on must re-anchor the controller at the schema default, not at the stale manual value.
- **Zip content:** the exclude-list copy must produce a working extension (schemas compiled inside dist; no missing runtime files — check gnomes/profiles usage).
- **Secrets:** workflow reads only GNOME_USERNAME/GNOME_PASSWORD; no secrets echoed.

---

### Task 1: Heavy rate raise (the small, test-pinned bit)

**Files:** `src/weather/controller.js`, `tests/testController.js` (if a test pins 120)

- [ ] Check for a pinned 120/s: `grep -rn "120" tests/testController.js`. Update the pin to 150 first (RED), then change `INTENSITY_SPAWNS_PER_SEC.heavy` 120 → 150. Suite ×3. Commit: `feat(weather): raise heavy snow's spawn rate to 150 per second` with a 2–3 line body (the budget knob carries most of the density; this is the user-asked small raise so heavy stops starving at high budgets).

### Task 2: The budget knob (schema, watchdog, glue, prefs)

**Files:** `schemas/...gschema.xml`, `src/watchdog.js`, `extension.js`, `prefs.js`, `tests/testWatchdog.js`

**Interfaces:**
- `BudgetController` gains `setAuto(auto)` (default true) — when false, `reportCost` returns the current budget unchanged (no shrink, no grow, no breach counting).
- Schema: `auto-performance` (b, default true); `watchdog-budget` range max 2000 → 8000.
- extension.js: router handles `auto-performance` (re-anchors controller: reconstruct at schema default when turning on; applies user budget when off) and `watchdog-budget` when auto is off (apply immediately, never write back); tick writes `watchdog-budget` ONLY when auto is on.
- prefs.js: Performance group — `auto-performance` switch row; budget becomes a `_spinRow` (50–8000, step 50, unit "flakes"), subtitle noting it applies only when automatic performance is off.

- [ ] RED: watchdog tests — `manual mode freezes the budget` (setAuto(false); five expensive reports leave budget unchanged), `auto mode still shrinks and recovers` (existing tests must keep passing unchanged).
- [ ] Implement watchdog `setAuto`; suite green.
- [ ] Schema + compile + extension router + prefs spin row; gates (suite ×3, three syntax checks, gsettings range check shows 8000).
- [ ] Commit: `feat(perf): a user-ownable particle budget` — body covering the two-owner design, the widened range, the no-write-back rule in manual mode, and the freeze semantics.

### Task 3: Release workflow

**Files:** `.github/workflows/release.yml`, `docs/superpowers/notes/release.md` (process note)

- [ ] Workflow on `push: tags: ['v*']`:
  1. Checkout; `sudo apt-get install -y gjs`; run the suite (hard gate).
  2. Stage `dist/` via rsync-style copy with explicit excludes (`.git`, `.github`, `.superpowers`, `docs`, `tests`, `tools`, `gnomes/src`); verify `dist/gnomes/packed/gnome1.json` exists.
  3. `glib-compile-schemas dist/schemas`.
  4. `murar8/gnome-extensions-action@0.1.1` with `source-dir: ./dist`, `output-dir: ./package`, `username: ${{ secrets.GNOME_USERNAME }}`, `password: ${{ secrets.GNOME_PASSWORD }}`, `accept-tos: true`.
  5. `gh release create "$GITHUB_REF_NAME" ./package/*.zip --generate-notes` (needs `permissions: contents: write`).
- [ ] Process note: bump `metadata.json` `version` in the release commit (EGO rejects repeats), then tag `vX.Y`.
- [ ] Commit: `build(ci): tag-push workflow packages and releases the extension`.

### Task 4: Docs and final gate

- [ ] README: Performance section sentence for the two modes (one short paragraph, no new section).
- [ ] Full gate: suite ×3, all syntax checks, packer byte-identical, `glib-compile-schemas schemas/` no diff.
- [ ] Commit + ledger.
