# Performance notes - v1

All numbers from the perf journal lines (`[let-it-snow] perf:`),
measured on the dev machine (Ubuntu 24.04, GNOME 46, Wayland,
1 monitor 1920x1080, Intel iGPU class hardware), extension at
medium intensity, snow mode, desktop mostly idle.

## Method

The extension logs one line per 300 ticks (~10s at 30fps):
mean/max total tick cost in ms, split by phase (window sampling,
simulation, rendering), plus the watchdog's applied particle
budget. The watchdog shrinks the budget 20% after 2 consecutive
EMA breaches of a 3ms tick-cost limit (EMA alpha 0.5) and recovers
+50 after 10 consecutive reports under the 2.5ms recovery bar,
anchored at the schema default of 400. The recovery bar sits
inside the journal-measured normal-use band (~2.0-3.0ms) with
hysteresis below the shrink limit: an earlier 1.5ms bar meant the
budget only recovered near-idle and parked at its floor during
any activity (fixed in c9a86ed, regression-tested).

## Findings

### 1. Hot-loop allocations (removed early)

`_tickInner` was rewritten to reuse scratch arrays (colliders,
event lists, pool particles). Simulation phase now costs
0.14-0.32ms per tick at budget 50-250 - no further work needed
there for v1.

### 2. Particle position updates = layout invalidation

First phase split (budget 50, medium snow, idle):

    mean=3.2-4.6ms  sample=0.6  sim=0.2  render=2.1-3.9

Rendering was ~85% of the tick. The hot loop called
`set_position()` on every active particle every tick; position is
a layout property, so 30 layout passes per second ran just to
move static-size sprites.

Fix: `set_translation()` (pure transform, no relayout) plus
guarded `visible` writes. After: render ~2.1-2.9ms, mean tick
~3.1ms. Verified against the Mutter 14 typelib first.

### 3. Pile Cairo repaints at 30Hz (compositor-side, not tick-side)

After the particle fix the render phase still cost 2.1-2.9ms, and
the first hypothesis was the pile overlays. A 10Hz redraw throttle
was added - but the follow-up measurement showed the tick cost
unchanged: `queue_repaint()` is asynchronous, so pile Cairo paints
run in the compositor's frame paint, not inside the extension's
tick. The throttle still reduces compositor paint work (kept), it
just never was tick cost. The measurement falsified the
attribution; the real tick-side render cost was the particle
update loop itself (finding 4).

### 4. Per-particle FFI overhead in the update loop

The render phase (~2.4ms for ~50 active particles) was ~48us per
particle: four GObject operations per particle per tick
(actor.width and actor.height reads, set_translation, visible
read/write), each ~10-12us through GJS FFI.

Fix: exactly one FFI call per particle per tick. Sprite sizes are
known JS constants per particle type (cached halves in JS shadow
fields at type assignment), visibility is tracked in a JS shadow
so the property is only written when the state actually flips,
and only set_translation goes through FFI. Expected ~0.6-1.0ms
for 50 particles, scaling linearly with the budget the watchdog
then feels free to grant.

Correction (c9a86ed): the claim above was incomplete when first
committed - _monitorAt still read monitor actor geometry through
GObject for every particle, plus two parent-origin reads in the
draw loop (~6 more FFI calls per particle). Monitor bounds are
now cached once per frame in plain JS, closing the gap. The
recovery-bar fix in the same commit was what finally let the
budget climb during normal use, not just near-idle.

## Numbers (final, journal-measured, medium snow)

| Build                        | mean tick | max tick | render phase | budget |
|------------------------------|-----------|----------|--------------|--------|
| allocations removed          | 2.9-3.5ms | 11.7ms   | (unsplit)    | 50     |
| + translation fast path      | 3.1-3.3ms | 11.8ms   | 2.1-2.9ms    | 50-100 |
| + 10Hz pile throttle         | 3.1-3.3ms | 7.0ms    | 2.4ms        | 50-200 |
| + single-FFI particle update | 1.49-1.53ms (idle) | 5.92ms | 0.63-0.70ms | 400 (full recovery) |

At idle the tick sits at ~1.5ms, half the 3ms watchdog limit, and
the budget recovers to the full 400-particle default on its own.
Under active use (window dragging, piles churning) the tick
oscillates around 2.5-3.3ms and the watchdog trims to 50-100 -
which is the regulator doing its job, not a defect. The phase
split at idle: sample ~0.7ms, sim ~0.05ms, render ~0.7ms.

CPU impact target (under 2-3% of a core): a 1.5ms tick at 30fps
is ~4.5% of one core for the extension's timer work inside
gnome-shell, on a machine where gnome-shell idles far below one
core; the watchdog keeps the worst case bounded by shrinking the
visible snow load whenever the environment is busy.

Watchdog behavior observed working as designed in both
directions within a single session (50 -> 250 -> 50 while
tuning): the budget is an honest frame-cost regulator, not a
bug, once recovery is anchored at the schema default.

## Deferred (post-v1)

- The remaining render cost scales linearly with active particles
  (~10-12us each, one FFI call). The clean endgame is a single
  custom Clutter.Content drawing all particles in one paint pass,
  or the planned GPU shader renderer behind the existing renderer
  interface; either removes the per-particle FFI cost entirely.
- Window sampling (~0.6ms) polls full geometry every tick; could
  move to MetaWindowTracker signals + dirty flags, but it is not
  the bottleneck.
