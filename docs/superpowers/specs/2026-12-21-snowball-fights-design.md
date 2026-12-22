# Snowball fights, arrivals, and shake tuning — design

Live-round findings from v1.4 testing (branch `gnomes-v1.4`), four
problems, one design:

1. **Fights almost never happen.** Root cause is not tuning but the
   visit lifecycle: a visit is one action stint, then `leaving`
   (gnomeBrain.js `step()`, `acting` case). A throw stint is exactly
   one windup, so the "2 balls per visit" budget is mostly unusable.
   The throw is only picked at stint start with p=0.25
   (`THROW_PICK_P`), and only if a peer happens to be within
   `THROW_RANGE_PX` (400px) at that instant — arrivals land far apart
   (see 2), so a legal target almost never exists.
2. **Parachute arrivals fall past snowless windows.** `_spawnArrival`
   weights candidates by raw pile mass (`Math.max(1, snow)`): a dry
   window weighs 1, a piled surface weighs hundreds+, so it wins
   nearly every roll.
3. **Too easy to shake a gnome off a window.** Dislodge is window
   speed ≥ 1200 px/s held 250 ms (`DISLODGE_V`/`DISLODGE_MS`), and
   speeds are peak-held between 8 fps gnome ticks, so one fast flick
   registers at full peak. A brisk drag exceeds 1200 px/s.
4. **Hang-on sprites render larger than walk size.** The packer bakes
   one drawn scale per sheet; sheet `-2` is 1.0 for all six
   personalities, but its hang-on row (row 1) is drawn oversized:
   measured hat-brim width vs the walk row is 1.15–1.39× per
   personality (gnome1 1.15, gnome2 1.26, gnome3 1.29, gnome4 1.24,
   gnome5 1.39, gnome6 1.35).

## Intent

Fights become the default idle-time show in snowing weather: when two
or more gnomes are visible, they seek each other out, exchange
snowballs, and disperse — near-guaranteed, per user ruling. Arrivals
spread across surfaces instead of piling onto the biggest snow pile.
Only a deliberate violent shake tears a gnome off a window. All
sprites render at a consistent walk size.

## Goals

- G1: When 2+ grounded gnomes exist in snowing weather with snowy
  ground, they seek each other and fight; shoveling/strolls happen
  between duels, not instead of them.
- G2: The duel reads as choreography: approach → face-off → exchange
  (a few balls each side, hits react) → disperse in opposite
  directions → back to normal behavior (maybe shovel, maybe seek
  another partner).
- G3: A snowless window still receives parachute arrivals while snow
  piles exist on other surfaces.
- G4: Shaking a window shows the hang-on pose through brisk drags;
  only a sustained violent shake dislodges.
