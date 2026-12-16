# Let It Snow v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GNOME Shell 46 extension rendering snow and rain on the desktop, accumulating on window edges and panels, with wind, shake-off, per-monitor fullscreen pause, and a no-stutter watchdog.

**Architecture:** All simulation logic (wind, particles, accumulation, surface rules, controller) lives in pure ES modules with no GNOME imports, developed TDD under plain `gjs`; shell glue (stage overlay, window tracker, renderer, watchdog timing) wraps them inside gnome-shell. The renderer sits behind an interface so a GPU shader can replace it later.

**Tech Stack:** GJS 1.80 (ESM, `gi://` imports), Clutter/Cairo (rendering), Meta/Mutter (window geometry), GTK4/libadwaita (prefs), GSettings. Test harness: custom mini-runner executed with `gjs -m`.

**Spec:** `docs/superpowers/specs/2026-12-16-weather-desktop-design.md`

## Global Constraints

- GNOME Shell 46, Ubuntu 24.04, Wayland. Version-specific shell APIs live only in `src/stage.js`, `src/windows.js`, `src/icons.js`, `src/render/clutterRenderer.js`, `extension.js` — never in `src/weather/`.
- Pure modules (`src/weather/*.js`) must not import `gi://` anything; they run under plain `gjs -m tests/runTests.js`.
- Overlay actors are never reactive; they must not affect the input region ever.
- Every animation tick is wrapped in try/catch; after 3 exceptions in a session the effect disables itself and logs. The shell must never crash because of us.
- Particle budget default 400; tick rate 30 fps; watchdog frame-cost budget 3 ms sustained.
- Performance targets: under 2–3% of one core at defaults, under 30 MB memory; no allocations in the hot loop (object pools).
- Top panel is ignored (no accumulation); only exposed top edges accumulate; maximized windows are not surfaces.
- Repo rules: conventional commit subjects with 2–3+ line bodies; never any AI attribution line; AI/tool files (AGENTS.md, CLAUDE.md, .omc, .claude, .cursor, etc.) gitignored from the first commit; no emojis in README.md.
- UUID: `let-it-snow@kim.schulz.dk`. Repo root IS the extension directory; install = symlink into `~/.local/share/gnome-shell/extensions/let-it-snow@kim.schulz.dk`.
- Dev-loop note (Wayland): gnome-shell does not reload extension code without re-login. Pure modules iterate fast via tests; shell-glue changes are verified in batches, one logout/login per batch. Keep batches small and check `journalctl -f /usr/bin/gnome-shell` for our log lines on re-login.

## Review Focus

1. **Uncaught exception in a tick kills/freezes the shell.** Every tick path must be contained; after repeated failures the effect self-disables. Test: task 15, `SafeTicker` with an injected throwing callback (pure).
2. **Sustained load makes the watchdog thrash or stall** (budget oscillates, or stays maxed while stuttering). Test: task 15, `BudgetController` fed synthetic cost series — shrink within 2 ticks of breach, recover at most 10% per 5 s, never exceed the user max.
3. **Window closes/minimizes and leaves orphaned snow floating in mid-air** (profile not dropped). Test: task 11, controller `onSurfaceRemoved` drops the profile and spawns free flakes (pure, fake surfaces).
4. **Maximized/fullscreen window accumulates snow** (no ledge exists). Test: task 5, `buildSurfaces` excludes `maximized: true` windows.
5. **dt spikes or monitor teleports produce NaN / particle tunneling / flake explosions.** Test: task 4 (step with dt=10 000 ms stays finite, substeps prevent skipping a 10 px surface), task 6 (`detach` clamps impulse to ±1500 px/s).

---

### Task 1: Scaffold, settings, test harness

**Files:**
- Create: `.gitignore`, `metadata.json`, `extension.js`, `prefs.js` (stub), `schemas/org.gnome.shell.extensions.let-it-snow.gschema.xml`, `src/settings.js`, `tests/runTests.js`, `tests/harness.js`, `README.md`

