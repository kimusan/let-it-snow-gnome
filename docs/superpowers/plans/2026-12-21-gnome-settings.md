# Gnome settings and hidpi sizing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five user-facing gnome settings (idle delay, arrival spacing, max concurrent, size percent, show mode incl. "always"), with hidpi-crisp texture loading, all defaulting to today's behavior.

**Architecture:** The pure brain gains constructor options on `GnomeDirector` (defaults = current constants); the glue maps GSettings to those options live and computes `world.active` (forced false in "always" mode); texture loading multiplies resolution by the monitors' max scale factor while all geometry stays logical.

**Tech Stack:** GNOME Shell 46 extension (GJS, Clutter, Adwaita prefs), pure ES modules, `gjs -m tests/runTests.js`.

**Spec:** `docs/superpowers/specs/2026-12-21-gnome-settings-design.md`

## Global Constraints

- Pure modules (`gnomeBrain.js`) have no `gi://` imports, no GSettings access, no `Math.random`; every knob reaches the brain as a number.
- Suite: `gjs -m tests/runTests.js`, deterministic, ×3 per task; currently 202/202.
- Glue syntax checks: `gjs -m src/creatures/gnomeLayer.js`, `gjs -m extension.js`, `gjs -m prefs.js` — no SyntaxError (gi ImportErrors expected).
- All logical geometry unchanged: actor sizes, translations, ball head-aim/hit geometry (`g.actorH`), and `BALL_HEAD_H` semantics stay logical px. Only texture pixel data becomes hi-res.
- Defaults everywhere reproduce shipped behavior: 30s / 20s / 3 / 100% / `idle-only`.
- No per-tick allocation on step paths; settings are read via providers the glue already calls.
- `glib-compile-schemas schemas/` after every schema edit; the compiled file is committed (the repo root is the live extension dir).
- Conventional commits with 2–3+ line bodies; no AI attribution lines. Branch `gnomes-v1.4`.

## Review Focus

- **Director fields vs constants:** `update()` must read the instance fields, not the module constants — the old tests pass either way (defaults equal constants), so the override tests are the only guard.
- **Live settings refresh:** spacing/cap/idle-delay changes apply without re-login (glue refreshes director fields each tick from the provider); `gnome-size` rebuilds textures in place (`reloadArt()`) without killing present gnomes.
- **Logical vs pixel dims:** a texture entry's `w`/`h` must be LOGICAL after the hidpi change; `_syncActor`, `_spawnArrival` sizing, and `_targetsFor`/`_ballHitVictim` head geometry must read the same values as before at scale 1 (byte-for-byte same behavior).
- **"Always" mode purity:** `world.active` forced false only in the worldProvider; master/creatures toggles still remove everyone; the brain file is untouched by mode logic.
- **Scale fallback:** monitors without `get_scale_factor` or an empty monitor list must fall back to 1, never throw at enable.

---

### Task 1: Director options in the pure brain

**Files:**
- Modify: `src/creatures/gnomeBrain.js` (GnomeDirector constructor + update)
- Modify: `tests/testGnomeBrain.js` (new tests)

**Interfaces:**
- `new GnomeDirector({ random, firstArrivalMs?, arrivalStepMs?, maxConcurrent? })` — all optional; defaults `FIRST_ARRIVAL_MS` (30000), `ARRIVAL_STEP_MS` (20000), `MAX_CONCURRENT` (3). Stored as public instance fields `firstArrivalMs`, `arrivalStepMs`, `maxConcurrent` (the glue refreshes them live).

- [ ] **Step 1: RED — override tests**

In `testGnomeBrain.js`, alongside the existing cadence tests:
- `custom cadence options are honored`: `new GnomeDirector({ random: seqRandom(0,1), firstArrivalMs: 5000, arrivalStepMs: 10000 })` — arrival at 5s idle; none 5s after the last arrival; one at 10s after.
- `max-concurrent 1 means no company`: population 1 → 0 arrivals even 30s past the last one.
- `max-concurrent 5 allows a crowd`: five spaced arrivals with growing population; the sixth blocked at population 5.

- [ ] **Step 2: Run — expect exactly the three new tests FAIL**

- [ ] **Step 3: Implement** — constructor destructures with defaults, stores the three fields; `update()` reads `this.firstArrivalMs` / `this.arrivalStepMs` / `this.maxConcurrent` wherever it used the constants. The constants stay (they are the defaults).

- [ ] **Step 4: Suite ×3 PASS (205/205)**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(gnomes): director cadence and cap become options

