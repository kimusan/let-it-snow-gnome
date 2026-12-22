// Pure module: no gi:// imports, runs under plain gjs.

export const ParticleType = { SNOW: 'snow', RAIN: 'rain', SPLASH: 'splash' };

// Terminal fall speed ranges in px/s.
const SNOW_FALL = [60, 140];
const RAIN_FALL = [700, 1000];
// Gravity on cosmetic splash droplets (px/s^2).
const SPLASH_GRAVITY = 900;
// How strongly each type is dragged toward the wind velocity.
const SNOW_DRAG = 1.5;
const RAIN_DRAG = 0.3;
// How much vertical wind adds to terminal fall speed.
const SNOW_WIND_K = 0.5;
const RAIN_WIND_K = 0.15;
// Maximum displacement per physics substep (px) - prevents tunneling
// through thin surfaces even after huge dt spikes (suspend/resume).
const MAX_SUBSTEP_PX = 8;
const MAX_SUBSTEPS = 5000;

// Injectable randomness so tests can make spawn deterministic.
export const Random = {
    next: Math.random,
};

function makeParticle() {
    return {
        type: null, x: 0, y: 0, vx: 0, vy: 0, fall: 0, life: 0, active: false,
        // Time-to-live (ms); 0 = no expiry. Splash droplets are
        // short-lived cosmetics.
        ttl: 0,
        // Index in the pool (set at spawn), so recycling is O(1).
        poolIdx: -1,
        // Wall-stick state: id of the surface whose side the flake is
        // plastered against, and -1/+1 for its left/right wall.
        stickId: null,
        stickSide: 0,
        // Snow mass this flake deposits on landing. 0 = unspecified:
        // the consumer applies its own per-flake default.
        mass: 0,
    };
}

/**
 * Pool-based particle system. spawn() recycles dead records; step()
 * integrates with anti-tunneling substeps and reports landings (snow
 * hitting an exposed surface) and splashes (rain hitting an exposed
 * surface). Both event lists are consumed by the caller before the next
 * step() - they are cleared and refilled each step.
 *
 * Surfaces: { id, kind, x, y, w, h, exposed } - the caller includes a
 * virtual 'ground' surface at the screen bottom so particles die there.
 */
export class ParticleSystem {
    constructor({ budget = 400 } = {}) {
        this._budget = Math.max(1, budget | 0);
        this._pool = [];
        this._free = [];
        this._activeCount = 0;
        this._landings = [];
        this._splashes = [];
    }

    spawn(type, x, y, vx, vy, { force = false, ttl = 0, mass = 0, noWind = false } = {}) {
        if (this._activeCount >= this._budget) {
            if (!force)
                return false;
            // Event flakes (fall-off, shake-off, close-drop) must never
            // vanish with a full budget: evict the oldest active particle.
            let oldest = null;
            for (const p of this._pool) {
                if (p.active && (oldest === null || p.life > oldest.life))
                    oldest = p;
            }
            if (oldest === null)
                return false;
            this._kill(oldest);
        }
        let idx;        if (this._free.length > 0) {
            idx = this._free.pop();
        } else if (this._pool.length < this._budget) {
            idx = this._pool.length;
            this._pool.push(makeParticle());
        } else {
            return false;
        }
        const p = this._pool[idx];
        p.poolIdx = idx;
        const fallRange = type === ParticleType.RAIN ? RAIN_FALL : SNOW_FALL;
        p.type = type;
        p.x = x;
        p.y = y;
        p.vx = vx;
        p.vy = vy;
        p.fall = fallRange[0] + Random.next() * (fallRange[1] - fallRange[0]);
        p.life = 0;
        p.ttl = ttl || 0;
        p.stickId = null;
        p.stickSide = 0;
        p.mass = mass;
        // Slide-off snow: no wind drag while falling (the wind
        // never alters the fall; the tumble impulse is all it has).
        p.noWind = noWind;
        p.active = true;
        this._activeCount++;
        return true;
    }

    setBudget(n) {
        this._budget = Math.max(1, n | 0);
    }

    get budget() {
        return this._budget;
    }

    size() {
        return this._activeCount;
    }

    get poolSize() {
        return this._pool.length;
    }

    get particles() {
        return this._pool;
    }

    get landings() {
        return this._landings;
    }

    get splashes() {
        return this._splashes;
    }

    _kill(p) {
        p.active = false;
        this._activeCount--;
        this._free.push(p.poolIdx);
    }

    _findSurface(surfaces, id) {
        for (const s of surfaces)
            if (s.id === id)
                return s;
        return null;
    }