**Interfaces:**
- Produces (used everywhere): `getSettings(): Gio.Settings` and `snapshot(settings): SettingsSnapshot` from `src/settings.js`. Snapshot keys and defaults: `enabled:true`, `type:'snow'`, `intensity:'medium'`, `windStrength:0.3`, `windDirectionMode:'variable'`, `windDirection:0`, `gusts:true`, `collectOnWindows:true`, `shakeoff:true`, `fullscreenPause:'per-monitor'`, `budget:400`.
- Produces: test harness — `tests/harness.js` exports `test(name, fn)`, `equal(a, b, msg)`, `ok(cond, msg)`, `throws(fn, msg)`; `tests/runTests.js` imports all `tests/test*.js` modules, runs registered tests, prints `PASS/FAIL n/n`, exits non-zero on failure.
- Produces: schema id `org.gnome.shell.extensions.let-it-snow`, keys (kebab-case): `weather-enabled` b, `weather-type` s(enum snow/rain), `intensity` s(enum light/medium/heavy), `wind-strength` d 0..1, `wind-direction-mode` s(enum fixed/variable), `wind-direction` i 0..359, `gusts-enabled` b, `collect-on-windows` b, `shakeoff-enabled` b, `fullscreen-pause` s(enum per-monitor/global/never), `watchdog-budget` i min 50 max 2000.

- [ ] **Step 1: Create `.gitignore`**

Ignore: `.omc/`, `AGENTS.md`, `CLAUDE.md`, `.claude/`, `.cursor/`, `.aider*`, `*.zip`, `.DS_Store`, `.gsv/`, `.vscode/`.

- [ ] **Step 2: Create scaffold files**

`metadata.json`: uuid `let-it-snow@kim.schulz.dk`, name "Let It Snow", shell-version `["46"]`, settings-schema as above, version "1". `extension.js`: `enable()`/`disable()` stubs that only log. `prefs.js`: stub `buildPrefsWidget()` returning an empty `Adw.PreferencesPage`-compatible widget. `README.md`: short description, install via symlink, no emojis. `src/settings.js` per the Interfaces block.

- [ ] **Step 3: Write harness sanity test**

`tests/testHarness.js`: one test using `equal(1+1, 2)`.

- [ ] **Step 4: Run harness**

Run: `gjs -m tests/runTests.js` — Expected: `PASS 1/1`.

- [ ] **Step 5: Install schema and extension, verify it loads**

```bash
mkdir -p ~/.local/share/gnome-shell/extensions
ln -sfn "$PWD" ~/.local/share/gnome-shell/extensions/let-it-snow@kim.schulz.dk
glib-compile-schemas schemas/
```
Then log out/in once and run `gnome-extensions info let-it-snow@kim.schulz.dk` (Expected: shows the extension), `gnome-extensions enable let-it-snow@kim.schulz.dk`. Check `journalctl -b /usr/bin/gnome-shell | grep let-it-snow` for our enable log line and no errors.

- [ ] **Step 6: Commit**

```bash
git add .gitignore metadata.json extension.js prefs.js schemas/ src/settings.js tests/ README.md
git commit -m "chore: scaffold extension, settings schema and test harness"
```
Body: 2–3 lines describing the scaffold, harness and install method.

---

### Task 2: Spike — stage overlay insertion point

**Files:**
- Create: `src/stage.js`, `docs/superpowers/notes/stage-insertion.md`
- Modify: `extension.js`

**Interfaces:**
- Produces: `export class Stage { constructor(); enable(); disable(); monitorActors: Map<monitorIndex, Clutter.Actor>; }` — each actor full-bleed on its monitor, `reactive=false`, click-through guaranteed.

- [ ] **Step 1: Implement Stage with candidate insertion**

Add each monitor actor translucent red (`opacity: 60, background_color: red`) so the outcome is visible. Try `Main.layoutManager.addTopChrome(actor, {affectsInputRegion: false, visibleInFullscreen: false})` first; if snow would sit above the top panel/menus, fall back to `Main.layoutManager.uiGroup.insert_child_below(actor, firstChromeChild)`. Record the working method + observed stacking (windows, top panel, app menus, overview, fullscreen video) in `docs/superpowers/notes/stage-insertion.md`.

- [ ] **Step 2: Manual verification checklist**

For each item, log out/in after the code change, then check:
- Red tint covers every monitor exactly once, aligned to its geometry.
- Clicking windows, panel, desktop icons (DING) works normally everywhere.
- App menus, calendar popup, shell dialogs render ABOVE the tint.
- Opening a fullscreen video window: no red on that monitor (visibleInFullscreen false path) — if the chosen insertion does not support this, note it (task 13 will handle pausing instead).
- Alt-Tab and overview open without artifacts.

