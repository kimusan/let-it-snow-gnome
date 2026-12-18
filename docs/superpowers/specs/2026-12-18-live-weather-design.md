# Live Weather — Design

Date: 2026-12-18
Status: approved (conversation + builder check, 2026-12-18)
Follows: 2026-12-16-weather-desktop-design.md (v1 spec, "Later phases" item 1)

## Intent and why

The desktop currently shows whatever the user configures by hand. The
next version makes the weather *real*: current conditions from a
weather service drive the simulation, so the desktop snows when it
snows outside. This is also the input layer the creature happenings
(v1.2+) key off — gnome behaviors like "sunglasses in the sun" only
make sense against real conditions.

## Goals

- Live mode: poll a weather service (Open-Meteo — free, no API key,
  chosen in the v1 spec) and map the report onto the existing
  simulation settings (type, intensity, wind strength/direction,
  gusts).
- Optional real geolocation via GeoClue (D-Bus), with a manual city
  search fallback (Open-Meteo geocoding API).
- Clear outside = dry desktop (user ruling). Fog/clouds are *not* in
  this round.
- Manual mode unchanged and always available; live is opt-in.

## Non-goals

- New weather types (fog, clouds, sun flares, leaves).
- Forecasts or hour-ahead simulation; current conditions only.
- Creature happenings (next round, separate design).
- Radar/precipitation-nowcast services.

## Anti-goals (inherited)

- Any stutter, hang, or input interference. Network and D-Bus calls
  must never run on the tick path; every fetch is async and
  failure-tolerant.

## Constraints

- Same architecture rules as v1: pure simulation modules have no
  gi:// imports and run under `gjs -m tests/runTests.js`; shell glue
  (network, GeoClue, settings wiring) confined to designated files.
- Settings apply live without re-login (v1 behavior preserved).
- The watchdog/budget machinery is untouched; live weather only
  changes which snapshot values feed the controller.

## Approaches considered

1. **Fetch-and-map layer onto the existing snapshot** (chosen). A
   poller fetches Open-Meteo, a pure mapper turns the report into the
   same settings shape the prefs dialog produces, and the controller
   applies it exactly like a manual settings change. No simulation
   changes; failure handling falls out of "keep last known, else
   manual".
2. **Teach the controller a second input mode.** Deeper integration,
   but touches the frozen v1 core and re-opens tested behavior for no
   user-visible gain.
3. **A separate helper process fetching weather.** Pointless here: the
   shell process may run async HTTP fine, and a second process adds
   packaging and lifecycle problems.

## Design

### Settings (prefs, new "Live weather" group)

```
Weather source:   [ Manual | Live ]          (key: weather-source)
Location:         ( Automatic (GeoClue) | Search city... )
Status line:      "Live: light snow, 12 km/h NW — updated 3 min ago"
                  "Live failed; using last known weather"
                  "Never connected; using manual settings"
                  "Locating..."
```

- `weather-source`: 'manual' (default) | 'live'. Manual mode behaves
  exactly as v1.
- Location is stored once (`location-mode`: 'auto' | 'manual'; when
  manual, `location-query` text and resolved `location-name`,
  `location-lat`, `location-lon`). City search hits Open-Meteo
  geocoding (top results listed; user picks one; name shown in prefs).
- Automatic location: one GeoClue D-Bus call when entering live mode
  (city-level accuracy; no continuous tracking). On failure the status
  line says so and the user falls back to search.

### Polling and mapping

- Poll every ~15 minutes and immediately on entering live mode or
  changing location. Fetch is async (libsoup via GJS, or Gio urlopen
  — whichever the shell process allows cleanly; decided at build time
  and documented); never on the tick path. Hard requirement either
  way: **fully async, no synchronous DNS/TLS/IO anywhere in the shell
  process** — a blocking call would violate the anti-goal outright.
  Note for the GNOME 4x move: libsoup 3 imports in the shell are
  version-sensitive; isolate the client choice behind one glue file.
- **Master-switch precedence (user ruling):** in live mode the
  effective state is `masterSwitch && liveSaysPrecipitating`. The
  master switch stays the user's kill switch — flipping it off always
  wins until flipped back; live never re-enables weather past it.
  When the master switch is on but the report is dry, the status line
  reads "Live: clear outside" (weather off, piles preserved in
  profiles exactly as the v1 master-switch-off state renders).
