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
 * (toX, toY) after flightSeconds of ballistic flight under
 * GRAVITY. Coordinates are screen-space (+y down). Pure.
 */
export function solveThrow(fromX, fromY, toX, toY, flightSeconds) {
    return {
        velocityX: (toX - fromX) / flightSeconds,
        velocityY: (toY - fromY) / flightSeconds -
            GRAVITY * flightSeconds / 2,
    };
}

/**
 * Pooled ball flight: up to `max` reusable ball objects, stepped
 * on the gnome tick's 8fps cadence. launch() returns the ball or
 * null when the pool is full; retire() frees the slot. Pure and
 * allocation-free after construction. `thrownBy` is an opaque
 * glue reference (who threw it); the ball never dereferences it.
 *
 * positionX/positionY are the live position; segmentFromX/
 * segmentFromY hold the previous sample so the head hit test can
 * cover the whole travelled segment (8fps sampling).
 */
export class BallSim {
    constructor({ max = 3 } = {}) {
        this._pool = [];
        for (let slot = 0; slot < max; slot++)
            this._pool.push({ active: false, slot,
                positionX: 0, positionY: 0,
                segmentFromX: 0, segmentFromY: 0,
                velocityX: 0, velocityY: 0,
                mass: 0, thrownBy: null });
        // Reused active list: launch/retire keep it in sync; no
        // per-step allocation.
        this.balls = [];
    }

    launch(startX, startY, velocityX, velocityY, mass, thrownBy) {
        for (const ball of this._pool) {
            if (ball.active)
                continue;
            ball.active = true;
            ball.positionX = startX;
            ball.positionY = startY;
            // path origin for the segment hit test
            ball.segmentFromX = startX;
            ball.segmentFromY = startY;
            ball.velocityX = velocityX;
            ball.velocityY = velocityY;
            ball.mass = mass;
            ball.thrownBy = thrownBy;
            this.balls.push(ball);
            return ball;
        }
        return null;
    }

    retire(ball) {
        ball.active = false;
        const index = this.balls.indexOf(ball);
        if (index >= 0)
            this.balls.splice(index, 1);
    }

    /** One 8fps step. Position uses the exact closed-form update
     * (old velocity plus half-gravity), so a solveThrow arc lands
     * on target with zero accumulated drift - semi-implicit Euler
     * accumulates g*dt*T/2 ~ 4.5px over a 0.8s flight. */
    step(dtMs) {
        const seconds = dtMs / 1000;
        const halfGravityDrop = GRAVITY * seconds * seconds / 2;
        for (const ball of this.balls) {
            // pre-step position: the hit test covers the whole
            // segment travelled this tick
            ball.segmentFromX = ball.positionX;
            ball.segmentFromY = ball.positionY;
            ball.positionX += ball.velocityX * seconds;
            ball.positionY += ball.velocityY * seconds + halfGravityDrop;
            ball.velocityY += GRAVITY * seconds;
        }
    }
}

/**
 * Circle-vs-flight-path: is the ball at - or did its path this
 * tick cross - the head? The gnome tick samples flights at 8fps,
 * up to ~80px of travel per sample, so a point-only test lets a
 * perfect aim slip between samples; the check therefore covers
 * the travelled segment. Balls without a stored segment origin
 * (plain points, tests) fall back to the point test.
 */
export function hitHead(ball, headX, headY, headRadius = 25) {
    const segmentStartX = ball.segmentFromX ?? ball.positionX;
    const segmentStartY = ball.segmentFromY ?? ball.positionY;
    const segmentDeltaX = ball.positionX - segmentStartX;
    const segmentDeltaY = ball.positionY - segmentStartY;
    const segmentLengthSquared =
        segmentDeltaX * segmentDeltaX + segmentDeltaY * segmentDeltaY;
    if (segmentLengthSquared === 0) {
        const offsetX = ball.positionX - headX;
        const offsetY = ball.positionY - headY;
        return offsetX * offsetX + offsetY * offsetY <=
            headRadius * headRadius;
    }
    // Closest point of the segment to the head, clamped to the
    // segment: the parametric position of the perpendicular foot.
    const travelFraction = Math.max(0, Math.min(1,
        ((headX - segmentStartX) * segmentDeltaX +
            (headY - segmentStartY) * segmentDeltaY) /
        segmentLengthSquared));
    const closestX = segmentStartX + travelFraction * segmentDeltaX - headX;
    const closestY = segmentStartY + travelFraction * segmentDeltaY - headY;
    return closestX * closestX + closestY * closestY <=
        headRadius * headRadius;
}
