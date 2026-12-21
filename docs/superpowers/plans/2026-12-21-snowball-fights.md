# Snowball Fights, Arrival Spread, Shake Tuning — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make snowball fights the default idle-time show (seek → exchange → disperse), spread parachute arrivals across surfaces, harden shake-off, and fix oversized hang-on sprites.

**Architecture:** Pure brain-side duel phases in `gnomeBrain.js` driven by a glue-fed `world.peer` view (same division as the existing `world.targets`); glue (`gnomeLayer.js`) only maps geometry and weights; packer gets per-row drawn-scale overrides. Brain speaks surface-local x / monitor-local y; ball flight, hits, and retaliation stay as they are.

**Tech Stack:** GJS (GNOME Shell 46 extension), Python 3 + Pillow for the sheet packer, plain ES modules with an injectable random for tests.

**Spec:** `docs/superpowers/specs/2026-12-21-snowball-fights-design.md` (the plan argues from the spec — read both).

## Global Constraints

- Pure modules (gnomeBrain.js, weather/*): no `gi://` imports, no `Math.random` — all randomness through the injected `random.next()`.
- Test gate: `gjs -m tests/runTests.js` from repo root, all pass, run **3×** per task; tests deterministic.
- Glue files (gnomeLayer.js, extension.js, prefs.js): unit tests do NOT cover them; gate is `gjs -m <file>` showing only gi ImportErrors. Reviewer must additionally check **duplicate method names** and **declaration order (TDZ)** in glue — both shipped as JS-legal-but-broken this cycle.
- ACTIONS indices 0–13 are fixed; no reindexing.
- No per-tick allocation on step paths: brains reuse `_out`; new per-gnome views reuse shared objects, cleared after the step that reads them.
- Sprite transitions and releases only on 8fps frame boundaries (`FRAME_MS`/`RELEASE_FRAME`).
- Commits: conventional, with a 2–3+ line body; NEVER any AI attribution/co-author line.
- `SHEET_SCALE`-style tables in the packer are the single source of drawn scale; the runtime divides nothing.

## Review Focus

1. **A connected hit must not end the duel.** The hit-face row makes the victim reeling (~500ms) and peer views can flicker null for a tick. Expected: reeling peers stay aimable, and only peer-null sustained ~1s disperses. Pinned by Task 5 tests (`reeling peer keeps the exchange alive`, `brief peer gap does not disperse`).
2. **User activity ends a duel instantly.** `world.active` during seek/exchange must produce `leaving` at the next boundary — the user never waits out a scrap. Pinned by Task 4 test `user activity interrupts a duel`.
3. **No sitting ducks.** A peer without ground snow or throw art must never be offered (glue filter), and a gnome on dry ground must never enter a duel even if a peer is fed to it. Pinned brain-side by Task 4 test `dry ground declines a duel`; glue side is Task 6's review checklist (not test-covered).
4. **A single fast flick must not dislodge.** Window speeds are peak-held across 8fps ticks, so one 2000px/s spike lasting 125ms must leave the gnome hanging on; only ≥1800px/s held 500ms tears him off. Pinned by Task 2 tests.
5. **Stale views and step-path allocations.** `world.peer` must follow `world.targets` lifetime (set before the step, nulled right after) and the peer object must be reused, not reallocated per tick. Not unit-testable (glue) — Task 6 review checklist; brain side keeps all duel state as pre-allocated fields (Task 4/5 review).

---

### Task 1: `landingWeight` — damped pile bias (pure)

**Files:**
- Modify: `src/creatures/gnomeBrain.js` (export near `pickLanding`)
- Test: `tests/testGnomeBrain.js`

**Interfaces:**
- Produces: `export function landingWeight(snow)` — `1 + Math.min(4, snow / 40)`; weight 1 at snow 0, monotonically non-decreasing, capped at 5 (snow ≥ 160). Task 6 consumes this for arrival candidate weights.

- [ ] **Step 1: Write the failing tests** (append to tests/testGnomeBrain.js, near the existing `pickLanding` tests)

```js
test('landingWeight damps the pile bias', () => {
    equal(landingWeight(0), 1, 'dry floor');
    equal(landingWeight(40), 2, 'light pile doubles the odds');
    equal(landingWeight(80), 3, 'grows with the pile');
    equal(landingWeight(160), 5, 'caps at 5x');
    equal(landingWeight(10000), 5, 'a huge pile still caps at 5x');
    ok(landingWeight(200) >= landingWeight(199), 'monotone');
});
```

Import `landingWeight` in the test file's existing import from `../src/creatures/gnomeBrain.js`.

- [ ] **Step 2: Run to verify RED**

Run: `gjs -m tests/runTests.js 2>&1 | grep -E "FAIL|PASS [0-9]"`
Expected: FAIL — landingWeight is not exported.

- [ ] **Step 3: Implement `landingWeight(snow)` in src/creatures/gnomeBrain.js**

Place it beside `pickLanding` with a comment: raw pile mass made dry windows weight 1 against piled surfaces in the hundreds, so they almost never won an arrival (live-round finding); weight is damped to a 5× cap. Guard non-finite/negative input to `1` via `Number.isFinite(snow) && snow > 0 ? ... : 1`.

- [ ] **Step 4: Run to verify GREEN, 3×**

Run: `gjs -m tests/runTests.js 2>&1 | tail -1` (three times)
Expected: PASS, count up by 1 each run vs. baseline, three consecutive identical PASS lines.

- [ ] **Step 5: Commit**

```bash
git add src/creatures/gnomeBrain.js tests/testGnomeBrain.js
git commit -m "feat(creatures): damp parachute landing pile bias

Arrival candidates were weighted by raw pile mass, so a dry
window at weight 1 essentially never won against a piled
surface weighing hundreds. landingWeight caps the snow bonus
at 5x so dry windows still receive parachute visits."
```

---

### Task 2: Harder dislodge thresholds

**Files:**
- Modify: `src/creatures/gnomeBrain.js` (constants near `HANGON_V`)
- Test: `tests/testGnomeBrain.js` (existing dislodge test)

**Interfaces:**
- Produces: `DISLODGE_V = 1800` (was 1200), `DISLODGE_MS = 500` (was 250). Pure constants; peak-hold behavior in the glue is unchanged.

- [ ] **Step 1: Update the existing test and add the flick test** (replace the body of `test('violent sustained shake dislodges the gnome', ...)`)

Keep the window ground, construction, and the post-dislodge leaving assertions as they are. Change the shake steps to `surfaceVelocity: 1900` for four 125ms ticks (500ms sustained), asserting `g._state === 'falling'` after the fourth. Add a companion test:

```js
test('a single fast flick never dislodges', () => {
    // Peak-held speeds make one flick register at full peak;
    // only a sustained violent shake tears him off.
    const winGround = { kind: 'window', width: 1000,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0 };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true,
        surfaceVelocity: 2000 }); // one violent tick
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true }); // calm again
    ok(g._state !== 'falling', `still on the window (state=${g._state})`);
});
```

- [ ] **Step 2: Run to verify RED**

Run: `gjs -m tests/runTests.js 2>&1 | grep -E "FAIL|PASS [0-9]"`
Expected: FAIL — the updated dislodge test (1900 needs the new threshold) and/or the flick test (old thresholds dislodge on it).

- [ ] **Step 3: Change the constants in src/creatures/gnomeBrain.js**

`DISLODGE_V` 1200 → 1800, `DISLODGE_MS` 250 → 500. Update the comment block above them: with peak-hold across 8fps ticks, 500ms is ~4 consecutive violent ticks — a deliberate shake, not a drag; the hang-on pose itself (HANGON_V/HANGON_RELEASE_V) is unchanged.

- [ ] **Step 4: Run to verify GREEN, 3×**

Run: `gjs -m tests/runTests.js 2>&1 | tail -1` (three times)
Expected: PASS, three identical lines, net +1 test vs. Task 1's count.

- [ ] **Step 5: Commit**

```bash
git add src/creatures/gnomeBrain.js tests/testGnomeBrain.js
git commit -m "feat(creatures): require a sustained violent shake to dislodge

Window speeds are peak-held between the 8fps gnome ticks, so a
brisk drag or single flick hit the old 1200px/s threshold at
full peak and tore the gnome off. Dislodge now needs 1800px/s
held for 500ms; the hang-on pose still shows on brisk movement."
```

---

### Task 3: Per-row packer scale — fix oversized hang-on

**Files:**
- Modify: `tools/pack-gnome-sheets.py` (scale lookup in the rescale loop)
- Regenerate: `gnomes/packed/gnome{1..6}.{png,json}` (committed artifacts)
- Test: `tests/testGnomePacks.js`

**Interfaces:**
- Produces: hang-on frames packed at true walk scale for all six personalities; packed file format, row order, and ACTIONS indices unchanged; the runtime (`gnomeLayer.js`) is untouched.

**Measured facts (hat-brim width vs walk row, Dec 21 2026):** the hang-on row of sheet `-2` is drawn oversized per personality: gnome1 1.15, gnome2 1.26, gnome3 1.29, gnome4 1.24, gnome5 1.39, gnome6 1.35. Sheet `-2`'s parachute row is 1.0 and stays 1.0.

- [ ] **Step 1: Write the failing pinned-size test** (append to tests/testGnomePacks.js)

```js
test('hang-on frames are packed at walk scale', () => {
    // The hang-on row of sheet -2 is drawn oversized (measured
    // 1.15x for gnome1); the packer must divide it out. Pinned to
    // the delivered Dec 2026 art - re-measure on re-delivery.
    const pk = readPack(1);
    if (!pk)
        return;
    const row = pk.rows.indexOf(5);
    ok(row >= 0, 'gnome1 has the hang-on row');
    const expect = [[204, 259], [273, 245], [296, 225], [339, 214]];
    for (let f = 0; f < 4; f++) {
        const fr = pk.frames[row * 4 + f];
        equal(fr.w, expect[f][0], `hang-on frame ${f} width`);
        equal(fr.h, expect[f][1], `hang-on frame ${f} height`);
    }
});
```

(`readPack` and the pack-reading helpers already exist in that file — reuse them as the neighboring tests do.)

- [ ] **Step 2: Run to verify RED**

Run: `gjs -m tests/runTests.js 2>&1 | grep -E "FAIL|PASS [0-9]"`
Expected: FAIL — current packed hang-on frames are the unscaled source sizes (235×298 etc.).

- [ ] **Step 3: Add per-row scale overrides to tools/pack-gnome-sheets.py**

Add a table next to `SHEET_SCALE`:

```python
# Per-row drawn-scale overrides: (suffix, source row) -> factor per
# personality (gnome1..gnome6). Rows absent here use the sheet-wide
# SHEET_SCALE. Measured Dec 21 2026: the -2 hang-on row is drawn
# oversized while its parachute row is true scale.
ROW_SCALE = {
    ("-2", 1): [1.15, 1.26, 1.29, 1.24, 1.39, 1.35],
}
```

In the rescale loop, replace `s = 1.0 / SHEET_SCALE[suffix][p - 1]` with a lookup that prefers `ROW_SCALE.get((suffix, src_row))` over `SHEET_SCALE[suffix]` (both indexed `[p - 1]`); everything else in the loop is unchanged.

- [ ] **Step 4: Regenerate the packs and verify GREEN, 3×**

Run: `python3 tools/pack-gnome-sheets.py` then `gjs -m tests/runTests.js 2>&1 | tail -1` (three times)
Expected: packer reports six personalities packed with no warnings; PASS three identical lines (the existing IHDR cross-check revalidates the new PNGs automatically), net +1 test.

- [ ] **Step 5: Commit**

```bash
git add tools/pack-gnome-sheets.py gnomes/packed tests/testGnomePacks.js
git commit -m "fix(art): pack hang-on frames at measured walk scale

The hang-on row of the -2 sheet is drawn 1.15-1.39x walk size
depending on personality, so the pose rendered larger than the
walking gnome. The packer now supports per-row scale overrides
and divides the hang-on row by the measured factors before
packing; the runtime is untouched."
```

---

### Task 4: Brain duel core — eligibility, seek, disperse, `openToDuel`

**Files:**
- Modify: `src/creatures/gnomeBrain.js`
- Test: `tests/testGnomeBrain.js`

**Interfaces:**
- Consumes: `world.peer` — an object or null/undefined, fields `{x, y, destX, sameSurface, reeling}`: `x` is **this gnome's surface-local** x of the nearest eligible peer, `y` monitor-local feet y, `destX` surface-local heading, `sameSurface` boolean, `reeling` boolean (peer mid hit-face row). Task 6 builds it; until then tests feed it directly.
- Produces (Task 5 and Task 6 rely on these exact names):
  - `export const THROW_RANGE_PX` — promoted from module-local to export (same value 400).
  - Public getter `openToDuel()` → boolean: false while this gnome is dispersing or in re-seek cooldown.
  - Brain state fields: `_duelPhase` (`0` | `'seek'` | `'exchange'` | `'disperse'`), `_duelThrowsLeft` (granted 4 at episode start), `_duelThrowsUsed` (cap 6), `_duelMs`, `_throwCooldownMs`, `_peerNullMs`, `_lastPeerX`, `_reseekCooldownMs`.
  - Constants: `DUEL_BUDGET = 4`, `DUEL_CAP = 6`, `DUEL_STANDOFF_PX = 250` (seek ends inside this), `DUEL_MAX_MS = 12000`, `PEER_NULL_DISPERSE_MS = 1000`, `RESEEK_MIN_MS = 6000`, `RESEEK_SPREAD_MS = 4000`, `SEEK_SPEED = 1.5` (walk-speed multiplier), `DISPERSE_MIN_PX = 150`, `DISPERSE_SPREAD_PX = 200`.

**Behavior pinned by this task:**
- Eligibility (checked each tick, all must hold): state `acting`, `world.peer` non-null, `!world.active`, `world.snowing`, `this._groundHasSnow()`, throw art available (`_hasAction(12)`), `_reseekCooldownMs <= 0`, `_duelPhase === 0`. A gnome already in a duel continues per the phase rules below (eligibility is only the *entry* gate; peer loss is handled by `_peerNullMs`, not by re-checking entry).
- Episode start grant: `_duelThrowsLeft = 4`, `_duelThrowsUsed = 0`, `_duelMs = 0`, `_peerNullMs = 0`. Phase: `'exchange'` if `|peer.x - _x| <= THROW_RANGE_PX`, else `'seek'` (only a same-surface peer can be out of range — the glue never offers an out-of-range cross-surface peer; treat a violated contract as no peer).
- Seek: act row 0 (walk), `_spot` re-aimed at `peer.x` every tick, walking at `_speed * SEEK_SPEED`; transition to `'exchange'` when `|peer.x - _x| <= DUEL_STANDOFF_PX` (Task 5 implements the exchange itself; entering it here only sets the phase and the initial cooldown `500 + rnd*1000`).
- Disperse triggers from seek or exchange: `_duelThrowsLeft <= 0` (budget spent), `_duelMs >= DUEL_MAX_MS` (only accumulates during exchange), or `_peerNullMs >= PEER_NULL_DISPERSE_MS` (peer null/absent sustained; a single null tick just accumulates and resets when the peer returns). Disperse: record `_lastPeerX` continuously while the peer is visible; target `_x ± (DISPERSE_MIN_PX + rnd*DISPERSE_SPREAD_PX)` **away** from the peer (sign of `_x - _lastPeerX`, fallback `-_facing` when equal), clamped to `[MARGIN, width - MARGIN]`; act row 0, walk at `_speed`. On arrival: `_duelPhase = 0`, `_reseekCooldownMs = RESEEK_MIN_MS + rnd * RESEEK_SPREAD_MS`.
- Countdown suspension: while `_duelPhase` is `'seek'` or `'exchange'`, the acting case's loop-boundary block skips both the `_loopsLeft` decrement and the action re-pick (the phase owns the action). Disperse resumes the countdown with the budget that remained.
- Interruptions: `world.active` at a boundary → `leaving` (existing check must still fire first — duel state resets to 0 in the leaving/gone transitions); hang-on suspends everything as today; `hitBy`/`detached`/`setGround` behave as today.
- `openToDuel()` returns `_duelPhase !== 'disperse' && _reseekCooldownMs <= 0`.
- All duel state is pre-allocated in the constructor (fields + cooldown decay in the duel block); no allocations in `step()`.

- [ ] **Step 1: Write the failing tests** (append to tests/testGnomeBrain.js)

Use the existing `fakeGround` helper (it reports `totalSnow() === 100`, satisfying `_groundHasSnow`) and world literals extended with `peer`. Sketch the key tests; assert on internals as the neighboring tests do (`g._duelPhase`, `g._duelThrowsLeft`):

```js
// 'a snowing gnome seeks a far same-surface peer': acting gnome
// (arrive first: seqRandom(0.5) spot at start, action pick 0.9 →
// shovel), then feed peer {x: 900, y: 0, destX: 900, sameSurface:
// true, reeling: false} with snowing worlds; assert _duelPhase ===
// 'seek', action walk, x advances toward 900 at 1.5x speed, and
// _duelThrowsLeft === 4 after the first step.

// 'seek enters the exchange inside standoff range': same setup,
// peer x 300 from the gnome; assert _duelPhase === 'exchange' and
// _throwCooldownMs in [500, 1500) with random 0.

// 'dry ground declines a duel': bareGround (totalSnow 0), peer
// offered; assert _duelPhase === 0 and action stays shovel.

// 'no peer, no duel': today's behavior; a solo snowing gnome
// shovels; _duelPhase stays 0.

// 'peer loss must be sustained to disperse': in seek, feed one
// step with peer absent (125ms), then the peer back; assert still
// 'seek' (_peerNullMs reset). Then feed 8 consecutive absent
// steps (1000ms); assert 'disperse' and x moving away from
// _lastPeerX.

// 'disperse ends in a re-seek cooldown': step until the disperse
// target is reached; assert _duelPhase === 0, _reseekCooldownMs >
// 0, and g.openToDuel() === false; step past the cooldown; assert
// g.openToDuel() === true.

// 'user activity interrupts a duel': in seek, feed a world with
// active: true across a boundary; assert _state === 'leaving'.

// 'the visit countdown is suspended during a duel': in seek, note
// _loopsLeft, cross several frame boundaries; assert _loopsLeft
// unchanged. After disperse completes, boundaries decrement it
// again.
```

- [ ] **Step 2: Run to verify RED**

Run: `gjs -m tests/runTests.js 2>&1 | grep -E "FAIL|PASS [0-9]"`
Expected: FAIL — `openToDuel` is not a function, `_duelPhase` undefined.

- [ ] **Step 3: Implement in src/creatures/gnomeBrain.js**

Constructor: initialize the ten duel fields (`_duelPhase = 0`, counters/cooldowns 0, `_lastPeerX = 0`). Export `THROW_RANGE_PX`. Add the constants. In `step()`'s `acting` case: run a `_updateDuel(dtMs, world)` helper *after* the existing `world.active` boundary check and *before* the action-specific blocks — it owns phase transitions, peer bookkeeping (`_peerNullMs`/`_lastPeerX`), cooldown decay, action/spot/facing assignment for seek and disperse, and sets a suspend flag the boundary block reads. Keep the helper allocation-free (scalars only). Reset `_duelPhase = 0` in the `leaving`/`gone` transition points.

- [ ] **Step 4: Run to verify GREEN, 3×**

Run: `gjs -m tests/runTests.js 2>&1 | tail -1` (three times)
Expected: PASS, three identical lines, net +8 tests.

- [ ] **Step 5: Commit**

```bash
git add src/creatures/gnomeBrain.js tests/testGnomeBrain.js
git commit -m "feat(creatures): gnome brains seek out duel partners

Fights almost never happened: a visit is one action stint, so
the throw budget was unusable and peers were rarely within
range. The brain now runs a duel episode - seek a far
same-surface peer at a hurry, exchange inside standoff range,
disperse away when the budget dies or the peer is lost for a
sustained second - with the visit countdown suspended while it
runs and a re-seek cooldown after. openToDuel reports candidacy
so the glue never offers a dispersing gnome as a partner."
```

---

### Task 5: Brain duel exchange — face-off, cadence, budget, reeling peers

**Files:**
- Modify: `src/creatures/gnomeBrain.js`
- Test: `tests/testGnomeBrain.js`

**Interfaces:**
- Consumes: Task 4's fields/constants and the `world.peer` contract; existing `_releaseThrow`, `RELEASE_FRAME`, `_retaliateIfWilling`, `hitBy`.
- Produces: exchange-phase behavior Task 6's live round observes; no new exports.

**Behavior pinned by this task:**
- Exchange (phase `'exchange'`): no walking; face the peer each tick — `_facing = Math.sign(peer.x - _x) || _facing` — unless `_hitActive` (the hit row owns the sprite and its facing). Action stays `snowball-throw`; `_duelMs += dtMs`.
- Release gating: the acting case's throw branch fires `boundary && _frame === RELEASE_FRAME && !_releasedThisLoop` as today, but during an exchange requires `_throwCooldownMs <= 0 && _duelThrowsLeft > 0` instead of `_throwsLeft > 0`. `_releaseThrow` decrements `_duelThrowsLeft`/`_duelThrowsUsed` (and skips `_throwsLeft`/`_throwsUsed`) when `_duelPhase === 'exchange'`; a successful duel release (dug mass > 0) sets `_throwCooldownMs = 1500 + rnd*1000`. `_releasedThisLoop` resets whenever `_frame !== RELEASE_FRAME` during an exchange (the suspended boundary block no longer does it). A dry dig spends nothing, as today.
- Retaliation during an exchange: `_retaliateIfWilling` draws from the duel budget — no whim grant, no `_throwsLeft` touch; decline when `_duelThrowsLeft <= 0 || _duelThrowsUsed >= DUEL_CAP`. Outside duels the whim machinery (2/visit, `THROW_CAP` 3, retaliator grant) is byte-for-byte unchanged — the existing tests pinning it must keep passing unedited.
- Reeling peers: `peer.reeling` changes nothing structurally — the victim stays a legal aim target and the duel continues; his own throwing resumes when the hit row ends (existing `_hitActive` machinery).
- Peer tracking during the exchange: `_lastPeerX` updates every tick the peer is visible; `_peerNullMs` accumulates on absent ticks and resets on return; sustained null disperses (Task 4). Range wobble: peer beyond `THROW_RANGE_PX` with `sameSurface` → back to `'seek'`; beyond range cross-surface → the glue stops offering → sustained null → disperse.
- Episode identity: a range wobble or peer swap never re-grants `_duelThrowsLeft`; only disperse → cooldown → fresh eligibility starts a new episode.

- [ ] **Step 1: Write the failing tests** (append to tests/testGnomeBrain.js)

```js
// 'the exchange faces the peer and throws on cadence': drive an
// acting gnome into exchange (peer within DUEL_STANDOFF_PX);
// assert facing flips to the peer's side, action snowball-throw,
// and that a release (state.throwMass > 0) happens no earlier
// than the initial cooldown (500ms with random 0) and only on a
// boundary whose frame is RELEASE_FRAME; assert _duelThrowsLeft
// dropped by 1 and _duelThrowsUsed rose by 1.

// 'the second release waits out the cooldown': with random 0 the
// post-release cooldown is 1500ms; step through frames and assert
// exactly one release inside any 1500ms window and a second one
// only after it.

// 'a reeling peer keeps the exchange alive': in exchange, feed
// peer {reeling: true}; assert _duelPhase stays 'exchange' and
// releases continue.

// 'a brief peer gap does not disperse': covered in Task 4 for
// seek; repeat inside the exchange with reeling flickers — one or
// two absent ticks, then the peer back; assert still 'exchange'.

// 'a spent duel budget disperses': grant, then drive releases
// (random 0) until _duelThrowsLeft === 0; assert 'disperse'.

// 'retaliation inside a duel draws from the duel budget': in
// exchange with 2 balls spent, call g.hitBy(peerX); step past the
// hit row; assert a retaliator release decrements _duelThrowsLeft
// (not _throwsLeft) and that whim counters are untouched.

// 'whim throws survive outside duels': solo snowing gnome, no
// peer; existing behavior — a throw stint spends _throwsLeft;
// assert _duelThrowsLeft stays 4's default (0-phase, untouched).
```

- [ ] **Step 2: Run to verify RED**

Run: `gjs -m tests/runTests.js 2>&1 | grep -E "FAIL|PASS [0-9]"`
Expected: FAIL — exchange phases don't throw yet; cadence/budget assertions fail.

- [ ] **Step 3: Implement in src/creatures/gnomeBrain.js**

Extend `_updateDuel` (exchange maintenance: facing, `_duelMs`, null tracking, wobble transitions, `_releasedThisLoop` reset) and the acting case's throw branch and `_releaseThrow`/`_retaliateIfWilling` per the pinned behavior above. No new fields; no allocations.

- [ ] **Step 4: Run to verify GREEN, 3×**

Run: `gjs -m tests/runTests.js 2>&1 | tail -1` (three times)
Expected: PASS, three identical lines, net +7 tests vs. Task 4; the pre-existing whim/retaliation tests pass unedited.

- [ ] **Step 5: Commit**

```bash
git add src/creatures/gnomeBrain.js tests/testGnomeBrain.js
git commit -m "feat(creatures): duel exchange with throw cadence and budget

The exchange stops the gnome, faces the peer, and releases on
the throw row's release frame gated by a 1.5-2.5s cooldown so
the two sides desync. Balls draw from a per-episode budget of
four (six with retaliations); a connected hit leaves the victim
reeling but aimable, and a peer view gone null must stay gone
for a full second before the duel disperses. Whim throws keep
their old counters outside duels."
```

---

### Task 6: Glue — peer view, arrival spread, pair formation

**Files:**
- Modify: `src/creatures/gnomeLayer.js` (`_peerFor` next to `_targetsFor`; `_spawnArrival`; the step loop; imports)
- Modify: `README.md` (one behavior line)
- No unit tests (glue): gate is syntax + suite + review checklist.

**Interfaces:**
- Consumes: `openToDuel()`, `landingWeight(snow)`, `THROW_RANGE_PX` (all produced by Tasks 1/4); the `world.peer` field contract `{x, y, destX, sameSurface, reeling}` from Task 4.
- Produces: the live behavior; nothing downstream consumes new glue exports.

**Pinned behavior:**
- `_peerFor(g)` (reused single object `this._peer`, mirrors `_targetsFor`): returns null unless `g` is grounded (`entering`/`acting`/`stepOff`), not hanging, has throw art in `this._avail[personality]`, and its ground's profile `totalSnow() > 0`. Candidates: other gnomes on the same monitor, visible, grounded, not hanging, `brain.openToDuel()`, peer ground `totalSnow() > 0`, throw art in `_avail`, and **reachable**: same surface id (any distance) or within `THROW_RANGE_PX` in monitor coordinates. Nearest by monitor-x distance wins. Fields mapped exactly like `_targetsFor`: `x = peer.originX + peer.state.x - g.originX` (thrower-surface-local), `y = peer.state.y` (monitor-local feet), `destX = peer.originX + peer.brain.destinationX() - g.originX`, `sameSurface = peer.id === g.id`, `reeling = !!peer.brain._hitActive`.
- Step loop: `world.peer = this._peerFor(g);` before `brain.step(...)`, `world.peer = null;` right after — the same lifetime discipline as `world.targets` (review-focus item 5).
- `_spawnArrival`: candidate weight becomes `landingWeight(snow)`; while `world.snowing`, add `+8` per gnome already grounded on that surface (from `this._gnomes`, grounded states, matching `id` and monitor); when a surface hosts gnomes, bias `dropX` to the first hosted gnome's surface-local x ± 200px (clamped to `[lo, hi]`) instead of the pile-peak bias.
- README: update the creature behavior sentence to say gnomes seek each other out for snowball fights when the ground is snowy.

- [ ] **Step 1: Implement the glue changes in src/creatures/gnomeLayer.js**

Per the pinned behavior above. Import `landingWeight` and `THROW_RANGE_PX` from gnomeBrain.js alongside the existing imports (extend the existing import statement — do not add a duplicate import of the module).

- [ ] **Step 2: Review checklist (project rule for glue)**

Read the full diff of gnomeLayer.js and confirm: no duplicate method names anywhere in the class (the `_spinRow` bug class); no use-before-declaration (the TDZ bug class — `_peerFor` and any new fields declared before first use in the constructor/tick order); `world.peer` nulled after every step call; `_peerFor` returns the reused object or null and allocates nothing per tick; `world.targets` and `world.surfaceVelocity` lifetimes unchanged.

- [ ] **Step 3: Syntax gates + full suite, 3×**

Run: `gjs -m src/creatures/gnomeLayer.js 2>&1 | head -2` and `gjs -m extension.js 2>&1 | head -2` and `gjs -m prefs.js 2>&1 | head -2` — expected: only gi ImportErrors (`Clutter`, `main.js`, `prefs.js` resource errors). Then `gjs -m tests/runTests.js 2>&1 | tail -1` three times — PASS, three identical lines, count unchanged from Task 5.

- [ ] **Step 4: Commit**

```bash
git add src/creatures/gnomeLayer.js README.md
git commit -m "feat(creatures): wire the peer view and pair-forming arrivals

The layer feeds each fight-capable gnome the nearest duel-ready
peer - same surface or within throw range, never a dispersing
or snowless gnome - with the same set-before/null-after
lifetime as throw targets. Arrivals weight surfaces with the
damped pile bias, bonus surfaces that already host a gnome, and
drop parachuters within 200px of him so pairs actually form."
```

---

## Final verification (after Task 6)

- [ ] Full suite 3× (`gjs -m tests/runTests.js`) — identical PASS lines.
- [ ] Glue gates on gnomeLayer.js / extension.js / prefs.js — only gi ImportErrors.
- [ ] `git status` clean; every task has exactly one commit; no AI attribution lines anywhere (`git log --format=%B -6` check).
- [ ] Hand off for the user live round (Wayland: logout/login to reload the extension), watching specifically for: fights forming and connecting hits, arrivals still landing on dry windows, drag-resilient hang-on, hang-on sprite size vs walk.