    step(dtMs, wind, surfaces, bounds) {
        this._landings.length = 0;
        this._splashes.length = 0;
        if (!Number.isFinite(dtMs) || dtMs <= 0)
            return;

        const wx = wind ? wind.vx : 0;
        const wy = wind ? wind.vy : 0;
        const dt = dtMs / 1000;
        // Culling margin around the screen bounds: flakes blown just past
        // the edge get a moment to come back; ones far outside die.
        const margin = 64;

        for (const p of this._pool) {
            if (!p.active)
                continue;

            if (bounds) {
                if (p.x < bounds.minX - margin || p.x > bounds.maxX + margin ||
                    p.y > bounds.maxY + margin ||
                    (bounds.minY !== undefined && p.y < bounds.minY - margin)) {
                    this._kill(p);
                    continue;
                }
            }

            const isRain = p.type === ParticleType.RAIN;
            const drag = isRain ? RAIN_DRAG : SNOW_DRAG;
            const windK = isRain ? RAIN_WIND_K : SNOW_WIND_K;

            // Cosmetic splash droplet: pure ballistic motion under
            // gravity - no wind drag, no collisions, no wall stick.
            // It is a visual effect, not weather mass, and dies at its
            // ttl.
            if (p.type === ParticleType.SPLASH) {
                p.vy += SPLASH_GRAVITY * dt;
                p.life += dtMs;
                if (p.ttl > 0 && p.life >= p.ttl) {
                    this._kill(p);
                    continue;
                }
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                continue;
            }

            // Wall-stick maintenance: a flake plastered against a
            // window side ignores wind and slides straight down. It
            // rides the wall if the window drifts slowly, releases if
            // the window is flung, and frees itself once it slides past
            // the band (or the window/surface disappears).
            if (p.stickId) {
                const s = this._findSurface(surfaces, p.stickId);
                if (!s || !s.exposed || p.y < s.y || p.y >= s.y + s.h) {
                    p.stickId = null;
                } else {
                    const wallX = p.stickSide < 0 ? s.x : s.x + s.w;
                    if (Math.abs(wallX - p.x) > 4) {
                        p.stickId = null;
                    } else {
                        p.x = wallX;
                    }
                }
            }

            if (p.stickId) {
                p.vx = 0;
                p.vy = p.fall;
            } else if (p.noWind) {
                // Falls straight: keeps its tumble impulse, no drag
                // toward the wind, terminal speed is its own fall.
                p.vy = p.fall;
            } else {
                p.vx += (wx - p.vx) * Math.min(1, drag * dt);
                p.vy = p.fall + wy * windK;
            }
            p.life += dtMs;

            const speed = Math.max(Math.abs(p.vx), Math.abs(p.vy));
            let substeps = Math.ceil((speed * dt) / MAX_SUBSTEP_PX);
            if (substeps > MAX_SUBSTEPS)
                substeps = MAX_SUBSTEPS;
            else if (substeps < 1)
                substeps = 1;
            const sdt = dt / substeps;

            for (let s = 0; s < substeps; s++) {
                const prevY = p.y;
                const prevX = p.x;
                p.x += p.vx * sdt;
                p.y += p.vy * sdt;

                // Side walls: a flake blown against a window's flank
                // sticks to the wall and slides down it, ignoring wind
                // until it leaves the window band.
                if (p.vx !== 0) {
                    for (const surf of surfaces) {
                        if (!surf.exposed || !surf.h)
                            continue;
                        if (p.y < surf.y || p.y >= surf.y + surf.h)
                            continue;
                        const left = surf.x;
                        const right = surf.x + surf.w;
                        if (prevX <= left && p.x > left && p.x < right) {
                            p.x = left;
                            p.vx = 0;
                            p.stickId = surf.id;
                            p.stickSide = -1;
                            break;
                        } else if (prevX >= right && p.x < right && p.x > left) {
                            p.x = right;
                            p.vx = 0;
                            p.stickId = surf.id;
                            p.stickSide = 1;
                            break;
                        }
                    }
                }

                if (p.vy <= 0)
                    continue;
                for (const surf of surfaces) {
                    if (!surf.exposed)
                        continue;
                    if (prevY < surf.y && p.y >= surf.y &&
                        p.x >= surf.x && p.x <= surf.x + surf.w) {
                        if (isRain) {
                            this._splashes.push({ x: p.x, y: surf.y, surfaceId: surf.id });
                        } else {
                            this._landings.push({ surfaceId: surf.id, x: p.x, type: p.type,
                                mass: p.mass });
                        }
                        this._kill(p);
                        break;
                    }
                }
                if (!p.active)
                    break;
            }
        }
    }
}
