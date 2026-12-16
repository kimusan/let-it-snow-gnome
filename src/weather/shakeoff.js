// Pure module: no gi:// imports, runs under plain gjs.

export const SHAKE_THRESHOLD_PX_S = 800;
const SHAKE_MAX_PX_S = 3000;

/**
 * How much of a surface's snow/water a window's motion should shed:
 * 0 at or below the threshold, linear to 1 at SHAKE_MAX_PX_S.
 */
export function shakeIntensity(speedPxPerSec) {
    if (!Number.isFinite(speedPxPerSec) || speedPxPerSec <= SHAKE_THRESHOLD_PX_S)
        return 0;
    const t = (speedPxPerSec - SHAKE_THRESHOLD_PX_S) / (SHAKE_MAX_PX_S - SHAKE_THRESHOLD_PX_S);
    return Math.min(1, t);
}
