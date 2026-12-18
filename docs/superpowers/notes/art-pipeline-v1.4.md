# Art pipeline: v1.4 action rows (user spec, awaiting sprites)

New rows for EXISTING personalities - no new cast members. Some
actions are personality-specific. All rows are 4 frames, same
sprite size/canvas conventions as the existing sheets.

## The rows

- Kite flying - windy/stormy days, kite drawn close (fits the
  usual sprite box). ONLY Nils (gnome5, the boy).
- Hat blown off - wind gust takes the hat; the gnome runs it
  down and catches it in the air. The chase should play at a
  faster ground speed than a stroll (brain: per-action speed
  multiplier, like the 2x scurry).
- Walking with sunglasses - dry/sunny-day walk variant.
- Walking with umbrella open - rain-day walk variant, with an
  umbrella-blown-inside-out frame spliced into the sequence to
  vary it on windy days.
- Snowball throw - 4-frame throw sequence; a real snowball
  projectile must leave the sprite at the hand-release frame,
  fly a ballistic arc, and land with a real effect (mass-
  carrying event particle, same machinery as the shovel toss).
  Currently "just for the fun of it" - thrown into the open.
- OPTIONAL, user may add if aiming is feasible: a snow-splash-
  in-the-face row for ALL gnomes, shown when a snowball thrown
  by another gnome hits them (well-timed).

## Mechanical implications (for the design round)

- Action pools become per-personality (kite only for the boy);
  the brain's pickAction gains a personality-keyed availability
  table. Weather gating extends beyond snowing: sunny, rain,
  wind/gusts conditions.
- Sheets: main 4x4 and -2 4x2 are full; new rows go on a third
  sheet (4xN). The slicing script already parameterizes grid
  dims per sheet. Loader indexing generalizes beyond two
  configs.
- Snowball aiming feasibility (asked by the user): YES, doable.
  All gnome positions/destinations are known to the layer every
  tick; a stationary target (napping, umbrella, digging) is
  trivial to hit; a walking target is predictable too (the
  brain's spot is internal state, so the throw can lead the
  target). Flight is a short ballistic arc (~0.5-1s); the
  splash row on the victim keys on the projectile's landing
  within a small radius of the victim's head. 8fps sprite sync
  is the timing constraint - the splash sequence needs to start
  on a frame boundary, which the brain already guarantees for
  action switches.
- Open questions for the design round: which personalities get
  which of the shared rows (sunglasses/umbrella/hat/snowball -
  all six, or a subset); whether the hat-off state persists
  (hatless walk row) or the row is self-contained pantomime;
  snowball targeting rules (only idle targets? max one target
  per visit?).

Awaiting: the user will drop the sprites into gnomes/ and say
when ready.
