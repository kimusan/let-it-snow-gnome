// Pure module: no gi:// imports, runs under plain gjs.
// The gnome "brain": a small state machine driving one gnome's
// panel visit. All decisions go through the injectable random so
// tests are deterministic.

// Sprite rows on the sheet: index = row. v1.4 extends the table to
// 14 actions; shipped indices 0-5 keep their meanings (review C1:
// the glue indexes its texture table with these values).
export const ACTIONS = ['walk', 'shovel', 'umbrella', 'sleep',
    'parachute', 'hang-on', 'sunglasses-walk', 'umbrella-walk',
    'wind-walk', 'hat-sequence', 'kite', 'inside-out',
    'snowball-throw', 'hit-face'];

// Actions only some personalities have art for: index -> allowed
// personalities. Everything else is all-personalities.
const PERSONALITY_ONLY = {
    [ACTIONS.indexOf('wind-walk')]: [1],        // Moss
    [ACTIONS.indexOf('inside-out')]: [2, 3],    // Brum, Tova
    [ACTIONS.indexOf('hat-sequence')]: [0, 4],  // Pip, Freja
    [ACTIONS.indexOf('kite')]: [5],             // Nils
};

const ACTION_FPS = 8; // sprite frames per second
const FRAME_MS = 1000 / ACTION_FPS;
const FRAMES_PER_LOOP = 4;
// How far off-screen a gnome starts and must reach to be gone,
// and how far from the panel edges acting spots are chosen.
// Exported: the glue uses it for arrival start positions.
export const MARGIN = 80;
// Digging: mass units removed per ms, dump distance in front of
// the gnome, footprint half-width, toss cadence and share.
const DIG_RATE_MS = 0.02;
const DIG_HALF_W = 12;
const DUMP_DIST = 34;
const TOSS_EVERY_MS = 1500;
const TOSS_SHARE = 0.15;
// Relocation: spot under him is cleared below this height; a new
// spot needs at least this much snow, searched within this range.
const CLEARED_H = 1;
const SNOWY_SPOT_H = 3;
const RELOCATE_RANGE = 200;
// Feet follow the pile surface, clamped so a walk over a ridge
// reads as walking, not teleporting.
export const FEET_MAX_STEP_PX = 20;

// Parachute descent (px/s) and sway amplitude/period.
const DESCENT_PX_PER_SEC = 140;
const SWAY_AMPLITUDE_PX = 18;
const SWAY_RATE = 1.6;
// Hang-on: pose shows from this window speed, releases below
// this (hysteresis); dislodge above this speed held this long.
// With peak-hold across the 8fps gnome ticks, 500ms is ~4
// consecutive violent ticks - a deliberate shake, not a drag;
// the pose itself still shows on brisk movement.
const HANGON_V = 400;
const HANGON_RELEASE_V = 300;
const DISLODGE_V = 1800;
const DISLODGE_MS = 500;
// v1.4: walk variants key on the weather bundle. A "windy day"
// starts at this strength; rain outranks windy, sunny comes last.
const WINDY_STRENGTH = 0.4;
// Hat event: a gust is this many px/s over the smoothed base.
// The base is an EWMA over every step's wind speed so a steady
// breeze never reads as a gust; alpha per step.
const GUST_SPIKE_PX = 150;
const WIND_BASE_ALPHA = 0.15;
// Splice loop counts (2-3 kite, 1-2 inside-out, 1-2 hat) and the
// chance per frame boundary while entering.
const SPLICE_CHANCE = 0.15;
const spliceLoops = {
    [ACTIONS.indexOf('kite')]: r => 2 + Math.floor(r * 2),
    [ACTIONS.indexOf('inside-out')]: r => 1 + Math.floor(r * 2),
};
const hatLoops = r => 1 + Math.floor(r * 2);
// Snowball throws: range cap, ball mass dug from the ground,
// release frame (third of the throw row), share of snowy-ground
// action picks, and the whim chance to lob one anyway.
export const THROW_RANGE_PX = 400;
const BALL_MASS = 6;
const RELEASE_FRAME = 2;
const THROW_PICK_P = 0.25;

const JOY_WHIM_P = 0.3;
const THROW_FPS_DIV = 500; // flight-time scale: T = dx / 500
const THROW_T_MIN = 0.6;
const THROW_T_MAX = 1.0;
const THROW_HAND_H = 40; // release height above the feet
const JOY_VX = [150, 250];
const JOY_VY = [-350, -250];
// Hit reaction: one loop of the hit-face row, facing the thrower,
// then a retaliation roll (high but not certain - sometimes he
// just takes it, which is funnier).
const RETALIATE_P = 0.75;
// Visit cap: two own throws plus at most one retaliator grant.
const THROW_CAP = 3;
// v1.4 duels: when two fight-capable gnomes are out in snowing
// weather, they seek each other and exchange snowballs. An
// episode runs from eligibility to a disperse trigger; the
// re-seek cooldown spaces scraps so the desktop breathes.
const DUEL_BUDGET = 4; // own balls per episode
const DUEL_CAP = 6; // per-episode cap including retaliations
const DUEL_STANDOFF_PX = 250; // seek ends inside this distance
const DUEL_MIN_GAP_PX = 150; // exchange backs off when closer
const DUEL_MAX_MS = 16000; // exchange deadline: a backstop - the
// budget normally ends the episode first, and the pacing walk
// between throws (one windup per ball) needs the extra room.
const PEER_NULL_DISPERSE_MS = 1000; // sustained peer loss
const RESEEK_MIN_MS = 6000;
const RESEEK_SPREAD_MS = 4000;
const SEEK_SPEED = 1.5; // hurry factor toward the peer
const DISPERSE_MIN_PX = 150;
const DISPERSE_SPREAD_PX = 200;

import { solveThrow } from './snowball.js';

// Acting picks that are strolls (walking rows): the gnome keeps
// moving between fresh spots instead of settling. Rain acting and
// bare-ground snowing are strolls; sunny mixes parasol rows with
// a sunglasses stroll (user ruling, v1.4: the main-sheet umbrella
// + sleep rows are a garden parasol for sunny days, not rain
// gear).
const STROLL_ACTIONS = new Set(['walk', 'sunglasses-walk',
    'umbrella-walk', 'wind-walk'].map(n => ACTIONS.indexOf(n)));

function pickAction(world, groundHasSnow, random, canThrow,
    strollAction) {
    // Snow on the ground: real work - a throw (needs the row AND
    // a ball left in the budget; a spent gnome must not mime a
    // windup that releases nothing) or the shovel.
    if (world.snowing && groundHasSnow) {
        if (canThrow && random.next() < THROW_PICK_P)
            return ACTIONS.indexOf('snowball-throw');
        return ACTIONS.indexOf('shovel');
    }
    // Snowing skies over bare ground: no mime-digging and no
    // parasol while it snows - stroll and wait for the sky (the
    // maximized-window observation).
    if (world.snowing)
        return strollAction;
    // Rain: stroll under the umbrella.
    const rain = world.rain !== undefined ? world.rain : true;
    if (rain)
        return strollAction;
    // Sun: parasol unfold, nap in the shade, or sunglasses at
    // times.
    if (world.sunny) {
        const r = random.next();
        if (r < 0.5)
            return ACTIONS.indexOf('umbrella');
        if (r < 0.8)
            return ACTIONS.indexOf('sleep');
        return strollAction;
    }
    return strollAction;
}