- G5: Hang-on gnome renders at walk size (pose may extend beyond the
  walk frame's height — arms, legs — but the body matches).

## Non-goals

- No victory dance / loser ceremony: no art row exists for it; the
  hit-face smile-or-glare ending stays the only hit reaction.
- No new settings keys: fight behavior is core behavior, not a knob.
- No cross-surface walking: a gnome never leaves his surface to reach
  a peer (falling is glue-driven and reserved for step-offs and
  dislodging). Peers on other surfaces within throw range can still
  be aimed at, as today.
- No rain/sun fights: balls need ground snow; peers are ignored
  outside snowing weather.

## Anti-goals

- No stutter, no per-tick allocation on step paths (reused `_out`,
  reused peer/target objects, capped work — ≤5 concurrent gnomes).
- User activity still ends everything instantly: `world.active`
  interrupts a duel at the next boundary like any other action.
- Pure modules stay pure: gnomeBrain.js gets no `gi://` and no
  `Math.random`; the layer feeds facts, the brain decides.

## Constraints

- Brain speaks thrower-surface-local x, monitor-local y; ball actors
  are monitor-local (`_targetsFor` already does this mapping).
- Sprite transitions happen on 8 fps frame boundaries; releases fire
  only on the release frame (`RELEASE_FRAME`).
- ACTIONS indices 0–13 are fixed; no reindexing.
- The packer's `SHEET_SCALE` table is the single source of truth for
  drawn scale; the runtime divides nothing.
- Tests: deterministic via injected random, run from repo root,
  `gjs -m tests/runTests.js`, ×3 per task gate. Glue is covered only
  by syntax gates + live round; reviewers must check duplicate
  method names and declaration order in glue.

## Approaches considered

- **A. Brain duel logic over a glue-fed peer view (chosen).** The
  glue extends the `_targetsFor` pattern: every grounded gnome that
  could fight receives `world.peer` — nearest eligible peer as
  {x (own-surface-local), y (monitor-local, feet), destX,
  sameSurface, busy} or null. The brain runs the choreography as
  phases inside/alongside `acting`. All fight logic pure and
  testable; the glue only maps geometry, the exact division that has
  held up so far.
- **B. Glue-choreographed fights.** The layer scripts pairs directly.
  Rejected: fight logic would be untestable glue — both shipped bugs
  of this cycle (duplicate `_spinRow`, TDZ order) lived in glue.
- **C. Tuning only** (raise `THROW_PICK_P`, lengthen visits).
  Rejected: does nothing about proximity, so legal targets stay rare;
  cannot deliver near-guaranteed fights.

## Design

### 1. Duel choreography (brain, gnomeBrain.js)

**Peer view (glue → brain).** For each stepped gnome that is
grounded, not hanging, has throw art, and whose world is snowing with
snowy ground, the layer supplies `world.peer` (reused object, like
`world.targets`): the nearest other gnome that is visible, grounded
(entering/acting/stepOff), not hanging/airborne, **fight-capable**
(own ground has snow and throw art available — every offered duel is
mutual; a dry-ground or artless gnome is never a sitting duck),
**open to a duel** (the brain exposes a cheap `openToDuel()` getter,
false while that gnome is dispersing or in re-seek cooldown; the glue
skips such gnomes and offers the next-nearest), and **on the same
surface** (user ruling from the live round: a ball must never fly
through a window at a gnome below it — cross-surface peers are not
offered at all, and the brain filters one out even if offered, so
nobody stands frozen waiting). Hit-active peers ARE offered, flagged `reeling: true` — a
connected ball must not end the duel it decided (builder check: the
original filter made every duel self-destruct on its first hit).
Fields: {x (own-surface-local), y (monitor-local, feet), destX,
sameSurface, reeling}. Null when no such gnome.

**Eligibility to fight** (all must hold, checked each tick):
snowing, own ground has snow, throw art available, peer exists,
`!world.active`, peer not busy. When eligible, fighting outranks
everything: the duel replaces shovel/stroll picks.

**Phases** (brain-internal, driven by the peer view each tick; the
brain does not lock peer identity — if the nearest peer changes, the
duel retargets, which reads as the scrap naturally shifting):

- **seek**: peer beyond `THROW_RANGE_PX` (always same surface — see
  the peer view contract) — walk toward the peer's x (existing
  `_walk` machinery; the spot tracks the peer each tick).
- **exchange**: peer within range — face the peer
  (`Math.sign(peer.x - x)`), one windup per ball: the throw row
  shows only when a release is armed (per-duel budget below, own
  throw cooldown of 1.5–2.5 s expired — never a mime windup,
  live-round ruling), starting on a fresh loop so the full
  pick-up-and-throw sequence reads. Between own throws he paces:
  a short shuffle walk (20–70 px strides, facing the peer,
  clamped to the fighting band). Minimum separation
  (`DUEL_MIN_GAP_PX`, 150 px): closer than that the fighter
  backpedals — walk row, facing the peer — until the gap opens, so
  no ball leaves an overlapped hand; pinned against a surface edge
  with nowhere to back up, he holds his ground and throws. A
  counterpunch zeroes the throw cooldown when it arms — the hit
  usually lands inside the victim's own cooldown, and the punch
  must answer with a real ball, not a mime. Hits
  land as today: hit-face row, then
  the victim resumes the exchange via the existing retaliation path
  (a reeling peer stays a legal target — he is visibly mid-reaction,
  and the row lasts only ~500 ms).
- **disperse**: triggered when a side's duel budget is spent, the
  exchange has run 16 s (a backstop — the budget normally ends the
  episode first), or the peer view went null and STAYED null
  for ~1 s (single-tick nulls happen — a hit row, surface churn —
  and must not abort a live duel). Walk to a spot on the far side
  from the peer's last position (`x ± (150–350 px)`, clamped to
  margins), then return to normal picks. A 6–10 s re-seek cooldown
  runs after dispersing so the desktop breathes between scraps;
  during cooldown the gnome shovels/strolls as today and reports
  `openToDuel() === false` so others don't seek him.

