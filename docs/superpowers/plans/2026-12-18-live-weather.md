# Live Weather (v1.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real weather conditions from Open-Meteo drive the desktop simulation (opt-in live mode), with optional GeoClue geolocation and a manual city-search fallback.

**Architecture:** A fetch-and-map layer onto the existing snapshot. A pure `weatherMap.js` module turns API reports into simulation settings; glue (`src/liveWeather.js`, `extension.js`, `prefs.js`) fetches, locates, polls, and applies through the same `applySettings` path manual changes use. No simulation changes.

**Tech Stack:** GJS in gnome-shell (GNOME 46, Ubuntu 24.04, Wayland); libsoup 3 for HTTP; GeoClue2 over D-Bus; GSettings for status transport to the prefs process.

**Spec:** docs/superpowers/specs/2026-12-18-live-weather-design.md (binding; read it first). Parent spec: docs/superpowers/specs/2026-12-16-weather-desktop-design.md.

## Global Constraints

- Pure modules (`src/weather/weatherMap.js`) have **zero `gi://` imports** and run under plain `gjs -m tests/runTests.js`; all network/D-Bus/settings glue confined to `src/liveWeather.js`, `extension.js`, `prefs.js`, `src/settings.js`.
- Test suite deterministic and offline: no network calls in `gjs -m tests/runTests.js`. HTTP is smoke-tested by one-off scripts only.
- **No synchronous IO in the shell process** (anti-goal: any stutter/hang). Every fetch/D-Bus call async with a `Gio.Cancellable`.
- Settings apply live without re-login (v1 behavior preserved).
- Watchdog/budget machinery untouched; live snapshots merge `this._appliedBudget` exactly like the watchdog path (extension.js:120).
- Conventional commits, 2–3+ line bodies, **no AI attribution lines ever**, no emojis in README, never commit `.superpowers/` or tool files.
- Journal diagnostics use the `[let-it-snow]` prefix (the established debuggability instrument).

## Review Focus

Five failure modes the spec implies but no suite test exercises automatically — each pinned where possible, manually verified otherwise:

1. **Poll-to-poll noise rebuilds the wind model** (resets gust envelope visibly). Pinned: Task 1 quantization test.
2. **Master switch off in live mode gets re-enabled by the next poll.** Pinned: Task 2 gating test.
3. **Malformed/missing API fields produce NaN settings.** Pinned: Task 1 malformed-report test.
4. **In-flight fetch or GeoClue callback completing after `disable()` hits torn-down state.** Code: cancellable + null-guards, Task 6; manual: Task 8 (toggle extension off mid-fetch).
5. **GeoClue hangs silently** (no app ID whitelisted → Start() never returns a location, no error). Code: timeout in Task 5; manual: Task 8 (watch status line fall back to city search).

---

### Task 1: `mapReport` — pure report-to-settings mapping

**Files:**
- Create: `src/weather/weatherMap.js`
- Create: `tests/testWeatherMap.js`
- Modify: `tests/runTests.js` (add `import './testWeatherMap.js';`)

**Interfaces:**
- Produces: `mapReport(report)` → `{ precipitating: bool, type: 'snow'|'rain', intensity: 'light'|'medium'|'heavy', windStrength: 0..1 in 0.05 steps, windDirection: 0..359 in 5° steps, gusts: bool }`.
- `report` uses normalized Open-Meteo current-block names: `{ weathercode?, precipitation?, snowfall?, windspeed?, winddirection?, windgusts? }` — units: precipitation mm/h, snowfall cm/h, windspeed/windgusts km/h, winddirection degrees. Any field may be missing, null, or NaN.
- Constants (exported for tests): rain bands 2.5/7.5 mm/h, snow bands 0.5/2.0 cm/h, `LIVE_WIND_MAX_KMH = 60`, gust delta 10 km/h.

- [ ] **Step 1: Write the failing tests**