function pickLoops(action, random) {
    if (action === ACTIONS.indexOf('shovel'))
        // Live-round tuning: a dig deserves a proper work stint
        // (2-3.5s) instead of the blink of the other actions.
        return 4 + Math.floor(random.next() * 4);
    if (action === ACTIONS.indexOf('snowball-throw'))
        return 1; // one windup, one release
    if (STROLL_ACTIONS.has(action))
        // A stroll spans several spots before the visit ends.
        return 4 + Math.floor(random.next() * 4);
    return 1 + Math.floor(random.next() * 3);
}

/**
 * Snow-biased landing choice over injected candidates
 * ({id, weight}): weight 1 is the dry-day floor, so a snowless
 * desktop still spreads arrivals uniformly. Pure: the glue
 * builds candidates from the surface snapshot, tests pin the
 * weighting.
 */
export function pickLanding(candidates, random) {
    let total = 0;
    for (const c of candidates)
        total += c.weight;
    if (total <= 0)
        return null;
    let r = random.next() * total;
    for (const c of candidates) {
        r -= c.weight;
        if (r < 0)
            return c;
    }
    return candidates[candidates.length - 1];
}

/**
 * Arrival weight for a surface carrying `snow` mass: raw pile mass
 * made dry windows weight 1 against piled surfaces in the hundreds,
 * so they almost never won an arrival (live-round finding). The
 * snow bonus is damped to a 5x cap so dry windows still receive
 * parachute visits.
 */
export function landingWeight(snow) {
    return Number.isFinite(snow) && snow > 0
        ? 1 + Math.min(4, snow / 40)
        : 1;
}

/**
 * The `i`-th object of a reused-object pool, growing the pool on
 * demand. The glue's throw-target pool was hard-sized for the old
 * max-concurrent of 3; the knob now reaches 5, so a 4th
 * same-surface target indexed past the array, threw inside the
 * tick, and the watchdog self-disabled the whole gnome layer
 * (live-round v1.4: every gnome vanished at once). Growth is
 * sticky and bounded by the number of concurrent gnomes.
 */
export function pooledTarget(pool, i) {
    let t = pool[i];
    if (t === undefined) {
        // Dense growth: fill every hole up to i so the pool is
        // always safe to index anywhere below its length.
        for (let j = pool.length; j <= i; j++)
            pool[j] = { x: 0, y: 0, destX: 0 };
        t = pool[i];
    }
    return t;
}

export class Gnome {
    constructor({ personality, random, startX, facing, panelWidth,
        ground, landingY = 0, speedPxPerSec,
        airborne = false, dropX = 0, dropFromY = 0,
        actions = null }) {
        this.personality = personality;
        this._random = random;
        this._facing = facing;
        // Available actions: the offered set (what the personality
        // has textures for, from the glue) minus the per-personality
        // rules. The brain never emits an action outside this mask.
        this._avail = new Set(actions ?? ACTIONS.map((_, i) => i));
        for (const [a, allowed] of Object.entries(PERSONALITY_ONLY)) {
            if (!allowed.includes(personality))
                this._avail.delete(Number(a));
        }
        // v1.3: gnomes live on a ground (surface). The v1.2
        // panelWidth param stays as a bare-ground shorthand.
        this._ground = ground ?? {
            kind: 'panel',
            width: panelWidth,
            heightAt: () => 0,
            dig: () => 0,
            addSnow: () => {},
            totalSnow: () => 0,
        };
        this._landingY = landingY;
        this._speed = speedPxPerSec;
        this._frame = 0;
        this._frameAcc = 0;
        this._action = null; // chosen on arrival
        this._actionSnowing = false;
        this._loopsLeft = 0;
        this._loopFrame = 0;
        this._hidden = false;
        // Digging bookkeeping: toss cadence and relocation walk.
        this._tossAcc = 0;
        this._relocateTo = null;
        // v1.4: mid-stroll splice overlay (kite, inside-out), and
        // the gust-blown hat state with its smoothed wind base.
        this._overlay = 0; // splice action index, 0 = none
        this._overlayFramesLeft = 0;
        this._overlayDone = new Set(); // one splice per entering walk
        this._hatActive = false;
        this._hatDone = false; // at most one hat event per visit
        this._hatFramesLeft = 0;
        this._windBase = 0;
        // Throw budget: 2 balls per visit (retaliation can grant a
        // third; see hitBy, task 6). _throwsUsed counts every real
        // release so the grant can respect the visit cap.
        this._throwsLeft = 2;
        this._throwsUsed = 0;
        // Duel episode (v1.4 fights): 0 or one of the phases
        // 'seek' | 'exchange' | 'disperse'. All pre-allocated -
        // step() never allocates.
        this._duelPhase = 0;
        this._duelThrowsLeft = 0;
        this._duelThrowsUsed = 0;
        this._duelMs = 0;
        this._throwCooldownMs = 0;
        this._peerNullMs = 0;
        this._lastPeerX = 0;
        this._reseekCooldownMs = 0;
        this._disperseTarget = 0;
        this._counterpunchLeft = 0;
        this._releasedThisLoop = false;
        // Hit reaction state (snowball to the face).
        this._hitActive = false;
        this._hitFromX = 0;
        this._hitFramesLeft = 0;
        // Feet: stage y, smoothed toward the pile surface.
        this._feetY = landingY;
        // Airborne: parachute descent, sway clock and landing
        // resolution. Touchdown on a mid-visit fall is glue-driven
        // (only the glue knows what is below); arrival descents
        // self-land at the landingY they were spawned with.
        this._airY = dropFromY;
        this._airTime = 0;
        this._pendingLanding = false;
        this._hanging = false;
        this._shakeAcc = 0;
        this._stepOffTarget = null;
        if (airborne) {
            this._state = 'parachuting';
            this._x = dropX;
            this._spot = Math.min(Math.max(dropX, MARGIN),
                Math.max(MARGIN, this._ground.width - MARGIN));
        } else {
            this._state = 'entering';
            this._x = startX;
            // Acting spot: anywhere with margin from both edges.
            this._spot = MARGIN +
                random.next() * Math.max(0, this._ground.width - 2 * MARGIN);
        }
        // Reused per-step result: no per-step allocations.
        this._out = { x: 0, y: 0, airborneY: 0, facing: 1, action: 0,
            frame: 0, visible: true, done: false, toss: 0,
            landed: false, throwMass: 0, throwVx: 0, throwVy: 0 };
    }

