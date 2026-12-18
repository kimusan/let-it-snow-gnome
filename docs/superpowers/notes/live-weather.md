# Live weather (v1.1) — implementation notes

## Open-Meteo endpoints (observed)

Current conditions, one call, no key:

    https://api.open-meteo.com/v1/forecast?latitude=..&longitude=..
      &current=weather_code,precipitation,snowfall,wind_speed_10m,
      wind_direction_10m,wind_gusts_10m

Geocoding:

    https://geocoding-api.open-meteo.com/v1/search?name=..&count=5

Smoke test (2026-12-18, Aarhus):

    current: { weathercode: 3, precipitation: 0, snowfall: 0,
               windspeed: 25.6, winddirection: 127, windgusts: 42.8 }
    geocode "Aarhus": 5 results, "Aarhus, Denmark" 56.15674, 10.21076

Units: precipitation mm/h, snowfall cm/h, wind km/h. The gust delta
(42.8 - 25.6 = 17.2 km/h) exceeds our 10 km/h threshold - a windy day
here would map gusts on, which matches the feel of the weather.

## Thresholds and why

- Rain bands 2.5 / 7.5 mm/h, snow bands 0.5 / 2.0 cm/h: drizzle vs
  steady vs downpour for rain; light dusting vs steady vs heavy
  snowfall for snow. Open-Meteo's own "slight/moderate/heavy" shower
  codes (80/81/82) bracket roughly these rates.
- Wind: 60 km/h maps to full strength (0..1 scale). Beaufort 7 is
  ~60 km/h - above that the desktop is already at storm strength, so
  clipping is invisible.
- Gusts on at +10 km/h over the mean: below that the "gust" is
  measurement noise (see the Aarhus numbers above for a real delta).
- Quantization: strength 0.05, direction 5 degrees - poll-to-poll
  jitter must not rebuild the wind model (resets the gust envelope,
  visibly jerks the snow).
- Type tiebreaker: WMO snow codes (71-77, 85, 86) and rain codes
  (51-67, 80-82, 95-99) beat near-zero rates; rates beat code 0 with
  stray readings below the epsilons (0.05 cm/h snow, 0.1 mm/h rain).

## HTTP client

libsoup 3 (`gi://Soup?version=3.0`) with
`Gio._promisify(Soup.Session.prototype, 'send_and_read_async',
'send_and_read_finish')` - the GNOME 45+ pattern. Fully async; a
shared session pools connections. Chosen over Gio's Soup-2-based
urlopen equivalents, which are deprecated inside the shell. Version
sensitivity for GNOME 4x is isolated to the single import line.

## GeoClue on this machine

(To be completed after the verification round: did Start() answer,
did a location arrive, or was the silent hang hit?)

The locator sets DesktopId "let-it-snow" and city-level accuracy
before Start(), best-effort; the documented user escape hatch is
whitelisting that id in /etc/geoclue/geoclue/geoclue.conf. Every
failure mode - absent service, D-Bus error, refusal, silent hang -
resolves null after the 15 s timeout and the stored city takes over.