- [ ] **Step 3: Remove debug tint, keep click-through actors; commit**

```bash
git add src/stage.js docs/superpowers/notes/stage-insertion.md extension.js
git commit -m "feat: add per-monitor click-through stage overlay"
```

---

### Task 3: Wind model (pure)

**Files:**
- Create: `src/weather/wind.js`, `tests/testWind.js`

**Interfaces:**
- Produces: `export class WindModel { constructor({ strength: 0..1, directionMode: 'fixed'|'variable', directionDeg, gusts: bool, seed: int }); update(dtMs); get velocity(): {vx, vy}; }` — velocity in px/s, magnitude capped at `strength * 300 * (gusts ? 2 : 1)`.

- [ ] **Step 1: Write failing tests**

In `tests/testWind.js` (add to `runTests.js` imports):
- `test('zero strength gives zero wind')` — `update(1000)` then `velocity` is `{vx: 0, vy: 0}`.
- `test('fixed direction is constant')` — strength 1, fixed, 0° → velocity magnitude within `[295, 300]`, pointing +x; `update` twice, same value.
- `test('variable mode drifts but stays bounded')` — 500 updates of 100 ms; every sample magnitude ≤ 600 (gusts on, strength 1); direction actually changed over the run.
- `test('same seed reproduces the same sequence')` — two instances, same seed/settings: 50 updates each, velocities identical.
- `test('gusts off caps at base speed')` — magnitude ≤ 300 always.

- [ ] **Step 2: Run** `gjs -m tests/runTests.js` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement WindModel**

Seeded LCG for noise; base angle drifts in variable mode (bounded random walk); gust envelope = slow noise mapped to 1..2 multiplier; compose `vx = cos * speed`, `vy = sin * speed`, screen convention 0° = +x, 90° = +y (down).

- [ ] **Step 4: Run** — Expected: PASS all.

- [ ] **Step 5: Commit** — `git commit -m "feat: add seeded wind model with gusts and direction drift"` (add both files; body 2–3 lines).

---

### Task 4: Particle system core (pure)

**Files:**
- Create: `src/weather/particles.js`, `tests/testParticles.js`

**Interfaces:**
- Produces: `export const ParticleType = { SNOW: 'snow', RAIN: 'rain' };`
- Produces: `export class ParticleSystem { constructor({ budget: int }); spawn(type, x, y, vx, vy): bool; step(dtMs, wind, surfaces); get particles(): array; setBudget(n); size(): int; get landings(): [{surfaceId, x, type}] (consumed per step); get splashes(): [{x, y}] (consumed per step); }`
- Particle record (pooled): `{ type, x, y, vx, vy, fall, life, active }` where `fall` is terminal fall speed px/s (snow 60–140, rain 700–1000, randomized at spawn).
- `wind` param: `{vx, vy}` px/s. `surfaces`: array from task 5's registry (this task only checks `exposed === true` and top edge `y`).

- [ ] **Step 1: Write failing tests**

- `test('spawn respects budget')` — budget 3, 5 spawns → last two return false, `size() === 3`.
- `test('particles fall and die below screen bottom')` — spawn snow at y=1000 (bottom=1080 test constant), step 2000 ms in 100 ms chunks → `size() === 0`.
- `test('wind accelerates particles horizontally')` — snow spawned vx=0, constant wind {vx: 200, vy: 0}, after 500 ms `vx > 0`.
- `test('huge dt stays finite and substepped')` — spawn rain at y=0 with vy=0, `step(10000, ...)`: no NaN, and with a 10-px-thick surface at y=500 (exposed), a landing was recorded (no tunneling). Substep rule: displacement per substep ≤ 8 px.
- `test('dead particles are recycled, not allocated')` — spawn/step cycle 3 rounds; `size()` reflects reuse (pool length constant via `system.poolSize`).

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Implement**

Fixed-capacity pool of records, free-list of indices, `step` = integrate + substep loop; landing detection delegated to a pure `collide(particle, surfaces)` helper in the same module (returns `{surfaceId} | null`); surface bottom-of-screen handled as virtual surface `{id: 'ground', y: bottom, exposed: true}` (snow dies, rain dies silently).

- [ ] **Step 4: Run** — Expected: PASS.

- [ ] **Step 5: Commit** — `feat: add pooled particle system with substepped integration`.