    /** Glue re-anchors the gnome when its surface moves or a
     * landing resolves to a new surface. While falling, this IS
     * the touchdown: the next step reports landed and resumes.
     * The optional x is the new surface-local position, for
     * landings on a surface with a different origin. */
    setGround(ground, landingY, x) {
        this._ground = ground;
        this._landingY = landingY;
        if (x !== undefined)
            this._x = x;
        this._spot = Math.min(Math.max(this._spot, MARGIN),
            Math.max(MARGIN, ground.width - MARGIN));
        this._x = Math.min(Math.max(this._x, 0), ground.width);
        // A step-off target beyond a shrunken edge would walk him
        // off into thin air past the new edge (review M7).
        if (this._stepOffTarget !== null)
            this._stepOffTarget = Math.min(Math.max(this._stepOffTarget, 0),
                ground.width);
        // Feet snap with the surface: for a fall this is the
        // touchdown position, and for a grounded gnome whose
        // surface moved (window dragged) the feet must move with
        // it - the smoothing clamp is for walking over ridges on
        // static ground and would leave him floating behind a
        // fast drag. The glue only calls this when something
        // actually changed.
        this._feetY = landingY - ground.heightAt(this._x);
        if (this._state === 'falling') {
            // A mid-visit fall has no brain-known target: anchoring
            // the surface below IS the touchdown. An arrival
            // descent keeps descending to the (possibly moved)
            // landingY instead - no teleport.
            this._pendingLanding = true;
            this._airY = landingY;
        }
    }

    /** The surface under him vanished (window closed, dock hid):
     * he drops where he stands; the glue resolves what is below. */
    detached() {
        if (this._state === 'gone')
            return;
        // An airborne gnome (arrival whose target vanished
        // mid-descent) keeps his current descent position; a
        // grounded one drops from where his feet are.
        if (this._state !== 'parachuting' && this._state !== 'falling')
            this._airY = this._feetY;
        this._state = 'falling';
        this.fallFromY = this._airY;
        this._airTime = 0; // fresh sway phase, like dislodge/stepOff (M8)
        this._hanging = false;
        this._shakeAcc = 0;
    }

    /** The glue gives up on a fall (nothing below, dead cache):
     * gone immediately, the director culls next update. */
    abort() {
        this._state = 'gone';
        this._hidden = true;
    }

    /** A snowball to the face (glue-called; fromX is the thrower's
     * position in this gnome's surface-local frame). Grounded
     * gnomes play the hit-face row once, turned toward the thrower
     * for the whole row so the smile-or-glare ending lands on him,
     * then resume where they left off - usually throwing back. */
    hitBy(fromX) {
        if (this._state === 'gone' || this._state === 'parachuting' ||
            this._state === 'falling' || this._hanging ||
            this._hatActive || this._hitActive)
            return;
        if (!this._hasAction(ACTIONS.indexOf('hit-face')))
            return;
        this._hitActive = true;
        this._hitFromX = fromX;
        // Face where the ball came from; held until the row ends.
        this._facing = Math.sign(fromX - this._x) || this._facing;
        this._overlay = 0; // a splice cancels for the reaction
        this._overlayFramesLeft = 0;
        this._hitFramesLeft = 4; // exactly one loop
        this._frame = 0;
        this._loopFrame = 0;
    }

    /** After a hit: usually throw one back, if there is snow to
     * make one and no user activity. A spent budget gets a single
     * retaliator ball (an exchange caps at three per visit).
     * Mid-duel - ANY phase, not just the exchange - the
     * counterpunch always answers while balls remain under the
     * episode cap: no whim roll, no whim counters, and the phase
     * keeps owning the action (the punch stands him still for one
     * loop, then the walk resumes; a retaliation must never leave
     * a throw pose gliding across the snow, review). */
    _retaliateIfWilling(world) {
        if (world.active)
            return;
        if (this._state !== 'acting')
            return; // leaving/entering victims just carry on
        if (!this._hasAction(ACTIONS.indexOf('snowball-throw')))
            return;
        if (!this._groundHasSnow())
            return; // nothing to make a ball from
        if (this._duelPhase !== 0) {
            if (this._duelThrowsUsed >= DUEL_CAP)
                return; // the episode is spent
            if (this._duelThrowsLeft <= 0)
                this._duelThrowsLeft = 1; // the counterpunch grant
            this._counterpunchLeft = 1;
            // The punch answers NOW, not after the cadence: the
            // hit usually lands inside the victim's own cooldown,
            // and waiting it out mimes the windup (live-round
            // finding) - one sequence must mean one ball.
            this._throwCooldownMs = 0;
            this._action = ACTIONS.indexOf('snowball-throw');
            this._relocateTo = null;
            // The frame advance already ran this tick; loopFrame 0
            // would trip the boundary check below in the SAME tick
            // and end the punch before the release frame is reached.
            this._loopFrame = 1;
            this._frame = 0;
            this._releasedThisLoop = false;
            return;
        }
        if (this._random.next() >= RETALIATE_P)
            return; // he just takes it
        if (this._throwsLeft <= 0) {
            if (this._throwsUsed >= THROW_CAP)
                return; // three balls is plenty for one visit
            this._throwsLeft = 1; // the retaliator grant
        }
        this._action = ACTIONS.indexOf('snowball-throw');
        // The throw row must own the sprite: cancel a pending dig
        // relocation, or the ball would fire from a strolling
        // gnome (review M7).
        this._relocateTo = null;
        this._loopsLeft = 1;
        // The frame advance already ran this tick; loopFrame 0
        // would trip the boundary check below in the SAME tick and
        // end the stint before the release frame is ever reached.
        this._loopFrame = 1;
        this._frame = 0;
        this._releasedThisLoop = false;
        this._actionSnowing = world.snowing;
    }

