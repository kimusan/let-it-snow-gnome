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

## v1.3 live round, first findings

- Parachute sprites read tiny next to walking gnomes: the -2
  sheets were scaled per-frame like the main sheet, and a
  430px-tall parachute frame (canopy included) squeezed to the
  48px feet line shrinks the gnome under the canopy to ~60% of
  walking size. The character is drawn at one scale across both
  sheets - the frame is taller only because of the canopy - so
  the -2 sheet now scales by the walk row's height instead. The
  canopy assembly renders ~1.7x the feet line; the gnome under
  it matches walking size.
- A gnome parachuted past the bottom panel off the screen: the
  spec's "if nothing is below, he lands on the panel if it
  exists" was implemented as surface-scan-else-gone, but the
  dock is narrower than the screen, so a fall outside its x-range
  had nothing to catch it. Falls now land on the full-width
  panel line at the dock's top edge (bare: snow piles only on the
  dock surface itself, which is a landable surface in its own
  right); the line exists only while a dock does.

- Correction on the fall-past-the-panel diagnosis: the user's dock
  is FULL WIDTH, so the "fall outside the dock's x-range"
  explanation was wrong. The plausible causes with a full-width
  dock, all now covered: (a) a full-height window under the dock
  marks the dock's top edge covered, and covered edges are not
  landable (the same rule that keeps snow from piling there) -
  the panel line deliberately ignores the exposed flag, since the
  panel is visibly still there; (b) a gnome flung loose below
  the dock's top edge (window dragged down into the dock zone)
  could not be caught from below - the line now catches him,
  popping up at most the dock's own height; (c) snapshot flaps
  (the dash actor transiently unreachable) removed the line for
  a tick - the last seen dock top is now trusted for 1.5s. A
  fall that still ends below everything logs a journal line
  naming the x, so a recurrence is diagnosable.

- Root cause of falls passing through everything (found after the
  user reported it affects EVERY gnome falling from a window):
  _resolveFall's scan only considered surfaces whose top edge was
  strictly below the gnome's CURRENT position, while the landing
  condition required him to have already REACHED the edge - at
  140px/s he crosses an edge between ticks, so by the first tick
  where landing was possible, the scan had just excluded the
  surface. The two conditions could never both hold: window-
  catching was dead code, and the early return on a found-but-
  unreachable surface meant the panel fallback never ran either.
  Fix: eligibility is frozen at the fall START (the brain now
  records fallFromY at every fall entry) and the surface he fell
  from is excluded by id; the landing fires when the descent
  reaches the highest eligible edge. Cost of the id exclusion: a
  window dragged below a falling gnome no longer re-catches him -
  the surfaces below it do.

## The cast of six (v1.3)

The user added three sheets: a lady (gnome4) and two kids, boy
and girl (gnome5/6), same 4x4 + 4x2 layout as the originals.
All six sheets are drawn full-canvas (walk rows all ~240-270px),
so the art carries no relative-size signal; the user ruled the
kids render at 70% of the dock-height reference (a
PERSONALITY_SCALE table in the layer, applied to every action
including parachute and hang-on). Population is unchanged - max
three concurrent, one visit per personality - so an idle
stretch now samples three looks out of six.

## v1.3 (released), user observation Dec 21 2026

- With a maximized window filling the desktop, gnomes parachute
  onto its top edge; with manual snow on and no snow reaching that
  top, they unfolded the umbrella and napped. SUPERSEDED same day:
  the umbrella+sleep rows are a garden parasol for SUNNY days, not
  snow/rain gear, so the nap while snowing was a gating bug in
  hindsight, fixed in v1.4 (snowing over bare ground = strolling;
  digging still happens wherever real snow remains, e.g. the dock).
  The landing on a maximized window's top edge itself stays
  intended (exposed >=120px landable surface).

## v1.4 (branch gnomes-v1.4)

Design doc: `docs/superpowers/specs/2026-12-21-gnomes-v1.4-weather-moods-design.md`
(plan: `docs/superpowers/plans/2026-12-21-gnomes-v1.4-weather-moods.md`).

Authoritative character mapping (also in
`docs/superpowers/notes/art-pipeline-v1.4.md`):

- gnome1 Pip (blue), gnome2 Moss (green), gnome3 Brum (red),
  gnome4 Tova (purple/pink), gnome5 Freja (turquoise, girl),
  gnome6 Nils (yellow, boy).

New in v1.4: weather-keyed walk variants (sunglasses, umbrella,
wind-fighting Moss), mid-stroll kite and inside-out-umbrella
splices, gust-blown hats (Pip/Freja, EWMA gust detection), the
parasol re-gating ruling above, and mass-honest snowball fights
with capped retaliation (pure module `src/creatures/snowball.js`;
ACTIONS extended to 14, indices 0-5 unchanged).
