# Gnomes live-round notes (v1.2)

## Idle monitor on GNOME 46

`Main.layoutManager.idleMonitor` does not exist on GNOME 46
(mutter-14). The first live round self-disabled the gnome layer
three ticks after login with:

    [let-it-snow] tick failed (1/3): TypeError: shell.idleMonitor is undefined
    [let-it-snow] gnomes: self-disabled after repeated failures

The working accessor is `global.backend.get_core_idle_monitor()`
(`Meta.Backend.get_core_idle_monitor`, confirmed by typelib
introspection; `Meta.IdleMonitor.get_idletime` is the instance
method to poll). `extension.js` resolves the monitor once at
enable with a fallback chain
(`Main.layoutManager.idleMonitor ?? global.backend.get_core_idle_monitor()`)
in case other shells keep the layoutManager path. The v1.2
design doc named the layoutManager path; this note is the
erratum.

## Feet line

The dash's transformed top edge (the same query `_dockRect()`
uses) puts the sprites' feet exactly on the bar - user-verified
on the first live round. The content-bounded frame bounds leave
clearance above hats and below feet, so the sprite box bottom is
the visual ground line. Fallback when no dash is reachable: 48px
above the monitor bottom.

## User-verified tuning

- Stroll 44 px/s (60 felt a touch hurried); leaving gnomes
  scurry at twice the stroll speed so departures stay prompt.
- Shovel stints 4-7 loops (~2-3.5s); the other actions keep the
  1-3 loop budget.
- A first build chained shovel stints indefinitely under
  persistent snow (budget reset at every loop boundary); the
  budget now only refreshes when the weather actually flips
  since the action started.