```js
import { test, equal, ok } from './harness.js';
import { mapReport } from '../src/weather/weatherMap.js';

test('snow by snowfall rate picks type and intensity', () => {
    const r = mapReport({ weathercode: 73, snowfall: 3.0, precipitation: 3.0,
        windspeed: 12, winddirection: 315, windgusts: 20 });
    equal(r.precipitating, true);
    equal(r.type, 'snow');
    equal(r.intensity, 'heavy');
});

test('rain by precipitation rate', () => {
    const r = mapReport({ weathercode: 63, precipitation: 4.0, snowfall: 0,
        windspeed: 6, winddirection: 90, windgusts: 7 });
    equal(r.type, 'rain');
    equal(r.intensity, 'medium');
});

test('clear report is dry', () => {
    const r = mapReport({ weathercode: 0, precipitation: 0, snowfall: 0,
        windspeed: 5, winddirection: 0, windgusts: 6 });
    equal(r.precipitating, false);
});

test('WMO code breaks near-zero-rate ties', () => {
    // Code 71 (snow) with negligible snowfall rate still snows lightly.
    const r = mapReport({ weathercode: 71, precipitation: 0.02, snowfall: 0.01,
        windspeed: 3, winddirection: 0, windgusts: 4 });
    equal(r.type, 'snow');
    equal(r.intensity, 'light');
    // Code 0 with a stray 0.05 mm/h reading stays dry.
    equal(mapReport({ weathercode: 0, precipitation: 0.05, snowfall: 0,
        windspeed: 1, winddirection: 0, windgusts: 1 }).precipitating, false);
});

test('wind is quantized so poll noise never rebuilds the model', () => {
    const a = mapReport({ weathercode: 71, snowfall: 1, precipitation: 1,
        windspeed: 12.3, winddirection: 187.4, windgusts: 25 });
    const b = mapReport({ weathercode: 71, snowfall: 1, precipitation: 1,
        windspeed: 12.6, winddirection: 189.1, windgusts: 25 });
    equal(a.windStrength, b.windStrength);
    equal(a.windDirection, b.windDirection);
    equal(a.windStrength % 0.05 < 1e-9, true);
    equal(a.windDirection % 5, 0);
});

test('gusts on only when gust meaningfully exceeds mean', () => {
    const calm = mapReport({ weathercode: 63, precipitation: 2, snowfall: 0,
        windspeed: 10, winddirection: 0, windgusts: 15 });
    const gusty = mapReport({ weathercode: 63, precipitation: 2, snowfall: 0,
        windspeed: 10, winddirection: 0, windgusts: 22 });
    equal(calm.gusts, false);
    equal(gusty.gusts, true);
});

test('malformed report degrades to dry with finite output', () => {
    const r = mapReport({});
    equal(r.precipitating, false);
    const r2 = mapReport({ weathercode: null, precipitation: 'x',
        snowfall: NaN, windspeed: undefined, winddirection: Infinity,
        windgusts: -1 });
    equal(r2.precipitating, false);
    ok(Number.isFinite(r2.windStrength) && Number.isFinite(r2.windDirection));
});
```

- [ ] **Step 2: Run the suite to verify it fails**

Run: `gjs -m tests/runTests.js`
Expected: FAIL — `mapReport` not exported (module-load SyntaxError counts as the right failure).

- [ ] **Step 3: Implement `mapReport` in `src/weather/weatherMap.js`**

Rules: snowfall > 0.05 or snow WMO code (71–77, 85, 86) → snow; else precipitation > 0.1 or rain WMO code (51–67, 80–82, 95–99) → rain; else dry. Intensity: rain <2.5 light, <7.5 medium, else heavy; snow <0.5 light, <2.0 medium, else heavy. `windStrength = clamp(round((windspeed/60)/0.05)*0.05, 0, 1)`; `windDirection = round(winddirection/5)*5 mod 360`; `gusts = windgusts - windspeed >= 10`. Every field read through a finite-number guard (non-finite → 0; weathercode → 0).

- [ ] **Step 4: Run the suite to verify it passes**

Run: `gjs -m tests/runTests.js` (three consecutive runs)
Expected: PASS all, stable.

- [ ] **Step 5: Commit**

```bash
git add src/weather/weatherMap.js tests/testWeatherMap.js tests/runTests.js
git commit -m "feat: map Open-Meteo reports to simulation settings"
```

---

### Task 2: `mergeLiveSnapshot` — master-switch-gated merge

**Files:**
- Modify: `src/weather/weatherMap.js`
- Modify: `tests/testWeatherMap.js`

**Interfaces:**
- Consumes: `mapReport` output shape (Task 1).
- Produces: `mergeLiveSnapshot({ manual, live, masterEnabled, budget })` → a full 12-field controller snapshot (the shape `src/settings.js` `snapshot()` returns). `manual` is that snapshot shape from manual settings; `live` is a `mapReport` result; `budget` is the watchdog-applied value.