**Duel accounting** (builder check: retargeting made "per duel"
undefined). A duel is one *episode*: from the first eligibility
transition (seek or exchange entry) until a disperse trigger.
Retargets and range wobbles continue the episode and never re-grant
the budget — the grant fires only at episode start. Counters are
separate from the whim system: `_duelThrowsLeft` starts at 4, and
all releases during a duel (including retaliations) draw from it and
count toward a 6-per-episode cap. Outside duels the existing whim
machinery survives untouched — `_throwsLeft` 2 per visit,
`THROW_CAP` 3, retaliator grant — so the tests pinning it keep
holding.

**Visit countdown**: while in seek or exchange, the `_loopsLeft`
countdown is suspended (a duel must not end the visit mid-fight);
`world.active` still interrupts at the boundary. Dispersing resumes
the countdown with whatever budget remained.

**Duel budget vs. dry ground**: a release that digs 0 (dry patch)
doesn't spend budget — unchanged from today.

### 2. Arrival spread + pair formation (layer, gnomeLayer.js)

- **Damped pile bias**: candidate weight becomes
  `1 + min(4, snow / 40)` (pure helper `landingWeight(snow)` exported
  from gnomeBrain.js, unit-tested): a dry surface keeps weight 1, a
  heavy pile caps at 5× — pile-heavy surfaces stay favored but a dry
  window still receives arrivals.
- **Pair formation**: while snowing and a grounded gnome exists on
  the monitor, surfaces hosting one get a strong bonus (weight +8
  per hosted gnome, after damping) and the drop x biases near that
  gnome's x (±200 px, clamped). This is what makes peers exist
  within range at all. Both computations are glue-side; only
  `landingWeight` is pure (the bonus is simple arithmetic).

### 3. Shake-off tuning (brain constants)

- `DISLODGE_V`: 1200 → 1800 px/s. `DISLODGE_MS`: 250 → 500 ms.
  With peak-hold across 8 fps ticks, 500 ms means ~4 consecutive
  violent ticks — a deliberate shake, not a drag.
- `HANGON_V`/`HANGON_RELEASE_V` unchanged: the pose still shows on
  brisk movement (that is its job); only tearing loose gets harder.

### 4. Hang-on scale (packer, tools/pack-gnome-sheets.py)

`SHEET_SCALE` gains per-row granularity: sheet `-2` splits into
row 0 (parachute, 1.0) and row 1 (hang-on, per-personality measured
values: 1.15, 1.26, 1.29, 1.24, 1.39, 1.35). The packer divides
hang-on frames by their row's factor before packing; re-pack all six
personalities; the runtime and ACTIONS indices are untouched. The
packed-frame IHDR cross-check in testGnomePacks revalidates the new
packed dimensions automatically.

### 5. Tests

- Brain: eligibility gate; seek walks toward a far same-surface peer;
  cross-surface peer → not a partner even if offered (brain filter,
  plus glue contract: same surface only, syntax-gated); exchange
  faces the peer, keeps the minimum separation, shows one windup
  per ball (no mime loops, pacing between throws), releases on cadence,
  spends the duel budget,
  retaliations draw from it; a `reeling` peer keeps the duel alive
  and stays aimable; single-tick peer null does not disperse,
  sustained (~1 s) null does; disperse walks away and the re-seek
  cooldown holds with `openToDuel() === false`; episode accounting:
  retarget/range-wobble does not re-grant, 6-cap enforced; countdown
  suspension during seek/exchange and resumption after;
  `world.active` interrupts a duel; peer null (alone / rain / dry
  ground / no art) → today's behavior.
- `landingWeight`: floor at snow 0, cap at heavy piles, monotone.
- Dislodge: 1600 px/s for 500 ms holds on; 1800+ for 500 ms tears
  off; accumulated-peak behavior preserved.
- Packer: re-packed sheets keep row order and frame counts; hang-on
  frame heights shrink by the new factors (testGnomePacks IHDR
  cross-check covers file integrity; add a pinned-size check for one
  personality's hang-on frames).
- Glue (`_targetsFor`/peer view, arrival bias): syntax gates + live
  round, per project rule; reviewer checks duplicate names and
  declaration order.

## What is left to the implementer

- Exact seek speed (walk speed vs. a brisker "hurry" factor — I'd
  start at 1.5× and let the live round judge).
- Where the duel phase lives in `step()`'s switch (likely inside
  `acting`, with a small phase field, rather than new top-level
  states — the visit lifecycle machinery stays intact).
- Cooldown/duel constants are tunables; the values above are
  starting points for the live round, not contracts, except the
  dislodge thresholds and the scale factors, which are measured.
