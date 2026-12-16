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

Open with `gnome-extensions prefs let-it-snow@kim.schulz.dk`. Available:
weather type (snow/rain), intensity, wind strength and direction mode,
gusts, collection on windows, shake-off, and fullscreen pause behavior.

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
