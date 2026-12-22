# Let It Snow

![Let It Snow on a GNOME 46 desktop](screenshot.png)

A GNOME Shell extension that renders live weather on your desktop. Snow
falls and accumulates on window edges and panels, rain bounces and runs
off, wind pushes everything around - and moving a window fast shakes its
snow off.

Currently targeting GNOME Shell 46 (Ubuntu 24.04, Wayland).

## Install

Grab the latest `let-it-snow@kim.schulz.dk.shell-extension.zip` from the
[releases page](https://github.com/kimusan/let-it-snow-gnome/releases),
then:

```sh
gnome-extensions install --force let-it-snow@kim.schulz.dk.shell-extension.zip
```

Log out and back in (Wayland does not reload extension code), then:

```sh
gnome-extensions enable let-it-snow@kim.schulz.dk
```

Once the extension passes review on extensions.gnome.org, the one-click
install there becomes the easy path.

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

Small gnomes occasionally drop in — but only while the computer
is idle. Leave the machine alone for about half a minute and the
first one parachutes down from the top of the screen; the longer
the idle stretch, the more join (three at a time by default,
chosen from a cast of six — three grown gnomes, a lady, and two
kids, the kids a head shorter than the grown-ups). They prefer
landing where snow has piled up — the panel, or the top edge of
a window — and the moment you touch the keyboard or mouse they
finish what they are doing and leave.

Their visiting habits are yours to tune in preferences, under
Creatures: how long the machine must be idle before the first one
arrives, how quickly the others follow, how many may visit at
once, and how tall they are (as a percentage of the dock's
height — and they are drawn sharp on HiDPI screens at any size).
There is also a show mode: "Only while idle" is the default
behavior described above, while "Always" drops the idle gate
entirely — gnomes will visit, stroll, and have snowball fights
while you work.

Who they are and why they gripe, nap, and parachute the way they
do: [The Gnomes](docs/gnome-story.md).

The gnomes live in the same snow as the weather does. Their feet
ride the actual pile surface, up over ridges and down into their
own digs: shovelling moves real snow mass, the ground sinks under
the shovel, a ridge grows in front of it and slumps naturally,
and dug snow stays moved after they leave. Every so often a
shovel-load is tossed over a shoulder as real flakes that land as
real snow. When a spot is dug down to the bare edge they stroll
to the next pile and dig again. Windows are fair game too: a
gnome on a window top digs that window's pile and rides along
when you drag the window. Shake it gently and he hangs on; shake
it hard and he is flung loose — the parachute opens mid-fall and
he lands on whatever is below. A window closed or moved under his
feet, or a gnome strolling off a window edge on his way out, gets
the same parachute ride down.

The weather sets their mood. Rain puts umbrellas up for the
stroll; a sunny day brings out the sunglasses and a parasol to
nap in the shade; wind makes Moss lean into his walk, sends
Nils' kite up mid-stroll, and turns Brum's and Tova's umbrellas
inside out when rain and wind combine. A real gust — a sharp
spike over the steady wind — can take Pip's or Freja's hat clean
off, and the chase runs at double stroll speed until it is
caught. On a dry day there is simply nothing to shovel: they
stroll, nap, and fly kites instead. Without a dock, gnomes only
parachute onto window tops. They hide with the overview and
disappear at once when the master switch or the Creatures
"Gnomes" toggle in preferences is off. They are pure decoration:
click-through, capped by the concurrency setting in preferences,
and drawn on a slow timer of their own that stays off the
weather simulation's hot path.

When the ground is snowy and at least two gnomes are around, they
seek each other out for snowball fights: a gnome who spots a
duel-ready peer hurries over, squares up facing him, and the two
exchange balls until the scrap runs its course — then disperse in
opposite directions for a stretch of shoveling before anyone
feels like another round. A thrower leads his aim at where a
fellow gnome is heading, and a hit turns the victim to face the
thrower before he throws back. Parachuting arrivals prefer to
land near a gnome already present, so pairs actually form.
Sometimes a ball is just lobbed off into
the open for the joy of it, and every ball is honest snow: dug
from a real pile, and settled back where it ends up — splatted as
real flakes on a surface or the panel, or added to a fellow
gnome's pile when it finds its mark. In "Only while idle" mode
nothing starts while you are working; in "Always" mode the
scrap happens whether you watch or not.

The weather moods follow the live weather: manual mode offers
only snow or rain, so the sunglasses, the parasol naps, and the
kite appear on live-weather dry and windy days.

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
By default that tuning is automatic — but if you would rather
trade CPU for a proper blizzard, turn automatic performance off
and set the particle budget yourself (up to 8000 flakes); the
extension then uses your value as-is, no shrinking behind your
back.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