---

### Task 5: Surface model and exposure (pure)

**Files:**
- Create: `src/weather/surfaceModel.js`, `tests/testSurfaceModel.js`

**Interfaces:**
- Consumes: plain window rects from the shell tracker (task 10): `{id, kind: 'window'|'dock'|'icon', x, y, w, h, maximized: bool, monitor: int}`.
- Produces: `export function buildSurfaces(rects): Surface[]` where `Surface = { id, kind, x, y, w, h, exposed: bool, monitor }`; and `export class SurfaceRegistry { update(rects): { added: Surface[], removed: Surface[], all: Surface[] } }` — registry keeps profile ownership (task 6) keyed by surface id.

- [ ] **Step 1: Write failing tests**

- `test('maximized windows are not surfaces')` — one rect `maximized: true` → `buildSurfaces` returns empty.
- `test('hidden top edges are not exposed')` — window A (0,0,500,500), window B (100,-10,300,300) overlapping A's top edge region → A's surface `exposed` is false; a third non-overlapping window is exposed. Exposure = top edge segment not covered by any higher window's rect.
- `test('partial exposure marks surface exposed')` — overlap covers only half the top edge → `exposed: true` (coarse v1: exposed if any segment visible).
- `test('registry diff')` — two updates; second removes one window, adds one → diff lists correct ids; unchanged ids not in either list.
- `test('kind passes through')` — dock/icon/window kinds preserved.

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (stacking order = array order, later rects on top; exposure test per surface against all rects after it). **Step 4: Run** — PASS.

- [ ] **Step 5: Commit** — `feat: add surface model with stacking-based exposure`.

---

### Task 6: Snow accumulation depth profile (pure)

**Files:**
- Create: `src/weather/accumulation.js`, `tests/testAccumulation.js`

**Interfaces:**
- Produces: `export class DepthProfile { constructor({ width, resolution: 6 }); addSnow(x, amount); heightAt(x): number; totalSnow(): number; step(dtMs, windVx): Event[]; detach(amount, vx, vy): Flake[]; isDirty: bool; }`
- `Event = { type: 'fall-off', x, amount, vx, vy }` — controller spawns a free flake cluster from it. `Flake = { x, y, vx, vy, amount }` (y = profile top at x).

- [ ] **Step 1: Write failing tests**

- `test('addSnow raises the column')` — `addSnow(50, 4)`, `heightAt(50) === 4`.
- `test('snow slumps toward lower neighbors')` — column A=20, B=0; `step(1000, 0)` with slope threshold 1.0 → A < 20, B > 0, total preserved.
- `test('edge overflow falls off')` — pile at x=0 (left end) higher than edge limit (constructor param `edgeLimit: 40`) → step returns a `fall-off` event at the left edge and the column shrinks.
- `test('detach removes proportional snow')` — total 60, `detach(0.5, 100, -50)` → flakes' `amount` sums to ~30, `totalSnow()` ~30.
- `test('detach clamps impulse')` — `detach(1, 1e9, -1e9)` → every flake `|vx|,|vy| ≤ 1500`. (Review Focus 5.)

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** — columns array of floats; slump = per-step transfer when `|a-b| / resolution > slopeThreshold`; fall-off = end columns exceeding `edgeLimit` shed their excess as events; `detach` = fraction of each column, positions in profile-local coords. **Step 4: Run** — PASS.

- [ ] **Step 5: Commit** — `feat: add snow depth profile with slumping and fall-off`.

---

### Task 7: Water layer and runoff (pure)

**Files:**
- Modify: `src/weather/accumulation.js`, `tests/testAccumulation.js`