    /** Duel episode maintenance: entry gate, seek walking, peer
     * bookkeeping, disperse triggers, cooldown decay. Runs inside
     * acting only; hat/hit rows and hang-on suspend it because
     * the whole state machine is gated on those. Allocation-free
     * (scalars only); the phase owns the action while it runs. */
    _updateDuel(dtMs, world, boundary) {
        if (this._reseekCooldownMs > 0)
            this._reseekCooldownMs -= dtMs;
        // Same-surface only (user ruling): a ball must never fly
        // through a window at a gnome below it. The glue never
        // offers a cross-surface peer, but the brain does not
        // trust the glue - one reads as no peer at all.
        const rawPeer = world.peer;
        const peer = rawPeer && rawPeer.sameSurface ? rawPeer : null;
        if (this._duelPhase === 0) {
            // Entry: all gates must hold, on a frame boundary so
            // the sprite row switch is clean. The re-seek
            // cooldown blocks entry - without it a fresh exchange
            // chains the moment any open peer is offered, and
            // openToDuel would contradict the phase (review).
            if (!boundary || !peer || world.active ||
                this._reseekCooldownMs > 0 ||
                !world.snowing || !this._groundHasSnow() ||
                !this._hasAction(ACTIONS.indexOf('snowball-throw')))
                return;
            this._duelThrowsLeft = DUEL_BUDGET;
            this._duelThrowsUsed = 0;
            this._duelMs = 0;
            this._peerNullMs = 0;
            this._throwCooldownMs = 500 + this._random.next() * 1000;
            // Turn to look at him right away; the maintenance
            // keeps the facing fresh every tick after.
            this._facing = Math.sign(peer.x - this._x) ||
                this._facing;
            if (Math.abs(peer.x - this._x) <= THROW_RANGE_PX)
                this._enterExchange(peer.x);
            else
                this._enterSeek(peer);
            return;
        }
        // Mid-episode maintenance, any phase: the throw cooldown
        // and the release flag (the suspended boundary block no
        // longer clears it), then a counterpunch loop if a mid-
        // duel hit armed one. The punch stands him still - the
        // phase's walk resumes when it is out.
        if (this._throwCooldownMs > 0)
            this._throwCooldownMs -= dtMs;
        if (this._frame !== RELEASE_FRAME)
            this._releasedThisLoop = false;
        if (this._counterpunchLeft > 0) {
            if (boundary && this._loopFrame % FRAMES_PER_LOOP === 0) {
                this._counterpunchLeft--;
                if (this._counterpunchLeft <= 0 &&
                    this._duelPhase !== 'exchange')
                    this._action = ACTIONS.indexOf('walk');
            }
            return;
        }
        switch (this._duelPhase) {
        case 'seek':
            if (peer) {
                this._peerNullMs = 0;
                this._lastPeerX = peer.x;
                if (Math.abs(peer.x - this._x) <= DUEL_STANDOFF_PX) {
                    this._enterExchange(peer.x);
                } else {
                    // Chase the peer's current position each tick;
                    // the walk (and facing) run here, not in the
                    // stroll block.
                    this._action = ACTIONS.indexOf('walk');
                    this._spot = Math.min(Math.max(peer.x, MARGIN),
                        Math.max(MARGIN, this._ground.width - MARGIN));
                    this._walk(dtMs, this._spot,
                        this._speed * SEEK_SPEED);
                }
            } else {
                // Head for where he was last seen; only a sustained
                // loss ends the chase (a hit row or surface churn
                // blanks the view for a tick or two).
                this._peerNullMs += dtMs;
                this._action = ACTIONS.indexOf('walk');
                this._walk(dtMs, this._spot, this._speed * SEEK_SPEED);
                if (this._peerNullMs >= PEER_NULL_DISPERSE_MS)
                    this._startDisperse();
            }
            break;
        case 'exchange':
            if (peer) {
                this._peerNullMs = 0;
                this._lastPeerX = peer.x;
                // Square up: face him every tick (the hit row
                // owns the sprite while it runs; this is gated
                // out then anyway).
                this._facing = Math.sign(peer.x - this._x) ||
                    this._facing;
                this._duelMs += dtMs;
                if (this._duelThrowsLeft <= 0 ||
                    this._duelMs >= DUEL_MAX_MS) {
                    this._startDisperse();
                } else if (Math.abs(peer.x - this._x) >
                    THROW_RANGE_PX) {
                    // Range wobble: walk after him again. The
                    // peer filter above guarantees same-surface,
                    // so this can only be a same-surface drift.
                    this._enterSeek(peer);
                } else if (Math.abs(peer.x - this._x) <
                    DUEL_MIN_GAP_PX) {
                    // Too close to swing (live-round finding:
                    // fighters on top of each other look wrong).
                    // Backpedal to fighting distance first - the
                    // walk row replaces the throw row, so no ball
                    // can leave his hand while overlapped. Pinned
                    // against a surface edge with nowhere to back
                    // up, he holds his ground and throws.
                    const away = Math.sign(this._x - peer.x) ||
                        -this._facing;
                    let spot = peer.x +
                        away * (DUEL_MIN_GAP_PX + 20);
                    spot = Math.min(Math.max(spot, MARGIN),
                        Math.max(MARGIN,
                            this._ground.width - MARGIN));
                    if (Math.abs(spot - this._x) > 1) {
                        this._action = ACTIONS.indexOf('walk');
                        this._walk(dtMs, spot, this._speed);
                        // Face him while backpedaling, not the
                        // direction of travel.
                        this._facing =
                            Math.sign(peer.x - this._x) ||
                            this._facing;
                    } else {
                        this._action =
                            ACTIONS.indexOf('snowball-throw');
                    }
                } else if (this._throwCooldownMs > 0) {
                    // Between own throws (live-round finding: the
                    // row looped 3-5 times as a stance, miming
                    // windups with no ball). One sequence means
                    // one snowball: finish the loop that just
                    // released, then pace - a short shuffle,
                    // facing the peer - until the cooldown
                    // expires.
                    if (this._action ===
                        ACTIONS.indexOf('snowball-throw')) {
                        if (boundary && this._frame === 0) {
                            this._action = ACTIONS.indexOf('walk');
                            this._frame = 0;
                            this._loopFrame = 1;
                            this._pickShuffleSpot(peer.x);
                        }
                    } else if (this._walk(dtMs, this._spot,
                        this._speed)) {
                        this._pickShuffleSpot(peer.x);
                    }
                    if (this._action === ACTIONS.indexOf('walk'))
                        this._facing =
                            Math.sign(peer.x - this._x) ||
                            this._facing;
                } else {
                    // Armed: exactly one windup shows - the
                    // release fires inside it, then the cooldown
                    // branch walks him off the row. The row only
                    // starts on a fresh loop so the full
                    // pick-up-and-throw sequence reads.
                    if (this._action !==
                        ACTIONS.indexOf('snowball-throw')) {
                        if (boundary && this._frame === 0) {
                            this._action =
                                ACTIONS.indexOf('snowball-throw');
                            this._frame = 0;
                            this._loopFrame = 1;
                        } else {
                            // Finish the shuffle stride while
                            // waiting for the fresh loop.
                            this._walk(dtMs, this._spot,
                                this._speed);
                            this._facing =
                                Math.sign(peer.x - this._x) ||
                                this._facing;
                        }
                    }
                }
            } else {
                this._peerNullMs += dtMs;
                if (this._peerNullMs >= PEER_NULL_DISPERSE_MS)
                    this._startDisperse();
            }
            break;
        case 'disperse':
            // Walk away from the peer's last position; on arrival
            // the re-seek cooldown starts and normal picks resume.
            // The row is re-asserted every tick: a retaliation
            // must never leave a throw pose gliding under the
            // walk (the M9 bug class, review).
            this._action = ACTIONS.indexOf('walk');
            if (this._walk(dtMs, this._disperseTarget, this._speed)) {
                this._duelPhase = 0;
                this._reseekCooldownMs = RESEEK_MIN_MS +
                    this._random.next() * RESEEK_SPREAD_MS;
                this._pickStrollSpot();
            }
            break;
        }
    }

    _enterSeek(peer) {
        this._duelPhase = 'seek';
        this._action = ACTIONS.indexOf('walk');
        this._relocateTo = null; // a pending dig move would misfire
        this._loopFrame = 1; // no same-tick boundary trip
        this._frame = 0;
        this._spot = peer.x;
    }

