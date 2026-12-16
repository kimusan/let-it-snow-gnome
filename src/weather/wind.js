// Pure module: no gi:// imports, runs under plain gjs.

const BASE_MAX_SPEED = 300; // px/s at strength 1.0
const GUST_MAX_MULTIPLIER = 2.0;
const UINT32 = 4294967296;

/**
 * Seeded LCG so weather is reproducible for tests and so gusts have a
 * stable stream of randomness without allocations.
 */
function makeRng(seed) {
    let state = (seed >>> 0) || 1;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / UINT32;
    };
}

/**
 * Wind velocity over time: a slowly drifting base direction plus an
 * optional gust envelope. update(dtMs) advances the model; velocity is a
 * reused {vx, vy} object in px/s (0 deg = east/+x, 90 deg = south/+y).
 */
export class WindModel {
    constructor({ strength = 0.3, directionMode = 'variable', directionDeg = 0, gusts = false, seed = 1 } = {}) {
        this._strength = strength;
        this._directionMode = directionMode;
        this._gusts = gusts;
        this._rand = makeRng(seed);

        this._angle = ((directionDeg % 360) + 360) % 360 * (Math.PI / 180);
        this._angleDriftTarget = this._angle;
        this._angleDriftTimer = 0;

        this._gustLevel = 1.0;
        this._gustTarget = 1.0;
        this._gustTimer = 0;

        // Reused output object: callers must copy if they keep it.
        this._velocity = { vx: 0, vy: 0 };
        this._dirty = true;
    }

    update(dtMs) {
        const dt = dtMs / 1000;

        if (this._directionMode === 'variable') {
            this._angleDriftTimer -= dt;
            if (this._angleDriftTimer <= 0) {
                this._angleDriftTimer = 3 + this._rand() * 6; // re-aim every 3-9 s
                this._angleDriftTarget = this._rand() * Math.PI * 2;
            }
            // Ease the angle toward the target along the short way round.
            let diff = this._angleDriftTarget - this._angle;
            while (diff > Math.PI)
                diff -= Math.PI * 2;
            while (diff < -Math.PI)
                diff += Math.PI * 2;
            this._angle += diff * Math.min(1, dt * 0.4);
        }

        if (this._gusts) {
            this._gustTimer -= dt;
            if (this._gustTimer <= 0) {
                this._gustTimer = 2 + this._rand() * 5; // new gust target every 2-7 s
                this._gustTarget = 1.0 + this._rand() * (GUST_MAX_MULTIPLIER - 1.0);
            }
            this._gustLevel += (this._gustTarget - this._gustLevel) * Math.min(1, dt * 0.5);
        } else {
            this._gustLevel = 1.0;
        }

        const cap = this._strength * BASE_MAX_SPEED * (this._gusts ? GUST_MAX_MULTIPLIER : 1.0);
        let speed = this._strength * BASE_MAX_SPEED * this._gustLevel;
        if (speed > cap)
            speed = cap;
        let vx = Math.cos(this._angle) * speed;
        let vy = Math.sin(this._angle) * speed;
        // cos^2 + sin^2 can exceed 1 by float noise; clamp the vector itself.
        const mag = Math.hypot(vx, vy);
        if (mag > cap) {
            const s = cap / mag;
            vx *= s;
            vy *= s;
        }
        this._velocity.vx = vx;
        this._velocity.vy = vy;
        this._dirty = false;
    }

    get velocity() {
        return this._velocity;
    }
}