- [ ] **Step 1: Write the failing tests**

```js
test('master switch off stays off regardless of the report', () => {
    const s = mergeLiveSnapshot({ manual: MANUAL, live: LIVE_SNOW,
        masterEnabled: false, budget: 120 });
    equal(s.enabled, false);
});

test('live weather drives the weather-defining fields', () => {
    const s = mergeLiveSnapshot({ manual: MANUAL, live: LIVE_SNOW,
        masterEnabled: true, budget: 120 });
    equal(s.enabled, true);
    equal(s.type, 'snow');
    equal(s.intensity, 'heavy');
    equal(s.windDirectionMode, 'fixed');
    equal(s.windStrength, LIVE_SNOW.windStrength);
    equal(s.gusts, LIVE_SNOW.gusts);
});

test('dry report disables weather but keeps user fields', () => {
    const s = mergeLiveSnapshot({ manual: MANUAL, live: LIVE_DRY,
        masterEnabled: true, budget: 120 });
    equal(s.enabled, false);
    equal(s.collectOnWindows, MANUAL.collectOnWindows);
    equal(s.cornerDrape, MANUAL.cornerDrape);
    equal(s.shakeoff, MANUAL.shakeoff);
    equal(s.fullscreenPause, MANUAL.fullscreenPause);
    equal(s.budget, 120);
});
```

(`MANUAL` is a fixture snapshot copied from `src/settings.js` field names; `LIVE_SNOW`/`LIVE_DRY` are `mapReport` outputs.)

- [ ] **Step 2: Run the suite to verify it fails**

Run: `gjs -m tests/runTests.js` — Expected: FAIL, `mergeLiveSnapshot` not exported.

- [ ] **Step 3: Implement**

`enabled = masterEnabled && live.precipitating`; type/intensity/wind fields from `live` (dry reports may keep arbitrary safe values — they are unused when disabled); `windDirectionMode: 'fixed'`; `collectOnWindows`, `cornerDrape`, `shakeoff`, `fullscreenPause` copied from `manual`; `budget` passed through.

- [ ] **Step 4: Run the suite (×3)** — Expected: PASS all.

- [ ] **Step 5: Commit**

```bash
git add src/weather/weatherMap.js tests/testWeatherMap.js
git commit -m "feat: merge live reports with manual settings under the master switch"
```

---

### Task 3: Schema keys and settings plumbing

**Files:**
- Modify: `schemas/org.gnome.shell.extensions.let-it-snow.gschema.xml`
- Modify: `src/settings.js`

**Interfaces:**
- Produces keys: `weather-source` (enum 'manual'|'live', default 'manual'), `location-mode` (enum 'auto'|'manual', default 'auto'), `location-query` (s, default ''), `location-name` (s, default ''), `location-lat` (d, default 0), `location-lon` (d, default 0), `live-status` (s, default ''), `live-last-success` (x, default 0).
- Produces: `snapshot()` gains `weatherSource: settings.get_string('weather-source')` (the controller ignores unknown fields; the extension uses it).

- [ ] **Step 1: Add the keys to the schema** (two new enums: `weather-source`, `location-mode`; follow the existing enum pattern in the file).

- [ ] **Step 2: Extend `snapshot()` in `src/settings.js`** with `weatherSource`.

- [ ] **Step 3: Verify**

Run: `glib-compile-schemas schemas/ && GSETTINGS_SCHEMA_DIR=$PWD/schemas gsettings get org.gnome.shell.extensions.let-it-snow weather-source` plus one `get` for each new key.
Expected: `'manual'`, `''`, `0.0` etc. — every key readable with its default.

- [ ] **Step 4: Commit**

```bash
git add schemas/org.gnome.shell.extensions.let-it-snow.gschema.xml src/settings.js
git commit -m "feat: schema keys for live weather source, location and status"
```

---

### Task 4: Open-Meteo HTTP client and geocoding

**Files:**
- Create: `src/liveWeather.js` (glue: `gi://Soup`, `gi://Gio`, `gi://GLib` only)