    _enterExchange(peerX) {
        this._duelPhase = 'exchange';
        this._action = ACTIONS.indexOf('walk');
        this._relocateTo = null;
        this._loopFrame = 1;
        this._frame = 0;
        this._pickShuffleSpot(peerX);
    }

    /** A short pacing stride between exchange throws: 20-70px
     * either way, kept inside the surface margins and the
     * fighting band on his side of the peer (never inside the
     * minimum gap, never out of throw range), so the shuffle
     * never fights the backpedal or walks out of the duel. */
    _pickShuffleSpot(peerX) {
        const dir = this._random.next() < 0.5 ? -1 : 1;
        let spot = this._x + dir * (20 + this._random.next() * 50);
        spot = Math.min(Math.max(spot, MARGIN),
            this._ground.width - MARGIN);
        const gapSide = this._x <= peerX ? -1 : 1;
        const lo = Math.max(MARGIN,
            gapSide < 0 ? peerX - THROW_RANGE_PX
                : peerX + DUEL_MIN_GAP_PX);
        const hi = Math.min(this._ground.width - MARGIN,
            gapSide < 0 ? peerX - DUEL_MIN_GAP_PX
                : peerX + THROW_RANGE_PX);
        if (hi > lo)
            spot = Math.min(Math.max(spot, lo), hi);
        this._spot = spot;
    }

    _startDisperse() {
        this._duelPhase = 'disperse';
        // Away from the peer's last position; overlapped sprites
        // fall back to turning around.
        const away = Math.sign(this._x - this._lastPeerX) ||
            -this._facing;
        const dist = DISPERSE_MIN_PX +
            this._random.next() * DISPERSE_SPREAD_PX;
        this._disperseTarget = Math.min(
            Math.max(this._x + away * dist, MARGIN),
            Math.max(MARGIN, this._ground.width - MARGIN));
        this._action = ACTIONS.indexOf('walk');
        this._relocateTo = null;
        this._loopFrame = 1;
        this._frame = 0;
    }

    _groundHasSnow() {
        return this._ground.totalSnow() >= CLEARED_H;
    }

    /** Duel candidacy for the glue's peer filter: false while
     * dispersing or cooling down from the last scrap. */
    openToDuel() {
        return this._duelPhase !== 'disperse' &&
            this._reseekCooldownMs <= 0;
    }

    /** Where the gnome is heading, in surface-local x - the glue
     * builds throw-target candidates from it (lead the target). */
    destinationX() {        if (this._state === 'entering')
            return this._spot;
        if (this._state === 'stepOff')
            return this._stepOffTarget;
        if (this._state === 'acting' &&
            STROLL_ACTIONS.has(this._action))
            return this._spot;
        return this._x;
    }

    /** A fresh stroll destination within the acting margins. */
    _pickStrollSpot() {
        this._spot = MARGIN +
            this._random.next() *
            Math.max(0, this._ground.width - 2 * MARGIN);
    }

    /** Action-mask lookup: false means no textures / not this
     * personality's move - every selection goes through it. */
    _hasAction(a) {
        return this._avail.has(a);
    }

    /** The hand-release: digs a real ball from the ground and
     * emits launch parameters + mass. Called at a frame boundary
     * whose frame index is RELEASE_FRAME. Aims at the led
     * position of the nearest in-range target, or joy-tosses. */
    _releaseThrow(out, world) {
        this._releasedThisLoop = true;
        const moved = this._ground.dig(this._x - DIG_HALF_W,
            this._x + DIG_HALF_W, BALL_MASS);
        if (moved <= 0)
            return; // dry ground under him: no ball, no spend
        if (this._duelPhase !== 0) {
            this._duelThrowsLeft--;
            this._duelThrowsUsed++;
            this._throwCooldownMs = 1500 +
                this._random.next() * 1000;
        } else {
            this._throwsLeft--;
            this._throwsUsed++;
        }
        out.throwMass = moved;
        // Nearest target within range; on a whim, lob anyway.
        let aimX = null;
        const targets = world.targets;
        if (targets && targets.length > 0) {
            let bestD = THROW_RANGE_PX;
            for (const t of targets) {
                const d = Math.abs(t.x - this._x);
                if (d < bestD) {
                    bestD = d;
                    aimX = t;
                }
            }
            if (aimX !== null &&
                this._random.next() < JOY_WHIM_P)
                aimX = null;
        }
        const fromX = this._x;
        const fromY = out.y - THROW_HAND_H;
        if (aimX === null) {
            // Joy-toss: up and ahead, for the fun of it.
            out.throwVx = this._facing * (JOY_VX[0] +
                this._random.next() * (JOY_VX[1] - JOY_VX[0]));
            out.throwVy = JOY_VY[0] +
                this._random.next() * (JOY_VY[1] - JOY_VY[0]);
            return;
        }
        // Lead the target: aim where he is going, capped so the
        // lead never overshoots a slow walker by the full walk.
        let lead = aimX.x;
        const dest = aimX.destX;
        if (dest !== undefined && dest !== aimX.x) {
            const d = Math.abs(dest - aimX.x);
            lead = dest;
            if (d > 150)
                lead = aimX.x + Math.sign(dest - aimX.x) * 150;
        }
        const T = Math.min(THROW_T_MAX,
            Math.max(THROW_T_MIN, Math.abs(lead - fromX) / THROW_FPS_DIV));
        const v = solveThrow(fromX, fromY, lead, aimX.y, T);
        out.throwVx = v.velocityX;
        out.throwVy = v.velocityY;
    }

    /** Nearest-ish snowy spot within +-RELOCATE_RANGE of x: the
     * highest of 10 samples at least SNOWY_SPOT_H tall. */
    _pickSnowySpot() {
        const w = this._ground.width;
        let bestX = -1;
        let bestH = SNOWY_SPOT_H - 1;
        for (let i = 0; i < 10; i++) {
            const x = this._x - RELOCATE_RANGE +
                (i + 0.5) * 2 * RELOCATE_RANGE / 10;
            if (x < MARGIN || x > w - MARGIN)
                continue;
            const h = this._ground.heightAt(x);
            if (h > bestH) {
                bestH = h;
                bestX = x;
            }
        }
        return bestX;
    }

    /** Weather-keyed stroll variant: rain > windy > sunny, each
     * gated on the personality's textures, plain walk otherwise.
     * Used everywhere a grounded gnome walks (entering, leaving,
     * relocation, fallbacks). */
    _walkAction(world) {
        // Pre-v1.4 worlds only said snowing; not snowing meant
        // rain (manual mode offers nothing else).
        const rain = world.rain !== undefined ? world.rain
            : !world.snowing;
        if (rain && this._hasAction(ACTIONS.indexOf('umbrella-walk')))
            return ACTIONS.indexOf('umbrella-walk');
        if ((world.windStrength ?? 0) >= WINDY_STRENGTH &&
            this._hasAction(ACTIONS.indexOf('wind-walk')))
            return ACTIONS.indexOf('wind-walk');
        if (world.sunny &&
            this._hasAction(ACTIONS.indexOf('sunglasses-walk')))
            return ACTIONS.indexOf('sunglasses-walk');
        return ACTIONS.indexOf('walk');
    }