- **Dry spells:** a dry period neither melts nor visibly preserves
  piles — they are hidden and reappear intact (possibly hours old)
  when precipitation resumes. Accepted behavior, stated so nobody is
  surprised.
- Report → snapshot mapping (pure, unit-tested):
  - Type: snowfall rate > 0 → snow; precipitation > 0 → rain; else
    dry (weather-enabled effectively off, but piles persist — same
    state as the master switch off, which v1 already renders
    correctly).
  - Intensity: banded by mm/h of rain or cm/h of snow; thresholds
    tuned at build time against Open-Meteo's typical values.
  - Wind: speed → strength (0..1 scale), direction degrees →
    windDirection (mode 'fixed', live-updated), gusts on when gust
    speed meaningfully exceeds mean.
  - WMO weather code is the tiebreaker for type when rates are
    ambiguous (e.g. code 71 with near-zero snowfall rate still snows
    lightly).
- **Quantized outputs:** strength rounded to ~0.05, direction to ~5
  degrees, so poll-to-poll noise does not trip the wind-model rebuild
  check in applySettings (which would reset the gust envelope).
- Applied via the same `applySettings` path as manual changes; the
  wind-preservation logic from the review round applies unchanged.
- **Merge strategy:** the mapper emits only weather-defining fields
  (enabled, type, intensity, wind*); the extension merges them with
  the manual snapshot for user-owned fields (collectOnWindows,
  cornerDrape, shakeoff, fullscreenPause) and the applied budget —
  the same merge the watchdog path uses. In live mode the settings
  `changed` handler re-applies the merged snapshot, so a manual edit
  of a user-owned field does not revert the desktop to manual
  weather for up to 15 minutes.
- All weather-defining prefs rows (not just intensity) are
  insensitive in live mode; intensity stays read-only with its live
  value displayed.
- Poll timer is a `GLib.timeout_add_seconds` source owned by the
  extension and removed in `disable()`.

### Failure behavior

- Fetch failure: keep last known snapshot, journal one line
  (`[let-it-snow] live: fetch failed (<reason>), keeping last known`),
  status line reflects it. Retry on the next poll.
- Never succeeded since enable: stay on manual settings, status line
  says so. Live mode must never leave the desktop empty-handed.
- **GeoClue may fail silently:** shell extensions have no app ID in
  geoclue's conf; the agent handshake is designed for apps, so a raw
  D-Bus Start() may simply never return a location — no error, no
  signal. The UI must treat "locating" as failed after a timeout and
  fall back to city search via the status line alone. GeoClue absent
  or not running is the same bucket.
- **Async lifetime:** every fetch and D-Bus completion is guarded by
  a GCancellable cancelled in disable(), plus null-guards — an
  in-flight callback firing after teardown must be a no-op,
  consistent with the repo's containment discipline.
- One journal diagnostic line per successful poll (like the perf
  lines): observed conditions and the mapping result, so a wrong
  report is debuggable the v1 way.

### Status transport (prefs is a separate process)

The extension process owns live state; the prefs process cannot call
into it. Status travels over GSettings: a `live-status` string key
("clear outside" / "light snow, 12 km/h NW" / "fetch failed; using
last known" / "never connected" / "locating...") plus
`live-last-success` (unix time). Prefs renders `live-status` via
`changed::` signals — the same GSettings-mediated pattern as the
watchdog budget display — and computes "updated N min ago" locally
from `live-last-success` with its own timer.

### Module layout

- `src/weather/weatherMap.js` (pure): report → snapshot mapping +
  thresholds + WMO code table. Tested in the suite.
- `src/liveWeather.js` (glue): poller, Open-Meteo HTTP, GeoClue D-Bus,
  status, journal lines.
- `extension.js`: own the poller, feed results into the settings
  pipeline; disable() tears it down.
- `prefs.js` / schema / `src/settings.js`: new keys and UI.

## What's left to the builder

- Exact Open-Meteo endpoint parameters (current-weather vs.
  hourly fields for rates) and threshold values — decided at build
  time against real API responses, recorded in the weatherMap tests.
- libsoup vs. Gio HTTP client inside the shell process — whichever is
  cleaner under GNOME 46; record the choice in a note.
- GeoClue client details (bus name, interface, location accuracy
  level, timeout value) — verified against the GeoClue D-Bus docs /
  Ubuntu 24.04 system at build time.
- Prefs UI wording for status states.
- Status keys' exact names and value vocabulary (`live-status`,
  `live-last-success`, plus the location keys named above are the
  working set).