**Interfaces:**
- Produces (same DepthProfile): `addWater(x, amount); waterHeightAt(x): number; leftFlow: number; rightFlow: number;` water events in `step`: `{ type: 'drip', x, amount, vx, vy }` (x snapped to window's left/right bottom corner by the controller).

- [ ] **Step 1: Write failing tests**

- `test('water accumulates up to a limit')` — `addWater` past `waterLimit: 6` → `waterHeightAt` capped, overflow increments `leftFlow`/`rightFlow` (split toward nearer side).
- `test('side flow decays and drips')` — high `leftFlow`, `step` repeatedly → a `drip` event is emitted at least once and `leftFlow` decays toward 0.
- `test('water and snow are independent fields')` — snow ops never change water heights and vice versa.

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** — second column array; drip emission probability proportional to side flow; decay constant per second. **Step 4: Run** — PASS.

- [ ] **Step 5: Commit** — `feat: add rain water layer with side runoff and dripping`.

---

### Task 8: Shake-off decision (pure, small)

**Files:**
- Create: `src/weather/shakeoff.js`, `tests/testShakeoff.js`

**Interfaces:**
- Produces: `export const SHAKE_THRESHOLD_PX_S = 800;` and `export function shakeIntensity(speedPxPerSec): 0..1` (0 at/below threshold, linear to 1 at 3000).

- [ ] **Step 1: Write failing tests** — `shakeIntensity(0) === 0`, `(800) === 0`, `(3000) === 1`, `(1500)` strictly between.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (pure function). **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat: add shake-off intensity curve`.

---

### Task 9: Renderer and controller — first visible snow (demo mode)

**Files:**
- Create: `src/render/renderer.js`, `src/render/clutterRenderer.js`, `src/weather/controller.js`, `tests/testController.js`
- Modify: `extension.js`

**Interfaces:**
- Produces: `export class WeatherRenderer { beginFrame(dtMs); drawParticles(particles); syncSurfaces(surfaceMap); drawProfile(id, profile); endFrame(); clear(); }` — `surfaceMap: Map<id, {rect, profile}>`. `renderer.js` holds this interface as documentation + a `NullRenderer` for tests; `clutterRenderer.js` implements it with Clutter/Cairo.
- Produces: `export class WeatherController { constructor({ renderer, settings: SettingsSnapshot, spawnRect: {x,y,w,h} }); tick(dtMs); onSurfacesChanged(surfaces); onSurfaceRemoved(id); onFreeEvent(event); setPaused(monitorIndex, paused); applySettings(snapshot); }` — controller is pure (renderer injected); the shell glue calls `tick` from a timer. Internal: owns WindModel, ParticleSystem, profiles per surface, spawn scheduling (rate from intensity: light 0.5/s%screen, medium 2/s, heavy 6/s — tune later).
- Produces (shell glue in `extension.js`): 30 fps `GLib.timeout_add` loop → `tick`, all inside try/catch with a failure counter that disables the effect after 3 exceptions (this is the Review Focus 1 containment, tested pure below and wired here).

- [ ] **Step 1: Write failing controller tests (pure, NullRenderer)**

- `test('snow lands and grows a profile')` — surfaces = one exposed window rect; tick 10 000 ms in 250 ms chunks with high spawn rate → `renderer.profiles.get(id).totalSnow() > 0`.
- `test('tick exceptions are counted, not thrown')` — inject a renderer whose `drawParticles` throws; 3 `tick` calls → `controller.failed === true` and the 4th tick does nothing (self-disabled), no exception escapes.
- `test('paused monitor spawns nothing')` — `setPaused(0, true)`; ticks → no particles spawned on monitor 0.
- `test('onSurfaceRemoved spawns free flakes')` — build a pile, remove the surface → particle count increases (flakes) and profile entry gone. (Review Focus 3.)

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement controller** (spawn loop, landings → `addSnow`, free events → spawn free flakes via particle system, dirty-profile redraw calls). **Step 4: Run** — PASS.

- [ ] **Step 5: Implement ClutterRenderer + wire demo mode in extension.js**

Particles: pool of `Clutter.Actor` with a shared `Clutter.Image` per particle type (soft white blob / translucent streak, drawn once into Cairo at init), positioned per frame. Profiles: one `Clutter.Canvas` actor per surface, Cairo path over columns, redraw only when `profile.isDirty`. Demo mode: `extension.js` builds three synthetic window rects (hardcoded), so snow is visible without the tracker.

- [ ] **Step 6: Manual verification**

Log out/in, enable: snow falls over the whole screen; piles grow on the three synthetic surfaces' top edges; piles slump and fall off the ends; toggling the extension off removes everything (`clear()`); no input problems; `journalctl` clean.

- [ ] **Step 7: Commit** — `feat: add weather controller, renderer, and demo-mode snow`.

---

### Task 10: Window tracker (shell glue)

**Files:**
- Create: `src/windows.js`
- Modify: `src/weather/controller.js` (no logic change — just consumes real surfaces), `extension.js`

**Interfaces:**
- Consumes: `buildSurfaces`/`SurfaceRegistry` (task 5), `Stage` (task 2).
- Produces: `export class WindowTracker { constructor({ monitorScaleInfo, onSurfacesChanged, onSurfaceRemoved }); start(); stop(); getSurfaces(): rects; sampleVelocities(): Map<id, {vx, vy, speed}>; }` — rects in task 5's plain format; velocity from position deltas between samples (clamped: delta > monitor width in one tick = teleport → speed 0).
- Dock: locate the Ubuntu Dock actor (`Main.overview.dash` and `Main.layoutManager.keepMonitorsWatch...`; find via `Main.layoutManager` children or the `ubuntu-dock` extension's exported `dockManager`). Emit its rect as `kind: 'dock'`. Fallback: rect = full width × 70 px at each monitor's bottom, only if the dock actor cannot be found — record which path was taken in `docs/superpowers/notes/`.
- Top panel: never emitted. Maximized/fullscreen windows: never emitted.

- [ ] **Step 1: Implement tracker**

Meta signals: `window-added`/`window-removed` on `global.workspace_manager`'s display, position/size changes via `Meta.Window`'s `position-changed`/`size-changed` + a per-tick re-read (Wayland move events can be bursty). Occlusion uses the same rect list (stacking = `global.display.sort_windows_by_stacking`).

- [ ] **Step 2: Wire real surfaces into extension.js demo → real**

Replace synthetic rects with `WindowTracker.getSurfaces()` on every tick (cheap re-read; registry diffs).

- [ ] **Step 3: Manual verification**

Snow piles on a moved window's top edge and travels with it; a window dragged under another stops accumulating (exposed false); a window closed drops its pile (task 11 wires flakes — here: pile at least disappears); dock gets snow; maximized window gets none; multi-monitor: each monitor spawns snow, piles stay on their monitor.

- [ ] **Step 4: Commit** — `feat: track real window and dock surfaces with occlusion`.

---

### Task 11: Shake-off, close/minimize drop

**Files:**
- Modify: `extension.js`, `src/windows.js` (velocity already sampled), `tests/testController.js`

**Interfaces:**
- Consumes: `shakeIntensity` (task 8), `DepthProfile.detach` (task 6), `sampleVelocities` (task 10).
- Produces: controller method `applyWindowMotion(id, {vx, vy, speed})` — when `shakeoff` setting on and `speed > SHAKE_THRESHOLD_PX_S`, `detach(shakeIntensity(speed), vx, vy)` → free flakes. Controller `onSurfaceRemoved(id, rect, velocity)` — detaches remaining snow as flakes (close/minimize). Water shed: same motion path calls a `detachWater` equivalent (excess over `waterLimit` leaves as drips).

- [ ] **Step 1: Write failing test (pure)**

- `test('fast window motion sheds snow')` — pile on surface, `applyWindowMotion(id, {speed: 2000, vx: 1500, vy: 0})` → `totalSnow()` drops ~`shakeIntensity(2000)` fraction, free flakes spawned with vx ≈ window vx.
- `test('slow motion sheds nothing')` — speed 100 → total unchanged.

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement in controller** (shell glue just forwards sampled velocities each tick). **Step 4: Run** — PASS.

- [ ] **Step 5: Manual verification**

Shake a window fast → snow flies off in the motion direction; close a window with a pile → flakes fall from where its edge was; minimize → same; rain: fast move sheds drips from the top edge.

- [ ] **Step 6: Commit** — `feat: shake snow off fast-moving windows and drop piles on close`.

---

### Task 12: Rain mode

**Files:**
- Modify: `src/weather/controller.js`, `src/render/clutterRenderer.js`, `extension.js`, `tests/testController.js`

**Interfaces:**
- Consumes: water layer (task 7), splashes (task 4).
- Produces: settings `type: 'rain'` → rain spawn (faster fall, rain streak art), splash rendering (small procedural crown: 3–5 short-lived droplet particles spawned at splash events), water accumulation on exposed top edges when `collectOnWindows`, drip events → falling drops from window bottom corners, side streaks: renderer draws translucent lines from top corners down, length ∝ `leftFlow/rightFlow` (capped at window height).

- [ ] **Step 1: Write failing test (pure)**

- `test('rain mode fills water layer and drips')` — type rain, high spawn rate, 10 s of ticks on one surface → `waterHeightAt(mid) > 0`, and over time `onFreeEvent` received at least one `drip`.

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (spawn type from settings; splashes → spawn short-lived droplets; drips → spawn drops at rect corners). **Step 4: Run** — PASS.

- [ ] **Step 5: Manual verification**

Type rain in settings (via `gsettings set` until prefs exists): drops fall fast, bounce/splash on window edges, water sheen grows on top edges, streaks run down sides, drops fall from corners; switching type clears the other mode's leftovers.

- [ ] **Step 6: Commit** — `feat: add rain mode with splash, water layer and runoff`.

---

### Task 13: Fullscreen pause and overview continuity

**Files:**
- Modify: `extension.js`, `src/windows.js`, `docs/superpowers/notes/overview-geometry.md`
- Create: `tests/testController.js` additions only

**Interfaces:**
- Consumes: `controller.setPaused(monitorIndex, paused)` (task 9), `fullscreenPause` setting (`per-monitor` | `global` | `never`).
- Produces: per-monitor pause wiring — a window fullscreen on monitor N sets pause on N only (setting `per-monitor`), all monitors (`global`), or nothing (`never`).
- Overview: on `Main.overview` showing, spike whether window preview positions/scales are reachable on GNOME 46 (read gnome-shell's own JS via `gresource extract` from `/usr/lib/gnome-shell/libgnome-shell.so` to confirm accessor names — it is plain JS source). If reachable: transform window surfaces to thumbnail geometry each tick (positions from `Main.overview`'s workspace layout) so piles follow thumbnails. If not: freeze window profiles (stop stepping them, keep actors where they were) — piles reattach seamlessly on return. Snow keeps falling during the overview either way; dock pile persists across overview sessions. Record the outcome in the notes file.

- [ ] **Step 1: Spike overview accessors; write outcome in notes file**

- [ ] **Step 2: Implement fullscreen pause + chosen overview path**

- [ ] **Step 3: Manual verification**

Fullscreen video on monitor 2 → snow stops there, continues on monitor 1 (per-monitor mode); setting `never` → continues everywhere. Overview: snow still falling; window piles either follow thumbnails or stay frozen (per spike) — dock pile identical before/after; returning from overview, piles are on the correct windows with no reset. Suspend/resume: no particle explosion (dt clamp from task 4).

- [ ] **Step 4: Commit** — `feat: per-monitor fullscreen pause and overview pile continuity`.

---

### Task 14: DING icon surfaces

**Files:**
- Create: `src/icons.js`, `docs/superpowers/notes/ding-icons.md`
- Modify: `src/windows.js` (merge icon rects into the surface list)

**Interfaces:**
- Produces: `export class IconProvider { start(); stop(); getIconRects(): [{id, x, y, w, h}] }` — plain rects, `kind: 'icon'`.
- Spike first: read `/usr/share/gnome-shell/extensions/ding@rastersoft.com/extension.js` (plain JS installed on this machine) for a DBus interface or extension API exposing icon/file positions. If DING exposes positions: use it. If not, fallback: no icon surfaces in v1 (documented), icons become a stretch goal — the design's worst case.

- [ ] **Step 1: Spike — read DING source, record findings and chosen path in notes**

- [ ] **Step 2: Implement provider (or the fallback decision)**

- [ ] **Step 3: Manual verification (if integrated)**

Snow piles on desktop icons' tops; a dragged icon moves its pile; drops bounce off icons.

- [ ] **Step 4: Commit** — `feat: integrate DING desktop icons as snow surfaces` (or `docs: defer icon surfaces` for the fallback).

---

### Task 15: Watchdog and containment

**Files:**
- Create: `src/watchdog.js`, `tests/testWatchdog.js`
- Modify: `extension.js`

**Interfaces:**
- Produces (pure): `export class BudgetController { constructor({ initial: 400, min: 50, max: 2000 }); reportCost(ms); get budget(): int; }` — if cost EMA > 3 ms for 2 consecutive reports → `budget *= 0.8` (floor `min`); if EMA < 1.5 ms for 10 consecutive reports → `budget += 50` (cap `max`).
- Produces (pure): `export class SafeTicker { constructor({ onTick, onDisabled, maxFailures: 3 }); tick(dtMs): bool }` — swallows exceptions; returns false (and calls `onDisabled`) once failures reach `maxFailures`; thereafter no-ops.
- Produces (shell): `src/watchdog.js` also exports `Watchdog` — measures real tick duration with `GLib.get_monotonic_time`, feeds `BudgetController`, applies budget via `ParticleSystem.setBudget` and persists to the `watchdog-budget` setting (prefs display).

- [ ] **Step 1: Write failing tests**

- `test('budget shrinks after sustained breach')` — 3 reports of 5 ms → budget < initial.
- `test('budget recovers slowly')` — after shrink, 30 reports of 1 ms → budget grew but ≤ initial (recovery never overshoots past where it was).
- `test('budget never exceeds max nor below min')` — extreme cost series.
- `test('SafeTicker disables after 3 failures and never throws')` (Review Focus 1/2).

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement both pure classes + shell timing wrapper; wire into extension.js tick loop.** **Step 4: Run** — PASS.

- [ ] **Step 5: Manual verification**

With a temporary `budget: 2000` and heavy intensity, confirm frames stay smooth as the watchdog pulls the budget down (watch `journalctl` for budget-change log lines; `gsettings get` the budget key).

- [ ] **Step 6: Commit** — `feat: add performance watchdog with self-disabling safety ticker`.

---

### Task 16: Settings dialog

**Files:**
- Modify: `prefs.js`

**Interfaces:**
- Consumes: schema keys from task 1.
- Produces: an `Adw.PreferencesDialog` (GNOME 46 convention) with: weather enable switch; type combo (Snow/Rain); intensity combo (Light/Medium/Heavy); wind strength scale 0..1; direction mode combo (Fixed/Variable) + direction spin 0..359 (sensitive only when fixed); gusts switch; collect-on-windows switch; shake-off switch; fullscreen-pause combo (Per monitor/Global/Never); a read-only row showing current watchdog budget. All bound via `Gio.Settings.bind`.

- [ ] **Step 1: Implement dialog**

- [ ] **Step 2: Manual verification**

Open prefs (`gnome-extensions prefs let-it-snow@kim.schulz.dk`): every control reflects and changes live behavior (snow amount, wind, type switch clears leftovers, shake-off toggle). Direction spin disabled in variable mode.

- [ ] **Step 3: Commit** — `feat: add preferences dialog wired to all v1 settings`.

---

### Task 17: Performance pass, README, final verification

**Files:**
- Modify: `README.md`, any hot-path files flagged by measurement
- Create: `docs/superpowers/notes/performance.md`

- [ ] **Step 1: Measure**

With default settings, snow mode, 2 windows + dock surfaces: sample CPU (e.g. `top -p $(pgrep -d, gnome-shell)` over 60 s) and gnome-shell memory before/after enable. Record numbers in the notes file against the targets (< 2–3% core, < 30 MB).

- [ ] **Step 2: Fix hot spots if over budget**

Usual suspects: per-tick allocations (profile event arrays), `syncSurfaces` churn (diff instead of rebuild), Cairo redraw frequency (only dirty profiles).

- [ ] **Step 3: Final manual checklist (one session)**

Enable/disable ×3; snow AND rain full run; window drag-shake; close/minimize drop; occlusion; dock pile; overview round-trip ×3; fullscreen video per-monitor pause; multi-monitor; suspend/resume; prefs round-trip of every setting; journalctl free of our errors.

- [ ] **Step 4: README**

Install (symlink + schema compile + re-login), settings overview, troubleshooting (journalctl), performance notes, no emojis.

- [ ] **Step 5: Commit** — `chore: performance pass and documentation for v1`.

---

## Self-review notes

- Spec coverage: snow (6), rain (12), wind (3), accumulation on windows/dock/icons (5, 10, 14), slumping/fall-off (6), shake-off (8, 11), close/minimize drop (11), rain runoff (7, 12), per-monitor fullscreen pause (13), overview continuity (13), watchdog + containment (15, 9), settings (1, 16), top-panel exclusion (5/10), occlusion (5), performance budget (17), art procedural v1 (9), prefs (16). Deferred by design: weather service, creatures/happenings, sun/leaves, GPU renderer, full puddles.
- Proportion: signatures and test names only; bodies left to implementers; tuning constants marked.
- Type consistency: `landings`/`splashes`/`events` names and `{surfaceId, x, type}` shapes are identical across tasks 4/5/6/7/9.