First-arrival delay, arrival spacing, and the concurrency cap move
from module constants to GnomeDirector constructor options, the
constants becoming their defaults. The fields are public so the
glue can refresh them live from settings without rebuilding the
director; the pure module still knows nothing about GSettings.
Pinned by three new tests: custom cadence honored, cap 1 means no
company, cap 5 allows a crowd."
```

### Task 2: Schema keys and glue wiring

**Files:**
- Modify: `schemas/org.gnome.shell.extensions.let-it-snow.gschema.xml`
- Modify: `extension.js` (constructor args, worldProvider, settings router)
- Modify: `src/creatures/gnomeLayer.js` (params provider, size multiplier, hidpi textures, reloadArt)
- Run: `glib-compile-schemas schemas/`

**Interfaces:**
- New keys: `gnome-idle-delay` (i, 5–600, default 30, seconds), `gnome-arrival-spacing` (i, 5–300, default 20, seconds), `gnome-max-concurrent` (i, 1–5, default 3), `gnome-size` (i, 50–200, default 100, percent), `gnome-show-mode` (new enum `gnome-show-mode`: `'idle-only'` 0 / `'always'` 1, default `'idle-only'`).
- `GnomeLayer` constructor gains optional `gnomeParams`: `() => ({ firstArrivalMs, arrivalStepMs, maxConcurrent, sizePercent })`; absent → shipped defaults (brain defaults + 100%).
- New `GnomeLayer.reloadArt()`: rebuilds textures, ball texture, texScale, and texOk in place; present gnomes resize on their next frame.

- [ ] **Step 1: Schema + compile** — add the enum and five keys with summaries/descriptions matching the existing style; run `glib-compile-schemas schemas/`; verify with `gsettings get` on the local path if available, else trust the compiler.

- [ ] **Step 2: extension.js wiring**
  - Constructor: pass `gnomeParams: () => ({ firstArrivalMs: this._settings.get_int('gnome-idle-delay') * 1000, arrivalStepMs: this._settings.get_int('gnome-arrival-spacing') * 1000, maxConcurrent: this._settings.get_int('gnome-max-concurrent'), sizePercent: this._settings.get_int('gnome-size') })`.
  - `worldProvider`: `active: this._settings.get_string('gnome-show-mode') === 'always' ? false : this._idleMonitor.get_idletime() < 10000`.
  - Settings router (before the re-apply fall-through): `if (key === 'gnome-size') { this._gnomeLayer?.reloadArt(); return; } if (key.startsWith('gnome-')) return;` — the rest are read on the next tick by the providers.

- [ ] **Step 3: gnomeLayer wiring**
  - Store the provider; in `_tick`, before `director.update`, if present: assign the three cadence fields onto `this._director` (no allocation — plain field writes).
  - `_feetHeight()`: after the existing dock clamp, multiply by `sizePercent/100` and clamp to [24, 140] logical px (size knob extreme × tallest dock stays sane).
  - Hidpi: at texture load time compute `texScale = max monitor scale factor` via `this._shell.layoutManager.monitors` (`get_scale_factor()` per monitor, try/catch → 1; empty list → 1). Pass `scale * texScale` to `premultiplyCopy` and store LOGICAL dims on each texture entry: `{ image, w: Math.max(1, Math.round(pixelW / texScale)), h: ... }` — everything downstream (actor sizing, `actorH`, translations) is untouched and stays logical.
  - Ball texture: build at `BALL_R * 2 * texScale` pixels, actor stays `BALL_R * 2` logical.
  - `reloadArt()`: recompute texScale, rebuild `_ballTex` and `_textures` (existing `_loadTextures()`), refresh `_texOk`; guard with the same try/catch pattern as enable; present gnomes pick up new textures on their next `_syncActor`.

- [ ] **Step 4: Gates** — suite ×3 (205/205), all three syntax checks clean; `gsettings describe org.gnome.shell.extensions.let-it-snow gnome-show-mode` (with the local schemas path via `GSETTINGS_SCHEMA_DIR`) shows the key.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(gnomes): settings for cadence, company, size, and always-on

Five new keys wire the director's new options to preferences:
idle delay before the first arrival (default 30s), arrival spacing
(20s), max concurrent gnomes (3, range 1-5), gnome size (100%,
50-200), and a show mode that can drop the idle gate entirely -
in always mode gnomes visit, stroll, and fight while you work,
since world.active is forced false only there. Size multiplies
the derived dock height, clamped to 24-140 logical px.

Textures now load at logical height times the monitors' max scale
factor while actors and all hit/aim geometry stay logical, so a
hidpi screen gets a load-time downscale instead of the
compositor's blurry upscale; the ball texture follows. Size
changes rebuild the art in place via reloadArt() - present gnomes
resize on their next frame instead of being destroyed. The other
knobs are read through providers each tick and apply without a
re-login."
```

### Task 3: Preferences UI

**Files:**
- Modify: `prefs.js`

**Interfaces:**
- Creatures group: existing Gnomes switch, then four `Adw.SpinRow`s (Idle delay seconds 5–600 step 5; Arrival spacing seconds 5–300 step 5; Max concurrent 1–5 step 1; Gnome size % 50–200 step 5) and one `Adw.ComboRow` (Show gnomes: "Only while idle" / "Always").

- [ ] **Step 1: Implement** — a `_spinRow(settings, key, title, subtitle, min, max, step, digits)` helper binding the row's `value` to the int key (`settings.bind(key, row, 'value', ...)`); a `_comboRow` building a `Gtk.StringList` of the two labels and mapping index ↔ enum string manually on both directions (bind `notify::active` → set string; a settings watch → set index). Subtitles in the existing one-line style.

- [ ] **Step 2: Gate** — `gjs -m prefs.js` no SyntaxError; suite ×3 still 205/205.

- [ ] **Step 3: Commit**

```bash
git commit -m "feat(prefs): gnome behavior settings in the Creatures group

Four spin rows (idle delay, arrival spacing, max concurrent,
gnome size) and a show-mode combo (only while idle / always)
under the existing Gnomes toggle. Spin rows bind their adjustment
straight to the int keys; the combo maps its index to the enum
string in both directions so external changes (gsettings, dconf)
reflect immediately."
```

### Task 4: Docs and final gate

**Files:**
- Modify: `README.md` (Gnomes section: the knobs, one short paragraph)
- Ledger: `.superpowers/sdd/2026-12-21-gnome-settings/progress.md`

- [ ] **Step 1: README** — extend the Gnomes paragraph: settings for when they appear, how many, how big; always-mode caveat that they will happily fight while you work.

- [ ] **Step 2: Full gate** — suite ×3, all three syntax checks, packer byte-identical (`python3 tools/pack-gnome-sheets.py && git diff --exit-code gnomes/packed/`).

- [ ] **Step 3: Commit + ledger**

```bash
git commit -m "docs: describe the gnome behavior settings"
```