    _walk(dtMs, target, speed) {
        const dir = Math.sign(target - this._x);
        if (dir !== 0)
            this._facing = dir;
        const step = speed * dtMs / 1000;
        if (Math.abs(target - this._x) <= step) {
            this._x = target;
            return true;
        }
        this._x += dir * step;
        return false;
    }

    _advanceFrame(dtMs) {
        this._frameAcc += dtMs;
        if (this._frameAcc >= FRAME_MS) {
            this._frameAcc -= FRAME_MS;
            this._frame = (this._frame + 1) % FRAMES_PER_LOOP;
            this._loopFrame++;
            return true;
        }
        return false;
    }

    _digTick(dtMs, out) {
        const g = this._ground;
        // Relocating or ground cleared under his boots: relocate
        // or wrap up. A relocation NEVER digs en route: the sprite
        // shows the walk variant while _relocateTo is set (M9), so
        // digging here moved snow under a walking gnome (live-round
        // finding). The shovel resumes at the chosen spot.
        if (this._relocateTo !== null ||
            g.heightAt(this._x) < CLEARED_H) {
            if (this._relocateTo === null) {
                const spot = this._pickSnowySpot();
                if (spot < 0) {
                    // Nothing left worth digging here: stint over.
                    this._state = 'leaving';
                    return;
                }
                this._relocateTo = spot;
            }
            // Stroll to the new spot; the loop budget is paused
            // while relocating (it counts digging, not walking).
            if (this._walk(dtMs, this._relocateTo, this._speed)) {
                this._relocateTo = null;
                this._spot = this._x;
            }
            return;
        }
        const moved = g.dig(this._x - DIG_HALF_W, this._x + DIG_HALF_W,
            DIG_RATE_MS * dtMs);
        this._tossAcc += dtMs;
        let toss = 0;
        if (moved > 0) {
            if (this._tossAcc >= TOSS_EVERY_MS) {
                this._tossAcc = 0;
                toss = moved * TOSS_SHARE;
            }
            // Dump the diggings in front of him; the toss leaves
            // as real particles instead (mass-conserving).
            g.addSnow(this._x + this._facing * DUMP_DIST, moved - toss);
        }
        out.toss += toss;
    }

    _touchdown(world) {
        // Resume on the ground the glue anchored (or, for arrival
        // descents, the surface he aimed at). Active user: wrap up.
        this._state = world.active ? 'leaving' : 'entering';
        this._hanging = false;
        this._shakeAcc = 0;
        this._frame = 0;
        this._loopFrame = 0;
        // A fresh entering walk may splice again.
        this._overlayDone.clear();
        this._overlay = 0;
        this._overlayFramesLeft = 0;
        // Snap the feet onto the pile he landed on. The descent
        // aims at the pile top, but the surface may have gained
        // snow while he floated down; without the snap the
        // smoothing clamp would climb him out of the pile at a
        // crawl - arrivals stood on the window frame, not the
        // snow (live-round finding).
        this._feetY = this._landingY - this._ground.heightAt(this._x);
        this._out.landed = true;
    }

