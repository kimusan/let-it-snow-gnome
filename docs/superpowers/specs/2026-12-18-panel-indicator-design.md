# Panel Indicator — Design

Date: 2026-12-18
Status: approved in conversation
Parent: 2026-12-16-weather-desktop-design.md, 2026-12-18-live-weather-design.md

## Intent

Quick access to the extension's master switch and preferences from
the panel, plus a glanceable readout of the weather driving the
desktop: the panel icon shows the condition simply, the menu states
it in words.

## Goals

- Panel icon (status area, `PanelMenu.Button`), created in `enable()`
  and destroyed in `disable()` — glue file `src/indicator.js`.
- Icon shows the weather simply, using GNOME's symbolic weather
  icons: `weather-snow`, `weather-showers`, `weather-clear`,
  `weather-clouds`, `weather-fog`.
- Menu layout (user ruling: the panel carries only the icon):

  ```
  Light snow, 12 km/h NW      <- non-selectable title row
  ────────────────────────
  [✓] Weather enabled         <- synced with prefs (same key)
  ────────────────────────
  Preferences…
  ```

- The master-switch item writes the `weather-enabled` key; it is the
  same toggle as the prefs switch and stays in sync both ways (the
  indicator listens on the key). Toggling behaves exactly like the
  prefs switch, including in live mode (kill switch semantics).
- New setting `show-panel-icon` (boolean, default on) in prefs next
  to the master switch; off removes the button from the panel
  without touching anything else.

## Mode-specific text and icon

- Live mode: the icon shows the *real* condition from the WMO code
  (including cloudy/fog days, which the desktop does not simulate);
  the title row shows the same text the prefs status shows
  ("Light snow, 12 km/h NW", "Clear sky", ...). Builder's call: on
  dry-but-not-clear days append "— desktop dry" so the absence of
  weather is explained.
- Manual mode: the icon shows the *configured* weather
  (snowflake/rain); the title row says e.g. "Snow — heavy (manual)".
- Master switch off (or live dry with switch on): icon dims
  (opacity), toggle unchecked, everything else unchanged.

## Non-goals

- No forecast, no hour-by-hour data, no extra menu items.
- No new simulation weather types (fog/clouds stay desktop-dry).

## Constraints

- Same architecture rules: no changes to pure modules except (if
  needed) a pure helper for WMO-code-to-icon/title mapping, tested
  in the suite; all panel glue in `src/indicator.js`.

## What's left to the builder

- Exact symbolic icon names available on Ubuntu 24.04 (verify
  against the icon theme at build time).
- Title-row widget choice (non-selectable PopupMenu item pattern).
