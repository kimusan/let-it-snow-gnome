// Pure module: no gi:// imports, runs under plain gjs.
// The gnome "brain": a small state machine driving one gnome's
// panel visit. All decisions go through the injectable random so
// tests are deterministic.

// Sprite rows on the sheet: index = row.
export const ACTIONS = ['walk', 'shovel', 'umbrella', 'sleep'];

const ACTION_FPS = 8; // sprite frames per second
const FRAME_MS = 1000 / ACTION_FPS;
const FRAMES_PER_LOOP = 4;
// How far off-screen a gnome starts and must reach to be gone,
// and how far from the panel edges acting spots are chosen.
// Exported: the glue uses it for arrival start positions.
export const MARGIN = 80;

function pickAction(snowing, random) {
    if (snowing)
        return ACTIONS.indexOf('shovel');
    // Umbrella (row 2) or sleep (row 3) - the sleep row already
    // contains the umbrella, so the split is cosmetic variety.
    return random.next() < 0.5
        ? ACTIONS.indexOf('umbrella') : ACTIONS.indexOf('sleep');
}

function pickLoops(action, random) {
    if (action === ACTIONS.indexOf('shovel'))
        // Live-round tuning: a dig deserves a proper work stint
        // (2-3.5s) instead of the blink of the other actions.
        return 4 + Math.floor(random.next() * 4);
    return 1 + Math.floor(random.next() * 3);
}

export class Gnome {
    constructor({ personality, random, startX, facing, panelWidth,
        speedPxPerSec }) {
        this.personality = personality;
        this._random = random;
        this._facing = facing;
        this._panelWidth = panelWidth;
        this._speed = speedPxPerSec;
        this._state = 'entering';
        this._x = startX;
        // Acting spot: anywhere with margin from both edges.
        this._spot = MARGIN +
            random.next() * Math.max(0, panelWidth - 2 * MARGIN);
        this._frame = 0;
        this._frameAcc = 0;
        this._action = null; // chosen on arrival
        this._loopsLeft = 0;
        this._loopFrame = 0;
        this._hidden = false;
        // Reused per-step result: no per-step allocations.
        this._out = { x: 0, facing: 1, action: 0, frame: 0,
            visible: true, done: false };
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

    step(dtMs, world) {
        const out = this._out;
        if (!world.masterEnabled || !world.creaturesEnabled) {
            // Gone for good: the director culls us, the glue
            // destroys the actor.
            this._state = 'gone';
            this._hidden = true;
        }

        // Sprite animation runs in every visible state, including
        // the walk; the boundary flag drives loop logic in acting.
        const boundary = this._advanceFrame(dtMs);

        switch (this._state) {
        case 'entering': {
            // Nothing to wrap up yet: activity turns an entering
            // gnome straight around.
            if (world.active) {
                this._state = 'leaving';
                break;
            }
            if (this._walk(dtMs, this._spot, this._speed)) {
                this._state = 'acting';
                this._action = pickAction(world.snowing, this._random);
                this._actionSnowing = world.snowing;
                this._loopsLeft = pickLoops(this._action, this._random);
                this._loopFrame = 0;
                this._frame = 0;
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
            if (boundary && this._loopFrame % FRAMES_PER_LOOP === 0) {
                this._loopsLeft--;
                if (this._loopsLeft <= 0) {
                    this._state = 'leaving';
                    break;
                }
                // A weather flip re-picks the action with a fresh
                // budget; unchanged weather only counts the loops
                // down (resetting every loop would chain stints
                // forever while it keeps snowing).
                if (world.snowing !== this._actionSnowing) {
                    this._actionSnowing = world.snowing;
                    this._action = pickAction(world.snowing, this._random);
                    this._loopsLeft = pickLoops(this._action, this._random);
                }
            }
            break;
        }
        case 'leaving': {
            const exitX = this._facing === 1
                ? this._panelWidth + MARGIN : -MARGIN;
            // Scurry: twice the stroll speed, so a slower idle walk
            // does not make departures drag (live-round tuning).
            if (this._walk(dtMs, exitX, this._speed * 2))
                this._state = 'gone';
            break;
        }
        case 'gone':
            break;
        }

        out.x = this._x;
        out.facing = this._facing;
        // Never emit a null action: a gnome turned around during
        // entering reaches gone without ever acting, and the glue
        // indexes its texture table with this value (review C1).
        out.action = this._state === 'acting' && this._action !== null
            ? this._action : ACTIONS.indexOf('walk');
        out.frame = this._frame;
        out.visible = this._state !== 'gone' && !this._hidden;
        out.done = this._state === 'gone';
        return out;
    }
}

// Population cadence (spec): first arrival after 60s idle, each
// further gnome 45s after the previous ARRIVAL (not per present
// gnome - that would instantly backfill the panel the moment a
// visit ends), at most 3 concurrent (one per personality). User
// activity resets the phase; departures free concurrency slots
// so long idle stretches see a spaced trickle of visits.
const FIRST_ARRIVAL_MS = 60000;
const ARRIVAL_STEP_MS = 45000;
const MAX_CONCURRENT = 3;
const PERSONALITIES = [0, 1, 2];

export class GnomeDirector {
    constructor({ random }) {
        this._random = random;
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
                ? FIRST_ARRIVAL_MS
                : this._lastArrivalIdle + ARRIVAL_STEP_MS;
            if (world.idleMs >= need &&
                world.population.length < MAX_CONCURRENT) {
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