**Interfaces:**
- Produces: `fetchCurrentConditions({ lat, lon, cancellable })` → `Promise<report>` where report matches Task 1's input shape exactly (glue normalizes Open-Meteo's JSON keys — `weather_code`→`weathercode`, `wind_speed_10m`→`windspeed` etc.).
- Produces: `geocodeCity(query, cancellable)` → `Promise<Array<{name, lat, lon}>>` (top Open-Meteo geocoding results; `name` is "City, Country" formatted).
- Endpoints: `https://api.open-meteo.com/v1/forecast?latitude=..&longitude=..&current=weather_code,precipitation,snowfall,wind_speed_10m,wind_direction_10m,wind_gusts_10m`; `https://geocoding-api.open-meteo.com/v1/search?name=..&count=5`.

- [ ] **Step 1: Implement both functions** — libsoup 3 (`gi://Soup`, version 3.0) with `Gio._promisify(Soup.Session.prototype, 'send_and_read_async')`, the pattern GNOME 45+ extensions use; every call takes the `Gio.Cancellable`; JSON errors, non-200 status, and empty geocode results reject the promise with a descriptive message (the journal line will carry it).

- [ ] **Step 2: Syntax-check the glue**

Run: `gjs -m src/liveWeather.js 2>&1 | grep -icE "error" || true`
Expected: 0.

- [ ] **Step 3: Smoke-test against the real API (network, one-off, not in the suite)**