    step(dtMs, world) {
        const out = this._out;
        out.toss = 0;
        out.landed = false;
        out.throwMass = 0;
        out.throwVx = 0;
        out.throwVy = 0;
        if (!world.masterEnabled || !world.creaturesEnabled) {
            // Gone for good: the director culls us, the glue
            // destroys the actor.
            this._state = 'gone';
            this._hidden = true;
        }

        // Sprite animation runs in every visible state, including
        // the walk; the boundary flag drives loop logic in acting.
        const boundary = this._advanceFrame(dtMs);

        // v1.4 wind sensing: the gust test runs against the base
        // BEFORE this step's reading folds in, so the gust itself
        // does not immediately raise the bar it must clear.
        const windPx = world.windSpeedPx ?? 0;
        const gustSpike = windPx - this._windBase > GUST_SPIKE_PX;
        this._windBase += WIND_BASE_ALPHA * (windPx - this._windBase);

        const v = world.surfaceVelocity ?? 0;
        const onWindow = this._ground.kind === 'window';

        // Touchdowns resolve first: a glue-driven landing (or a
        // self-landed arrival) resumes on the new ground.
        if (this._pendingLanding &&
            (this._state === 'parachuting' || this._state === 'falling')) {
            this._pendingLanding = false;
            this._touchdown(world);
        }

        // Hang-on: windows being shaken pause everything except
        // the pose; sustained violence tears him loose.
        let hung = false;
        if (onWindow && (this._state === 'entering' ||
            this._state === 'acting' || this._state === 'stepOff')) {
            if (v >= HANGON_V || (this._hanging && v >= HANGON_RELEASE_V)) {
                this._hanging = true;
                hung = true;
                if (v >= DISLODGE_V) {
                    this._shakeAcc += dtMs;
                    if (this._shakeAcc >= DISLODGE_MS) {
                        this._state = 'falling';
                        this._airY = this._feetY;
                        this.fallFromY = this._airY;
                        this._airTime = 0;
                        this._hanging = false;
                        this._shakeAcc = 0;
                        hung = false;
                    }
                } else {
                    this._shakeAcc = 0;
                }
            } else {
                this._hanging = false;
                this._shakeAcc = 0;
            }
        } else {
            this._hanging = false;
            this._shakeAcc = 0;
        }

        if (!hung) {
            // Hat event: a gust takes the hat of a grounded gnome
            // (entering or acting) whose personality has the row.
            // The hat preempts the state machine; the interrupted
            // state's fields are untouched and resume by themselves.
            if (!this._hatActive && !this._hitActive && !this._hatDone &&
                gustSpike &&
                (this._state === 'entering' ||
                    this._state === 'acting') &&
                this._hasAction(ACTIONS.indexOf('hat-sequence'))) {
                this._hatActive = true;
                this._hatDone = true;
                // Downwind after the hat; the chase runs that way.
                this._facing = Math.sign(world.windVx ?? 0) ||
                    this._facing;
                this._overlay = 0; // a splice cancels for the chase
                this._overlayFramesLeft = 0;
                this._hatFramesLeft =
                    4 * hatLoops(this._random.next());
                this._frame = 0;
                this._loopFrame = 0;
            }
            if (this._hatActive) {
                if (this._hatFramesLeft <= 0) {
                    // The final frame was shown last tick: end the
                    // event now, before emission, so the row's last
                    // pose is never swallowed (live-ordering bug
                    // caught by the suite: the row played one frame
                    // short).
                    this._hatActive = false;
                } else if (world.active && boundary) {
                    // User activity ends the event early; the visit
                    // wraps up like any other interruption.
                    this._hatActive = false;
                    if (this._state === 'acting')
                        this._state = 'leaving';
                } else {
                    // Run it down at 2x stroll speed, downwind.
                    const t = Math.min(
                        Math.max(this._x + this._facing * 400, 0),
                        this._ground.width);
                    this._walk(dtMs, t, this._speed * 2);
                    if (boundary)
                        this._hatFramesLeft--;
                }
            }
            if (this._hitActive) {
                if (world.active && boundary) {
                    // Activity ends the reaction early; the switch
                    // below wraps the visit up like any interrupt.
                    this._hitActive = false;
                } else if (this._hitFramesLeft <= 0) {
                    // The final frame was shown last tick: end the
                    // reaction, maybe throw one back.
                    this._hitActive = false;
                    this._retaliateIfWilling(world);
                } else if (boundary) {
                    this._hitFramesLeft--;
                }
            }
            if (!this._hatActive && !this._hitActive) {
            // Duels only live in acting; any transition out (a
            // dislodge fall, an interrupt, touchdown) ends the
            // episode. The cooldown decays on the next visit.
            if (this._state !== 'acting' && this._duelPhase !== 0)
                this._duelPhase = 0;
            switch (this._state) {
            case 'parachuting': {
                this._airTime += dtMs;
                this._airY += DESCENT_PX_PER_SEC * dtMs / 1000;
                // Land on the snow, not the frame: the descent
                // ends at the pile top under the drop point, read
                // live so a growing pile or a moved surface is
                // honored at touchdown.
                if (this._airY >= this._landingY -
                    this._ground.heightAt(this._x))
                    this._touchdown(world);
                break;
            }
            case 'falling': {
                // Descends until the glue anchors the surface below.
                this._airTime += dtMs;
                this._airY += DESCENT_PX_PER_SEC * dtMs / 1000;
                break;
            }
            case 'entering': {
                // Nothing to wrap up yet: activity turns an entering
                // gnome straight around.
                if (world.active) {
                    this._state = 'leaving';
                    break;
                }
                // Mid-stroll splice: a timed overlay interrupting
                // the walk, at most once per action per entering
                // walk. Both finish their spell before re-evaluating
                // so weather flaps cannot flicker the sprite.
                if (this._overlay !== 0) {
                    if (boundary) {
                        this._overlayFramesLeft--;
                        if (this._overlayFramesLeft <= 0) {
                            this._overlay = 0;
                            this._frame = 0;
                            this._loopFrame = 0;
                        }
                    }
                } else if (boundary) {
                    const windy =
                        (world.windStrength ?? 0) >= WINDY_STRENGTH;
                    const rain = world.rain !== undefined
                        ? world.rain : !world.snowing;
                    let splice = -1;
                    if (windy) {
                        const kite = ACTIONS.indexOf('kite');
                        if (this._hasAction(kite) &&
                            !this._overlayDone.has(kite))
                            splice = kite;
                    }
                    if (rain && windy) {
                        const io = ACTIONS.indexOf('inside-out');
                        if (this._hasAction(io) &&
                            !this._overlayDone.has(io))
                            splice = io;
                    }
                    if (splice >= 0 &&
                        this._random.next() < SPLICE_CHANCE) {
                        this._overlayDone.add(splice);
                        this._overlay = splice;
                        this._overlayFramesLeft = 4 *
                            spliceLoops[splice](this._random.next());
                        this._frame = 0;
                        this._loopFrame = 0;
                    }
                }
                if (this._walk(dtMs, this._spot, this._speed)) {
                    this._state = 'acting';
                    this._relocateTo = null;
                    // An overlay does not survive the arrival.
                    this._overlay = 0;
                    this._overlayFramesLeft = 0;
                    this._releasedThisLoop = false;
                    this._action = pickAction(world,
                        this._groundHasSnow(), this._random,
                        this._hasAction(
                            ACTIONS.indexOf('snowball-throw')) &&
                            this._throwsLeft > 0,
                        this._walkAction(world));
                    this._actionSnowing = world.snowing;
                    this._loopsLeft = pickLoops(this._action, this._random);
                    this._loopFrame = 0;
                    this._frame = 0;
                    // A stroll starts fresh: he just walked here.
                    if (STROLL_ACTIONS.has(this._action))
                        this._pickStrollSpot();
                }
                break;
            }
            case 'acting': {
                // One loop-frame boundary per step call at most: the
                // visit wraps up at the boundary, never mid-frame.
                if (world.active && boundary) {
                    this._state = 'leaving';
                    break;
                }
                // Duel phases own the action while they run (the
                // entry is boundary-gated so sprite row switches
                // stay on frame boundaries).
                this._updateDuel(dtMs, world, boundary);
                if (this._action === ACTIONS.indexOf('shovel')) {
                    this._digTick(dtMs, out);
                    if (this._state !== 'acting')
                        break; // stint ended inside the dig tick
                    // Relocating suspends the loop countdown.
                    if (this._relocateTo !== null)
                        break;
                }
                if (this._action === ACTIONS.indexOf('snowball-throw')) {
                    // Hand-release: once per loop, on the boundary
                    // that lands on the release frame. A whim spends
                    // visit budget; any mid-duel release (exchange
                    // or counterpunch) waits out the throw cooldown
                    // and spends the duel budget instead.
                    const whimOk = this._duelPhase === 0 &&
                        this._throwsLeft > 0;
                    const duelOk = this._duelPhase !== 0 &&
                        this._throwCooldownMs <= 0 &&
                        this._duelThrowsLeft > 0;
                    if (boundary && this._frame === RELEASE_FRAME &&
                        !this._releasedThisLoop && (whimOk || duelOk))
                        this._releaseThrow(out, world);
                }
                if (this._duelPhase === 0 &&
                    STROLL_ACTIONS.has(this._action)) {
                    // Strolling: walk to the spot, pick a fresh one
                    // on arrival. He keeps moving while he waits
                    // for the sky (or just enjoys the walk).
                    if (this._walk(dtMs, this._spot, this._speed))
                        this._pickStrollSpot();
                }
                if (boundary && this._loopFrame % FRAMES_PER_LOOP === 0) {
                    // A duel phase owns the action; seek/exchange
                    // also suspend the countdown, disperse resumes
                    // it with the budget that remained.
                    const inPhase = this._duelPhase !== 0;
                    if (!inPhase || this._duelPhase === 'disperse') {
                        this._loopsLeft--;
                        if (this._loopsLeft <= 0) {
                            this._state = 'leaving';
                            break;
                        }
                    }
                    if (inPhase)
                        break;
                    this._releasedThisLoop = false;
                    // Re-pick: every loop boundary while strolling
                    // (ground snow can appear without a weather
                    // flip), and on weather flips otherwise. A
                    // continued stroll keeps its countdown so the
                    // visit still ends; a switched action gets a
                    // fresh budget.
                    const wasStroll = STROLL_ACTIONS.has(this._action);
                    if (wasStroll ||
                        world.snowing !== this._actionSnowing) {
                        this._actionSnowing = world.snowing;
                        const next = pickAction(world,
                            this._groundHasSnow(), this._random,
                            this._hasAction(
                                ACTIONS.indexOf('snowball-throw')) &&
                                this._throwsLeft > 0,
                            this._walkAction(world));
                        const isStroll = STROLL_ACTIONS.has(next);
                        if (isStroll && wasStroll) {
                            // Variant may change with the weather.
                            this._action = next;
                        } else {
                            this._action = next;
                            this._loopsLeft =
                                pickLoops(next, this._random);
                            this._loopFrame = 0;
                            this._frame = 0;
                            if (isStroll)
                                this._pickStrollSpot();
                        }
                    }
                }
                break;
            }
            case 'stepOff': {
                // Walk to the window edge, then drop.
                if (this._walk(dtMs, this._stepOffTarget, this._speed * 2)) {
                    this._state = 'falling';
                    this._airY = this._feetY;
                    this.fallFromY = this._airY;
                    this._airTime = 0;
                }
                break;
            }
            case 'leaving': {
                if (onWindow) {
                    // No screen edge on a window: step off the
                    // nearer edge and parachute down.
                    this._state = 'stepOff';
                    this._stepOffTarget = this._x * 2 < this._ground.width
                        ? 0 : this._ground.width;
                    break;
                }
                const exitX = this._facing === 1
                    ? this._ground.width + MARGIN : -MARGIN;
                // Scurry: twice the stroll speed, so a slower idle walk
                // does not make departures drag (live-round tuning).
                if (this._walk(dtMs, exitX, this._speed * 2))
                    this._state = 'gone';
                break;
            }
            case 'gone':
                break;
            }
            }
        }

        // Feet: follow the pile surface (smoothed), except while
        // airborne - the descent owns y there.
        const airborne = this._state === 'parachuting' ||
            this._state === 'falling';
        if (airborne) {
            out.x = this._x +
                Math.sin(this._airTime / 1000 * SWAY_RATE) * SWAY_AMPLITUDE_PX;
            out.y = this._airY;
            out.airborneY = this._airY;
        } else {
            const targetY = this._landingY - this._ground.heightAt(this._x);
            if (targetY > this._feetY + FEET_MAX_STEP_PX)
                this._feetY += FEET_MAX_STEP_PX;
            else if (targetY < this._feetY - FEET_MAX_STEP_PX)
                this._feetY -= FEET_MAX_STEP_PX;
            else
                this._feetY = targetY;
            out.x = this._x;
            out.y = this._feetY;
            out.airborneY = this._feetY;
        }
        out.facing = this._facing;
        if (hung) {
            out.action = ACTIONS.indexOf('hang-on');
            // Intensity band, least to most; not a cycle.
            out.frame = v >= 1600 ? 3 : v >= 1200 ? 2 : v >= 800 ? 1 : 0;
        } else if (airborne) {
            // The parachute carries every descent, arrival or fall.
            out.action = ACTIONS.indexOf('parachute');
            out.frame = this._frame;
        } else if (this._hatActive) {
            out.action = ACTIONS.indexOf('hat-sequence');
            out.frame = this._frame;
        } else if (this._hitActive) {
            out.action = ACTIONS.indexOf('hit-face');
            out.frame = this._frame;
        } else if (this._overlay !== 0) {
            out.action = this._overlay;
            out.frame = this._frame;
        } else {
            // Never emit a null action: a gnome turned around during
            // entering reaches gone without ever acting, and the glue
            // indexes its texture table with this value (review C1).
            // A digger strolling to a new spot walks, too - gliding
            // in the shovelling pose reads wrong (v1.3 review M9).
            out.action = this._state === 'acting' && this._action !== null &&
                this._relocateTo === null
                ? this._action : this._walkAction(world);
            out.frame = this._frame;
        }
        out.visible = this._state !== 'gone' && !this._hidden;
        out.done = this._state === 'gone';
        return out;
    }
}

