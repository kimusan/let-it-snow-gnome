# Gnome settings — design

Date: Dec 21 2026. Status: approved in conversation (user confirmed
the knob set, added max-concurrent 1–5 default 3, and confirmed
"always show" unlocks every behavior including snowball fights
while active).

## Why

Gnome cadence and size are hardcoded constants; users get one
toggle (`creatures-enabled`). Two live asks: let users tune when
and how many gnomes appear (and turn the idle gate off entirely),
and fix sizing — including a hidpi sharpness problem: textures
load at logical gnome height and the compositor upscales them on
scaled monitors, giving soft edges.

## Goals

- Five new gschema keys, all with today's behavior as default:
  - `gnome-idle-delay` (i, seconds, 5–600, default 30): idle time
    before the first arrival.
  - `gnome-arrival-spacing` (i, seconds, 5–300, default 20): time
    between arrivals (still measured from the last arrival, so no
    instant backfill).
  - `gnome-max-concurrent` (i, 1–5, default 3): concurrent cap.
  - `gnome-size` (i, percent, 50–200, default 100): multiplies
    the derived gnome height.
  - `gnome-show-mode` (enum `idle-only` | `always`, default
    `idle-only`): `always` means gnomes visit, stroll, and fight
    while you work — everything unlocks.
- Hidpi crispness: textures load at logical height × the monitors'
    max scale factor; actors render at logical size, so the
    compositor's upscale is replaced by a load-time downscale.
- Preferences UI: spin rows for the four numbers, a combo row for
    the mode, in the existing Creatures group.
- Settings changes apply live (no re-login): spacing/cap/mode take
    effect on the next director tick; size and hidpi rebuild
    textures on change (a rare event, same cost as enable).

## Non-goals

- No per-monitor size or scale (one size knob; textures use the
  max monitor scale so the sharpest screen is crisp).
- No change to visit length, personality set, or fight mechanics.
- No new indicator UI; settings live in preferences only.

## Anti-goals

- Any stutter: texture rebuild happens off the tick path, once
  per settings change.
- The brain learning about GSettings: it stays a pure module and
  receives numbers.

## Approaches considered

1. **Parameterize the pure brain** (chosen): `GnomeDirector`
   takes `{firstArrivalMs, arrivalStepMs, maxConcurrent}` options
   (defaults = current constants); the glue maps settings to
   options and computes `world.active` (in `always` mode it
   passes `active: false`, so the brain's idle-gating logic is
   reused unchanged). Pure, testable, no brain rewrite.
2. Brain reads settings directly — rejected: breaks the purity
   rule (no settings imports in simulation modules).
3. Just change constants again — rejected: user wants knobs.

## The how, decided

- Schema: five keys in the existing schema file, conventional
  commits, compiled schemas are the user's (already symlinked).
- Brain (`gnomeBrain.js`): director constants become constructor
  option defaults; tests pin both defaults and overrides. The
  Gnome class is untouched.
- Glue (`gnomeLayer.js`):
  - Director constructed with settings-derived options; a settings
    watch updates the live fields (spacing, cap, mode) without
    rebuilding.
  - `feetHeight()` × size% (clamped) for logical height; textures
    load at logical × max-monitor-scale; the texture records
    carry logical w/h (actor size, ball head geometry, and
    translations stay logical — only the pixel data is hi-res).
  - `always` mode: `world.active` is forced false for the brain
    (master/creatures toggles still hide and remove everyone).
- Prefs (`prefs.js`): spin/combo rows in the Creatures group.
- README: document the knobs in the Gnomes section.

## What's left to the builder

- Exact clamping of the size knob against MIN_H/MAX_H.
- Where the settings watch lives (gnomeLayer vs the existing
  settings hub) — follow the existing pattern for weather keys.
- Tests: director options (defaults + each override + cap
  respected at 1 and 5). The glue paths are covered by the
  syntax check and the live round.
