# Panel Indicator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A panel icon giving quick access to the master weather switch and preferences, showing the current weather as its icon and as a non-selectable title row in its menu.

**Architecture:** A pure display module maps conditions to icon names and title text (tested in the suite); a new glue file `src/indicator.js` owns the `PanelMenu.Button` and menu, driven by GSettings keys plus one push callback from the extension; the live service additionally persists the raw WMO code so the icon can show conditions the desktop does not simulate.

**Tech Stack:** GJS in gnome-shell (GNOME 46, Ubuntu 24.04, Wayland); `St`/`PanelMenu`/`PopupMenu` shell APIs; GSettings.

**Spec:** docs/superpowers/specs/2026-12-18-panel-indicator-design.md (binding; read it first).

## Global Constraints

- Pure module (`src/weather/display.js`) has **zero `gi://` imports** and runs under plain `gjs -m tests/runTests.js`; all panel glue confined to `src/indicator.js`, wired from `extension.js` and `prefs.js`.
- The master-switch menu item writes the existing `weather-enabled` key — no second source of truth; the kill-switch semantics from the live-weather design are unchanged.
- Same lifecycle discipline as v1: created in `enable()`, destroyed in `disable()`, null-safe everywhere.
- Conventional commits, 2–3+ line bodies, **no AI attribution lines ever**, no emojis in README.
- Journal diagnostics use the `[let-it-snow]` prefix.

## Review Focus