// Population cadence: first arrival after 30s idle, each further
// gnome 20s after the previous ARRIVAL (not per present gnome -
// that would instantly backfill the panel the moment a visit
// ends), at most 3 concurrent (one per personality). Visits run
// ~15-30s, so this spacing typically holds 2-3 gnomes at once
// during a longer idle stretch - company enough for snowball
// fights (the 60s/45s cadence almost never overlapped two
// visits; live-round finding). User activity resets the phase;
// departures free concurrency slots.
const FIRST_ARRIVAL_MS = 30000;
const ARRIVAL_STEP_MS = 20000;
const MAX_CONCURRENT = 3;
// Six looks as of v1.3: three grown gnomes, a lady, and two kids
// (boy and girl; gnome5/6). One visit per personality, max three
// concurrent, so an idle stretch samples three of the six.
const PERSONALITIES = [0, 1, 2, 3, 4, 5];

/**
 * Peak-hold velocity combiner: the weather tick observes window
 * speeds every 33ms; the gnome tick reads at 8fps and would
 * otherwise alias short shake spikes away. Peaks accumulate
 * until the gnome tick consumes them.
 */
export function makePeakTracker() {
    const peaks = new Map();
    return {
        observe(id, speed) {
            if (!(speed > 0))
                return;
            const prev = peaks.get(id);
            if (prev === undefined || speed > prev)
                peaks.set(id, speed);
        },
        peakOf(id) {
            return peaks.get(id) ?? 0;
        },
        consumed() {
            peaks.clear();
        },
    };
}

export class GnomeDirector {
    constructor({ random, firstArrivalMs = FIRST_ARRIVAL_MS,
        arrivalStepMs = ARRIVAL_STEP_MS,
        maxConcurrent = MAX_CONCURRENT }) {
        this._random = random;
        // Public on purpose: the glue refreshes them live from
        // settings so a mid-visit change applies without a
        // rebuild; the constants are the defaults.
        this.firstArrivalMs = firstArrivalMs;
        this.arrivalStepMs = arrivalStepMs;
        this.maxConcurrent = maxConcurrent;
        this._lastArrivalIdle = null; // idleMs at the last arrival
        this._out = { arrivals: [], departures: [] };
    }

    update(dtMs, world) {
        const out = this._out;
        out.arrivals.length = 0;
        out.departures.length = 0;

        for (const g of world.population) {
            if (g._state === 'gone')
                out.departures.push(g);
        }

        if (world.active)
            this._lastArrivalIdle = null;

        if (world.masterEnabled && world.creaturesEnabled && !world.active) {
            const need = this._lastArrivalIdle === null
                ? this.firstArrivalMs
                : this._lastArrivalIdle + this.arrivalStepMs;
            if (world.idleMs >= need &&
                world.population.length < this.maxConcurrent) {
                const present = new Set(
                    world.population.map(g => g.personality));
                const free = PERSONALITIES.filter(p => !present.has(p));
                if (free.length > 0) {
                    out.arrivals.push(
                        free[Math.floor(this._random.next() * free.length)]);
                    this._lastArrivalIdle = world.idleMs;
                }
            }
        }
        return out;
    }
}