Write a throwaway `/tmp/opencode/smoke-live.js` that imports `src/liveWeather.js`, fetches a known city (e.g. Aarhus: 56.16, 10.20), geocodes "Aarhus", and prints both results. Run: `gjs -m /tmp/opencode/smoke-live.js`.
Expected: a report object with plausible values, and a geocode array containing Aarhus. Record the actual observed values (they seed Task 8's thresholds note).

- [ ] **Step 4: Commit**

```bash
git add src/liveWeather.js
git commit -m "feat: async Open-Meteo client with city geocoding"
```

---

### Task 5: GeoClue one-shot locator with silent-hang timeout

**Files:**
- Modify: `src/liveWeather.js`

**Interfaces:**
- Produces: `locateOnce({ timeoutMs = 15000, cancellable })` → `Promise<{lat, lon} | null>` — null on every failure mode: GeoClue absent, D-Bus error, permission refusal, and the silent hang (timeout wins over a location arriving later).

- [ ] **Step 1: Implement** — Gio.DBus proxy to `org.freedesktop.GeoClue2` Manager (`GetClient()`), Client interface `Start()`, listen for the first `LocationUpdated` signal, read latitude/longitude from the location proxy; a GLib timeout source resolves null first if nothing arrives. The client is stopped/invalidated in every exit path.

- [ ] **Step 2: Syntax-check** — Run: `gjs -m src/liveWeather.js` — Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add src/liveWeather.js
git commit -m "feat: one-shot GeoClue locator that fails safe on silent hangs"
```

---

### Task 6: LiveWeatherService poller and extension wiring

**Files:**
- Modify: `src/liveWeather.js`
- Modify: `extension.js`

**Interfaces:**
- Consumes: `mapReport` (Task 1), `fetchCurrentConditions`, `geocodeCity`, `locateOnce` (Tasks 4–5), all Task 3 keys.
- Produces: `new LiveWeatherService({ settings, onLiveReport })` with `start()` / `stop()`. `onLiveReport(liveFields | null)` fires on every successful poll with the `mapReport` result (null = never succeeded yet, or source left live mode). The **extension** owns the merge — it holds the manual snapshot, the master-switch key, and `this._appliedBudget`; its callback applies `mergeLiveSnapshot({ manual: snapshot(this._settings), live: liveFields, masterEnabled: this._settings.get_boolean('weather-enabled'), budget: this._appliedBudget })` and caches `liveFields` in `this._lastLiveFields` for the changed-handler re-apply. The service resolves location once on start (auto mode → `locateOnce`; manual mode → stored lat/lon; auto failure → fall back to stored lat/lon if present, else status "never connected"), then polls every 900 s and immediately after start.

- [ ] **Step 1: Implement the service** — state machine: locate → fetch → map → report. On success: write `live-status` ("Live: light snow, 12 km/h NW" style, or "Live: clear outside") and `live-last-success` (unix time), journal one diagnostic line with observed values and mapping result, call `onLiveReport(liveFields)`. On fetch failure: call nothing (the extension keeps its last applied state), status "fetch failed; using last known weather", journal one line. Never-succeeded: status reflects it, `onLiveReport` never fires (manual settings keep running). All async completions guarded by the cancellable (cancelled in `stop()`) plus a `this._stopped` null-check. Poll timer is a `GLib.timeout_add_seconds` source removed in `stop()`.

- [ ] **Step 2: Wire into `extension.js`** — construct and start at `enable()` when `weatherSource === 'live'`; own the service in a field; `disable()` calls `stop()` and drops it. The `onLiveReport` callback merges and applies as above. In the `changed` handler: when `weather-source` changes, start/stop the service and clear `this._lastLiveFields`; in live mode, a changed key re-applies the merged snapshot from `this._lastLiveFields` (so a user-owned edit never reverts weather to manual) — the master-switch key itself re-merges naturally through this path, which is the gating rule; in manual mode, behavior is exactly v1.

- [ ] **Step 3: Syntax-check both files** (existing pattern: `gjs -m <file>` ignoring `gi://`/`resource://` ImportErrors) — Expected: 0 errors.

- [ ] **Step 4: Run the full suite** (×3) — Expected: PASS (no pure-module changes, proves no accidental breakage).

- [ ] **Step 5: Commit**

```bash
git add src/liveWeather.js extension.js
git commit -m "feat: live weather service polling into the settings pipeline"
```

---

### Task 7: Prefs UI — Live weather group

**Files:**
- Modify: `prefs.js`

**Interfaces:**
- Consumes: all Task 3 keys; `geocodeCity` (Task 4) for search — prefs runs its own process and may import `src/liveWeather.js`.

- [ ] **Step 1: Implement the group** (follow the existing group/row patterns):
  - "Weather source" combo: Manual | Live (`weather-source`).
  - "Location" combo: Automatic | Search city (`location-mode`); when Search, an entry + results list (Gtk.SearchEntry + drop-down or a simple ListBox; on pick, store `location-name`, `location-lat`, `location-lon`, show the name).
  - Status row: renders `live-status` via `changed::live-status` and computes "updated N min ago" from `live-last-success` with a local minute timer (the watchdog-budget row is the precedent).
  - In live mode, weather-defining rows (type, intensity, wind strength, direction mode, direction, gusts) become insensitive (the `wind-direction` sensitivity pattern, extended); the master switch stays active.

- [ ] **Step 2: Syntax-check** — Run: `gjs -m prefs.js` (ignoring resource:// ImportErrors) — Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add prefs.js
git commit -m "feat: live weather group in preferences with city search"
```

---

### Task 8: End-to-end verification, tuning, and docs

**Files:**
- Modify: `README.md`
- Create: `docs/superpowers/notes/live-weather.md`

**Interfaces:** None — verification and documentation only.

- [ ] **Step 1: README** — new "Live weather" section: what live mode does, the source/location settings, the master-switch rule, the failure behavior. No emojis.

- [ ] **Step 2: Notes** — `docs/superpowers/notes/live-weather.md`: the observed real API responses from Task 4's smoke test, the chosen thresholds with reasoning, the HTTP client choice (libsoup 3 + `_promisify`) and the GeoClue behavior actually observed on this machine (did the silent hang occur?).

- [ ] **Step 3: Live verification round (user logins required)**

Verify, via journal (`journalctl -b /usr/bin/gnome-shell | grep "let-it-snow"`), prefs, and the desktop:
- Manual mode unchanged from v1 (regression pass).
- Switching to live: status goes "Locating..." → live or falls back; journal shows the poll diagnostic with observed values; the desktop matches the real weather.
- Fetch failure path: temporarily unreachable network or invalid stored location → "fetch failed; using last known weather", weather keeps running, next poll recovers.
- Master switch off in live mode stays off across a poll.
- City search from prefs stores and uses the location.
- Toggling the extension off mid-fetch (disable during "Locating...") produces no journal errors.

- [ ] **Step 4: Threshold tuning if the live round shows misbanded intensity** — adjust constants in `src/weather/weatherMap.js`, update its tests to the tuned values, note the change in the notes file.

- [ ] **Step 5: Commit and final suite run** (×3 green) —

```bash
git add README.md docs/superpowers/notes/live-weather.md src/weather/weatherMap.js tests/testWeatherMap.js
git commit -m "docs: live weather verification notes and README section"
```