1. **Two toggles drift** (panel vs prefs switch disagree). Pinned: Task 3 test that the indicator's switch state follows `changed::weather-enabled` and its toggle writes that key (pure logic via a state helper; the wiring is one connect + one set_boolean).
2. **Dry-but-cloudy day shows a sun icon** (live says dry, sky is overcast). Pinned: Task 1 `iconName` test with WMO code 3 expecting `weather-overcast`-class icon while the desktop is dry.
3. **Stale WMO code after leaving live mode** (icon keeps showing yesterday's sky in manual mode). Pinned: Task 1 test that `iconName` ignores the live code when source is 'manual'; the indicator re-renders on `changed::weather-source`.
4. **Icon never updates after a poll** (indicator built once, keys change later). Task 3 subscribes to every key it renders from; manual verification in Task 4 (watch the icon change on a poll that changes conditions).
5. **Menu toggle in live mode resurrects weather against the sky** — impossible by design (it only writes the master key; `_applyCurrent` re-merges), verified in Task 4 by toggling during a dry live spell.

---

### Task 1: Pure display mapping — `src/weather/display.js`

**Files:**
- Create: `src/weather/display.js`
- Create: `tests/testDisplay.js`
- Modify: `tests/runTests.js` (add `import './testDisplay.js';`)

**Interfaces:**
- Produces: `iconName({ source, liveCode, type })` → symbolic icon name string. `source`: 'manual' | 'live'; `liveCode`: raw WMO weather code (-1 = never connected); `type`: 'snow' | 'rain' (manual mode).
- Produces: `titleText({ source, liveStatus, type, intensity })` → the menu's title-row string. `liveStatus` is the `live-status` key text.

- [ ] **Step 1: Write the failing tests**

```js
import { test, equal } from './harness.js';
import { iconName, titleText } from '../src/weather/display.js';

test('live snow and rain codes map to their icons', () => {
    equal(iconName({ source: 'live', liveCode: 73 }), 'weather-snow-symbolic');
    equal(iconName({ source: 'live', liveCode: 63 }), 'weather-showers-symbolic');
});

test('dry-but-cloudy live day shows clouds, not sun', () => {
    equal(iconName({ source: 'live', liveCode: 3 }), 'weather-overcast-symbolic');
    equal(iconName({ source: 'live', liveCode: 45 }), 'weather-fog-symbolic');
    equal(iconName({ source: 'live', liveCode: 0 }), 'weather-clear-symbolic');
});

test('manual mode ignores the stale live code', () => {
    equal(iconName({ source: 'manual', liveCode: 73, type: 'snow' }),
        'weather-snow-symbolic');
    equal(iconName({ source: 'manual', liveCode: 73, type: 'rain' }),
        'weather-showers-symbolic');
});

test('never-connected live mode falls back to clear', () => {
    equal(iconName({ source: 'live', liveCode: -1 }), 'weather-clear-symbolic');
});

test('manual title names the configured weather', () => {
    equal(titleText({ source: 'manual', type: 'snow', intensity: 'heavy' }),
        'Snow — heavy (manual settings)');
});

test('live title passes the status through and explains dry non-clear days', () => {
    equal(titleText({ source: 'live', liveStatus: 'Live: light snow, 12 km/h NW' }),
        'Light snow, 12 km/h NW');
    equal(titleText({ source: 'live', liveStatus: 'Live: clear outside' }),
        'Clear sky — desktop dry');
    equal(titleText({ source: 'live', liveStatus: '' }), 'Connecting…');
});
```

(Em-dash and ellipsis are the repo's established typography; the README emoji ban does not apply to menu text.)

- [ ] **Step 2: Run the suite to verify it fails** — Run: `gjs -m tests/runTests.js` — Expected: FAIL, module missing.

- [ ] **Step 3: Implement** — WMO groups: snow codes (71–77, 85, 86) → `weather-snow-symbolic`; rain codes (51–67, 80–82, 95–99) → `weather-showers-symbolic`; fog (45, 48) → `weather-fog-symbolic`; cloudy (1–3) → `weather-overcast-symbolic`; 0 → `weather-clear-symbolic`. `titleText` strips the leading `'Live: '` from the status; the exact strings `'Live: clear outside'` → `'Clear sky — desktop dry'` and `''` → `'Connecting…'`; any other dry status keeps its text with `' — desktop dry'` appended.

- [ ] **Step 4: Run the suite (×3)** — Expected: PASS all, stable.

- [ ] **Step 5: Commit**

```bash
git add src/weather/display.js tests/testDisplay.js tests/runTests.js
git commit -m "feat: pure mapping from weather conditions to icon and title"
```

---

### Task 2: Schema keys and live WMO-code persistence

**Files:**
- Modify: `schemas/org.gnome.shell.extensions.let-it-snow.gschema.xml`
- Modify: `src/settings.js`
- Modify: `src/liveWeather.js`
- Modify: `extension.js` (changed-handler guard for the new status key)

**Interfaces:**
- Produces keys: `show-panel-icon` (b, default true), `live-weather-code` (i, default -1 — written by the live service on every successful poll, never by anyone else).
- `snapshot()` gains `showPanelIcon: settings.get_boolean('show-panel-icon')`.

- [ ] **Step 1: Add both keys to the schema** (summary/description text in the file's existing style).

- [ ] **Step 2: Extend `snapshot()` in `src/settings.js`** with `showPanelIcon`.

- [ ] **Step 3: Service writes the code** — in `LiveWeatherService._poll()`, after the successful fetch: `this._settings.set_int('live-weather-code', report.weathercode)`. (The changed handler in extension.js must ignore this key like the other status keys — add it to that guard.)

- [ ] **Step 4: Verify** — Run: `glib-compile-schemas schemas/ && GSETTINGS_SCHEMA_DIR=$PWD/schemas gsettings get org.gnome.shell.extensions.let-it-snow show-panel-icon` and `... live-weather-code` — Expected: `true` and `-1`; then the full suite ×3 — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add schemas/org.gnome.shell.extensions.let-it-snow.gschema.xml src/settings.js src/liveWeather.js extension.js
git commit -m "feat: panel-icon setting and live weather-code persistence"
```

---

### Task 3: The indicator — `src/indicator.js` glue and wiring

**Files:**
- Create: `src/indicator.js`
- Modify: `extension.js`
- Modify: `prefs.js`

**Interfaces:**
- Consumes: `iconName`, `titleText` (Task 1); keys `weather-source`, `weather-type`, `intensity`, `live-status`, `live-weather-code`, `weather-enabled`, `show-panel-icon` (Tasks 1–2).
- Produces: `new PanelIndicator({ settings, onToggleEnabled, onOpenPreferences })` with `destroy()`; `setActive(activeBool)` — the extension pushes whether weather is currently rendering (the applied snapshot's `enabled`), driving the dim state.

- [ ] **Step 1: Implement `PanelIndicator`** — a `PanelMenu.Button(0.0, 'let-it-snow')` holding an `St.Icon` with `style_class: 'system-status-icon'`; menu contains: a title row (non-activatable `PopupMenu.PopupMenuItem` with `reactive: false, can_focus: false`, rebuilt on every render), a separator, a `PopupSwitchMenuItem('Weather enabled', …)`, a separator, a `PopupMenuItem('Preferences…')` calling `onOpenPreferences`. Render logic: icon and title recomputed from the settings keys via the pure helpers on every relevant `changed::` signal (`weather-source`, `weather-type`, `intensity`, `live-status`, `live-weather-code`); the switch follows `changed::weather-enabled` and its `toggled` handler writes the same key via `onToggleEnabled` (which does `settings.set_boolean('weather-enabled', …)` — one source of truth); the icon dims to 40% opacity when `setActive(false)`. Also listen to `changed::show-panel-icon`: false → `Main.panel.statusArea['let-it-snow']` removed / button hidden; true → re-added.

- [ ] **Step 2: Wire into `extension.js`** — construct in `enable()` after the controller (respecting `showPanelIcon`), `onOpenPreferences: () => this.openPreferences()` (GNOME 46 extension API), call `indicator.setActive(...)` with the applied snapshot's `enabled` in `_applyCurrent()` and at construction; `disable()` destroys it. The changed handler ignores `live-weather-code` (Task 2) and `show-panel-icon` (the indicator owns its own visibility).

- [ ] **Step 3: Prefs row** — a switch row for `show-panel-icon` in the Live weather group (or a new Panel group if it reads better), following the existing `_switchRow` pattern.

- [ ] **Step 4: Syntax-check and suite** — `gjs -m src/indicator.js`, `gjs -m extension.js`, `gjs -m prefs.js` (ignoring `gi://`/`resource://` ImportErrors): 0 errors each; suite ×3: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/indicator.js extension.js prefs.js
git commit -m "feat: panel indicator with master toggle and weather readout"
```

---

### Task 4: Verification round and README

**Files:**
- Modify: `README.md`

**Interfaces:** None.

- [ ] **Step 1: README** — extend the Settings section with the panel icon: what it shows, the toggle, Preferences access, the `show-panel-icon` setting. No emojis.

- [ ] **Step 2: Live verification (user login required)** — after logout/login:
  - Icon appears; type matches the real sky; menu title matches the prefs status.
  - Toggle from the menu: desktop stops/starts; the prefs switch follows, and vice versa (both directions).
  - In live dry weather: icon shows the real sky (e.g. clouds), title says dry, toggle off dims the icon.
  - Manual mode: icon shows the configured type, title says "(manual settings)".
  - Turning `show-panel-icon` off removes it immediately; on restores it.
  - Journal stays clean (`journalctl -b /usr/bin/gnome-shell | grep let-it-snow`).

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: panel icon in the README settings section"
```
