// Pure module: no gi:// imports, runs under plain gjs.
// The snowball: ballistic solve for a throw, and (task 7) the
// pooled flight simulation. All math is deterministic; the only
// entropy in a throw is in the brain's injected random.

// Gravity in px/s^2, +y down (screen coordinates). The same
// constant solves the launch and integrates the flight, so a
// solved arc lands exactly where the simulation says.
const GRAVITY = 900;

/**
 * Launch velocity that carries a ball from (fromX, fromY) to
 * (toX, toY) after T seconds of ballistic flight under GRAVITY.
 * Coordinates are screen-space (+y down). Pure.
 */
export function solveThrow(fromX, fromY, toX, toY, T) {
    return {
        vx: (toX - fromX) / T,
        vy: (toY - fromY) / T - GRAVITY * T / 2,
    };
}

/**
 * Pooled ball flight: up to `max` reusable ball objects, stepped
 * on the gnome tick's 8fps cadence. launch() returns the ball or
 * null when the pool is full; retire() frees the slot. Pure and
 * allocation-free after construction. `thrownBy` is an opaque
 * glue reference (who threw it); the ball never dereferences it.
 */
export class BallSim {
    constructor({ max = 3 } = {}) {
        this._pool = [];
        for (let i = 0; i < max; i++)
            this._pool.push({ active: false, slot: i, x: 0, y: 0,
                px: 0, py: 0, vx: 0, vy: 0, mass: 0, thrownBy: null });
        // Reused active list: launch/retire keep it in sync; no
        // per-step allocation.
        this.balls = [];
    }

    launch(x, y, vx, vy, mass, thrownBy) {
        for (const b of this._pool) {
            if (!b.active) {
                b.active = true;
                b.x = x;
                b.y = y;
                b.px = x; // path origin for the segment hit test
                b.py = y;
                b.vx = vx;
                b.vy = vy;
                b.mass = mass;
                b.thrownBy = thrownBy;
                this.balls.push(b);
                return b;
            }
        }
        return null;
    }

    retire(ball) {
        ball.active = false;
        const i = this.balls.indexOf(ball);
        if (i >= 0)
            this.balls.splice(i, 1);
    }

    /** One 8fps step. Position uses the exact closed-form update
     * (old velocity plus half-gravity), so a solveThrow arc lands
     * on target with zero accumulated drift - semi-implicit Euler
     * accumulates g*dt*T/2 ~ 4.5px over a 0.8s flight. */
    step(dtMs) {
        const dt = dtMs / 1000;
        const half = GRAVITY * dt * dt / 2;
        for (const b of this.balls) {
            b.px = b.x; // pre-step position: the hit test covers
            b.py = b.y; // the whole segment travelled this tick
            b.x += b.vx * dt;
            b.y += b.vy * dt + half;
            b.vy += GRAVITY * dt;
        }
    }
}

/**
 * Circle-vs-flight-path: is the ball at - or did its path this
 * tick cross - the head? The gnome tick samples flights at 8fps,
 * up to ~80px of travel per sample, so a point-only test lets a
 * perfect aim slip between samples; the check therefore covers
 * the segment (px,py) -> (x,y). Balls without px/py (plain
 * points, tests) fall back to the point test.
 */
export function hitHead(ball, headX, headY, r = 25) {
    const ax = ball.px ?? ball.x;
    const ay = ball.py ?? ball.y;
    const bx = ball.x - ax;
    const by = ball.y - ay;
    const len2 = bx * bx + by * by;
    if (len2 === 0) {
        const dx = ball.x - headX;
        const dy = ball.y - headY;
        return dx * dx + dy * dy <= r * r;
    }
    const t = Math.max(0, Math.min(1,
        ((headX - ax) * bx + (headY - ay) * by) / len2));
    const cx = ax + t * bx - headX;
    const cy = ay + t * by - headY;
    return cx * cx + cy * cy <= r * r;
}
