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
