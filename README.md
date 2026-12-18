# Let It Snow

A GNOME Shell extension that renders live weather on your desktop. Snow
falls and accumulates on window edges and panels, rain bounces and runs
off, wind pushes everything around - and moving a window fast shakes its
snow off.

Currently targeting GNOME Shell 46 (Ubuntu 24.04, Wayland).

## Install (development)

```sh
mkdir -p ~/.local/share/gnome-shell/extensions
ln -sfn "$PWD" ~/.local/share/gnome-shell/extensions/let-it-snow@kim.schulz.dk
glib-compile-schemas schemas/
```

Log out and back in (Wayland does not reload extension code), then:

```sh
gnome-extensions enable let-it-snow@kim.schulz.dk
```

## Settings

Open with `gnome-extensions prefs let-it-snow@kim.schulz.dk` (or from the
panel icon). Available: weather type (snow/rain), intensity, wind strength
and direction mode, gusts, collection on windows, shake-off, and fullscreen
pause behavior.

## Panel icon

The panel shows a weather icon: the real condition in live mode (including
cloudy or fog days, which the desktop does not simulate), the configured
weather in manual mode. Its menu states the weather in words and carries
the master switch — the same "Weather enabled" toggle as preferences, kept
in sync — plus a Preferences item. The icon dims while weather is not
rendering (clear sky, master switch off). The Panel group in preferences
can hide the icon entirely; it returns when the setting is switched back
on, with the master switch and weather readout intact.

## Live weather

The Live weather group in preferences can drive the simulation with
real conditions instead of the manual settings. The source is
Open-Meteo (free, no account or API key); the location comes from
automatic geolocation (GeoClue) or a city you search for once.

How it behaves:

- Live mode polls the weather service about every 15 minutes and maps
  the report onto snow/rain, intensity and wind, including real gusts.
- The master "Weather enabled" switch always wins: it stays your kill
  switch, and live weather never turns anything back on past it.
- Clear outside means a dry desktop (existing piles are preserved and
  return when precipitation resumes).
- Weather-defining rows in preferences go read-only in live mode; the
  sky owns them. Your collection, corner-drape, shake-off and
  fullscreen-pause settings always apply.
- If the service cannot be reached, the last known weather keeps
  running; if live mode never connected, your manual settings keep
  running. Live mode never leaves the desktop without weather.
- Automatic location needs GeoClue authorization, which shell
  extensions usually do not have; if it silently fails, search for
  your city once and it will be used from then on.

## Gnomes

Small gnomes occasionally visit the bottom panel — but only while
the computer is idle. Leave the machine alone for about a minute
and the first one walks in from a screen edge; the longer the
idle stretch, the more join (up to three, each with its own look
and gait). The moment you touch the keyboard or mouse they finish
what they are doing and walk off.

What they do depends on the weather: while it is snowing they
shovel, otherwise they put up an umbrella and take a nap — even in
the rain. Gnomes hide with the overview and disappear at once when
the master switch or the Creatures "Gnomes" toggle in preferences
is off. They are pure decoration: click-through, capped at three,
and drawn on a slow timer of their own that stays off the weather
simulation's hot path.

## Tests

The simulation modules are pure JavaScript, tested without the shell:

```sh
gjs -m tests/runTests.js
```

## Troubleshooting

Extension logs go to the shell journal:

```sh
journalctl -b /usr/bin/gnome-shell | grep let-it-snow
```

If the watchdog notices frame cost, it lowers the particle budget
automatically; the current budget is visible in the settings dialog.
