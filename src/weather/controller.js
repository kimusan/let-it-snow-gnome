// Pure module: no gi:// imports, runs under plain gjs.

import { WindModel } from './wind.js';
import { ParticleSystem, ParticleType, Random } from './particles.js';
import { DepthProfile } from './accumulation.js';
import { shakeIntensity } from './shakeoff.js';

// Spawn rate (particles per second) at a 1920 px wide spawn rect,
// scaled by actual width. Tuning constants; watchdog caps the total.
const INTENSITY_SPAWNS_PER_SEC = { light: 10, medium: 40, heavy: 150 };
const REFERENCE_WIDTH = 1920;
// How much depth one landing adds to a profile column (px).
const SNOW_PER_FLAKE = 1.0;
const WATER_PER_DROP = 0.4;
// Upper bound on one tick's dt: suspend/resume must not explode the
// simulation; longer gaps simply lose time.
const MAX_TICK_MS = 250;
// Pile overlays repaint at most this often (ms). Piles evolve slowly
// (one landing adds a pixel), but a landing marks the profile dirty
// every tick - and a wide pile's Cairo repaint was most of the render
// phase. 10Hz is visually identical for snow creep.
const PROFILE_REDRAW_MS = 100;
// Failures tolerated before the effect disables itself.
const MAX_FAILURES = 3;
// Splash crowns: droplets tossed up per rain impact, their speed
// ranges (px/s) and lifetime (ms). Cosmetic only - no weather mass.
const CROWN_DROPLETS = 3;
const CROWN_SPREAD = 160;
const CROWN_UP_MIN = 80;
const CROWN_UP_RANGE = 160;
const CROWN_TTL_MS = 350;

/**
 * Owns the whole simulation: wind, particles, per-surface profiles.
 * Pure - the shell glue calls tick() from a timer and forwards window
 * events; the renderer is injected. Every tick is exception-contained:
 * after MAX_FAILURES the controller sets .failed and stops doing work.
 */
export class WeatherController {
    constructor({ renderer, settings, spawnRects }) {
        this._renderer = renderer;
        this._settings = { ...settings };
        this._spawnRects = spawnRects.map(r => ({ ...r }));
        this._wind = this._makeWind();
        this._particles = new ParticleSystem({ budget: this._settings.budget });
        this._profiles = new Map(); // surfaceId -> { surface, profile }
        this._pausedMonitors = new Set();
        this._overviewVisible = false;
        this._spawnAcc = new Array(this._spawnRects.length).fill(0);
        // Reused per-tick scratch (no hot-loop allocations).
        this._colliders = [];
        this._failures = 0;
        this._clearedWhileDisabled = false;
        this.failed = false;
        // Simulation clock (ms) accumulated from tick dt - pile redraw
        // throttling keys off it, keeping tests deterministic and
        // suspend gaps harmless.
        this._clockMs = 0;
        // Per-tick phase costs (ms) for the perf journal line; coarse
        // Date.now resolution is fine for millisecond-scale phases.
        this.lastSimMs = 0;
        this.lastRenderMs = 0;
    }

    _makeWind() {
        const s = this._settings;
        return new WindModel({
            strength: s.windStrength,
            directionMode: s.windDirectionMode,
            directionDeg: s.windDirection,
            gusts: s.gusts,
            seed: 1,
        });
    }

    applySettings(snapshot) {
        const typeChanged = this._settings.type !== snapshot.type;
        // Rebuilding the wind resets drift and gust envelope - the
        // watchdog applies budget changes every few seconds under load,
        // so the wind model must survive settings calls that only
        // touch unrelated fields.
        const windChanged =
            this._settings.windStrength !== snapshot.windStrength ||
            this._settings.windDirectionMode !== snapshot.windDirectionMode ||
            this._settings.windDirection !== snapshot.windDirection ||
            this._settings.gusts !== snapshot.gusts;
        this._settings = { ...snapshot };
        if (windChanged)
            this._wind = this._makeWind();
        this._particles.setBudget(snapshot.budget);
        if (typeChanged) {
            // Switching weather type must not leave the old type's
            // deposits behind: shed everything as free particles.
            for (const [id, entry] of this._profiles) {
                const flakes = entry.profile.detach(1, 0, 0);
                for (const f of flakes) {
                    this._particles.spawn(
                        ParticleType.SNOW,
                        entry.surface.x + f.x,
                        entry.surface.y + f.y,
                        f.vx,
                        f.vy,
                        { force: true }
                    );
                }
                entry.profile.drainWater();
                entry.profile.isDirty = true;
            }
        }
    }

    setPaused(monitorIndex, paused) {
        if (paused)
            this._pausedMonitors.add(monitorIndex);
        else
            this._pausedMonitors.delete(monitorIndex);
    }

    /**
     * Replace the spawn rects (monitor hotplug: the new monitor set
     * may have different geometry and count). Accumulators reset so
     * no half-spawned backlog from the old rects leaks into the new.
     */
    setSpawnRects(rects) {
        this._spawnRects = rects.map(r => ({ ...r }));
        this._spawnAcc = new Array(this._spawnRects.length).fill(0);
    }

    /**
     * While the overview is visible windows shrink to thumbnails; pile
     * profiles must keep their geometry so piles survive the round-trip
     * without being resampled down and back up.
     */
    setOverviewVisible(visible) {
        this._overviewVisible = !!visible;
    }

    onSurfacesChanged(surfaces) {
        const next = new Set(surfaces.map(s => s.id));
        for (const s of surfaces) {
            const entry = this._profiles.get(s.id);
            if (entry) {
                // Position follows the surface; a real width change
                // resamples the pile mass-preservingly (window resize).
                entry.surface = s;
                entry.covered = s.covered || [];
                if (!this._overviewVisible &&
                    Math.abs(s.w - entry.profile.width) > 2)
                    entry.profile.resizeTo(s.w);
                // Snow under a window that slid over the edge is
                // scraped in _tickInner - after slumping, immediately
                // before the draw, so the slumped-into-gap snow cannot
                // be painted over the occluder.
            } else {
                this._profiles.set(s.id, {
                    surface: s,
                    profile: new DepthProfile({ width: s.w }),
                    covered: s.covered || [],
                    // -Infinity: the first dirty pile draws immediately.
                    lastDrawMs: -Infinity,
                });
            }
        }
        for (const id of [...this._profiles.keys()]) {
            if (!next.has(id))
                this.onSurfaceRemoved(id);
        }
    }

    onSurfaceRemoved(id) {
        const entry = this._profiles.get(id);
        if (!entry)
            return;
        // Piles never vanish with the window: the snow drops as flakes.
        if (this._settings.collectOnWindows && entry.profile.totalSnow() > 0) {
            const flakes = entry.profile.detach(1, 0, 0);
            for (const f of flakes) {
                this._particles.spawn(
                    ParticleType.SNOW,
                    entry.surface.x + f.x,
                    entry.surface.y + f.y,
                    f.vx,
                    f.vy,
                    { force: true }
                );
            }
        }
        this._profiles.delete(id);
    }

    /** The DepthProfile of a live surface, or null (gnome layer). */
    profileFor(id) {
        const entry = this._profiles.get(id);
        return entry ? entry.profile : null;
    }

    /** Live wind velocity in px/s (gnome layer: gust signal for
     * the hat event and weather-keyed walks). Reused object - do
     * not retain. */
    get windVelocity() {
        return this._wind.velocity;
    }

    /**
     * A loose event flake entering the particle system from outside
     * the weather loop (a gnome tossing a shovel-load over his
     * shoulder). Force-spawned like other event flakes so it never
     * vanishes with a full budget; it lands as real snow.
     */
    spawnEventFlake(x, y, vx, vy, mass = 0) {
        if (this.failed)
            return;
        this._particles.spawn(ParticleType.SNOW, x, y, vx, vy,
            { force: true, mass });
    }

    /**
     * Shake-off: a window moving faster than the shake threshold sheds a
     * proportional fraction of its pile as flakes carrying the window's
     * velocity, and flings the water sheen off as loose droplets. No-op
     * for surfaces that do not exist or speeds below the threshold;
     * fully disabled when the shakeoff setting is off.
     */
    applyWindowMotion(id, { vx = 0, vy = 0, speed = 0 } = {}) {
        if (this.failed || !this._settings.shakeoff)
            return;
        const intensity = shakeIntensity(speed);
        if (intensity <= 0)
            return;
        const entry = this._profiles.get(id);
        if (!entry)
            return;
        if (entry.profile.totalSnow() > 0) {
            const flakes = entry.profile.detach(intensity, vx, vy);
            for (const f of flakes) {
                this._particles.spawn(
                    ParticleType.SNOW,
                    entry.surface.x + f.x,
                    entry.surface.y + f.y,
                    f.vx,
                    f.vy,
                    { force: true }
                );
            }
        }
        // Water slides off a flung window as loose droplets; they carry
        // the window's horizontal impulse, then fall at rain speed.
        const drops = entry.profile.shedWater(intensity);
        for (const d of drops) {
            this._particles.spawn(
                ParticleType.RAIN,
                entry.surface.x + d.x,
                entry.surface.y - 2,
                vx,
                0,
                { force: true }
            );
        }
    }

    onFreeEvent(event, entry) {
        if (event.type === 'fall-off') {
            // The slab leaves the pile's BOTTOM - at the edge line,
            // like water drips - carrying its real mass so it lands
            // as snow below, and falling wind-free.
            this._particles.spawn(
                ParticleType.SNOW,
                entry.surface.x + event.x,
                entry.surface.y - 2,
                event.vx,
                event.vy,
                { force: true, mass: event.amount, noWind: true }
            );
        } else if (event.type === 'drip') {
            this._particles.spawn(
                ParticleType.RAIN,
                entry.surface.x + event.x,
                entry.surface.y + entry.surface.h,
                event.vx,
                0,
                { force: true }
            );
        }
    }

    tick(dtMs) {
        if (this.failed)
            return;
        try {
            this._tickInner(dtMs);
        } catch (e) {
            this._failures++;
            console.warn(`[let-it-snow] tick failed (${this._failures}/${MAX_FAILURES}): ${e}`);
            if (this._failures >= MAX_FAILURES) {
                this.failed = true;
                try {
                    this._renderer.clear();
                } catch (e2) {
                    console.warn(`[let-it-snow] clear after failure also failed: ${e2}`);
                }
            }
        }
    }

    _tickInner(dtMsRaw) {
        if (!Number.isFinite(dtMsRaw) || dtMsRaw <= 0)
            return;
        const dtMs = Math.min(dtMsRaw, MAX_TICK_MS);
        const dt = dtMs / 1000;
        const s = this._settings;
        this._clockMs += dtMs;

        // Weather disabled: clear once, render nothing. Piles stay in
        // the profiles and redraw when the weather is re-enabled.
        if (!s.enabled) {
            if (!this._clearedWhileDisabled) {
                this._renderer.clear();
                this._clearedWhileDisabled = true;
            }
            return;
        }
        if (this._clearedWhileDisabled) {
            this._clearedWhileDisabled = false;
            for (const entry of this._profiles.values())
                entry.profile.isDirty = true;
        }

        this._wind.update(dtMs);

        const simStart = Date.now();

        // Spawn from each non-paused monitor's rect.
        const type = s.type === 'rain' ? ParticleType.RAIN : ParticleType.SNOW;
        const rate = INTENSITY_SPAWNS_PER_SEC[s.intensity] || INTENSITY_SPAWNS_PER_SEC.medium;
        for (let i = 0; i < this._spawnRects.length; i++) {
            const rect = this._spawnRects[i];
            if (this._pausedMonitors.has(rect.monitor))
                continue;
            this._spawnAcc[i] += rate * (rect.w / REFERENCE_WIDTH) * dt;
            while (this._spawnAcc[i] >= 1) {
                const spawned = this._particles.spawn(
                    type,
                    rect.x + Random.next() * rect.w,
                    rect.y + Random.next() * Math.min(rect.h, 40),
                    0,
                    0
                );
                this._spawnAcc[i] -= 1;
                if (!spawned) {
                    this._spawnAcc[i] = 0; // budget full; drop the backlog
                    break;
                }
            }
        }

        // Colliders: window/panel/icon surfaces plus a ground per monitor.
        const colliders = this._colliders;
        colliders.length = 0;
        for (const entry of this._profiles.values())
            colliders.push(entry.surface);
        for (let i = 0; i < this._spawnRects.length; i++) {
            const r = this._spawnRects[i];
            colliders.push({ id: `ground-${i}`, x: r.x, y: r.y + r.h, w: r.w, exposed: true });
        }

        // Culling bounds: the union of all spawn rects. Flakes blown off
        // the screen die instead of living forever and starving the pool -
        // including upward: a strong fixed updraft must not fill the pool
        // with immortal off-screen flakes.
        const bounds = this._spawnRects.length > 0 ? {
            minX: Math.min(...this._spawnRects.map(r => r.x)),
            maxX: Math.max(...this._spawnRects.map(r => r.x + r.w)),
            minY: Math.min(...this._spawnRects.map(r => r.y)),
            maxY: Math.max(...this._spawnRects.map(r => r.y + r.h)),
        } : null;

        this._particles.step(dtMs, this._wind.velocity, colliders, bounds);

        if (s.collectOnWindows) {
            for (const landing of this._particles.landings) {
                const entry = this._profiles.get(landing.surfaceId);
                if (entry) {
                    // Fractional masses carry exactly (event flakes
                    // like gnome tosses); untagged flakes deposit
                    // the default per-flake amount.
                    entry.profile.addSnow(landing.x - entry.surface.x,
                        landing.mass > 0 ? landing.mass : SNOW_PER_FLAKE);
                }
            }
        }
        for (const splash of this._particles.splashes) {
            // Crown: short-lived droplets tossed up from the impact.
            // Visual only, so it happens regardless of collection and
            // never evicts real weather (no force).
            for (let d = 0; d < CROWN_DROPLETS; d++) {
                this._particles.spawn(
                    ParticleType.SPLASH,
                    splash.x,
                    splash.y,
                    (Random.next() - 0.5) * CROWN_SPREAD,
                    -(CROWN_UP_MIN + Random.next() * CROWN_UP_RANGE),
                    { ttl: CROWN_TTL_MS }
                );
            }
            if (s.collectOnWindows) {
                const entry = this._profiles.get(splash.surfaceId);
                if (entry)
                    entry.profile.addWater(splash.x - entry.surface.x, WATER_PER_DROP);
            }
        }

        for (const entry of this._profiles.values()) {
            const events = entry.profile.step(dtMs, this._wind.velocity.vx);
            for (const e of events)
                this.onFreeEvent(e, entry);
        }

        // Occlusion plow: last mutation before the draw. Slumping
        // refills plowed gaps from taller neighbors every step, so
        // running it any earlier would let a wedge of snow be painted
        // over the occluding window. The covered snow is pushed into a
        // bank at the nearest exposed column (plow-style, no loose
        // flakes); if the whole edge is covered, it vanishes. Frozen
        // while the overview is visible, like profile resizing.
        if (!this._overviewVisible) {
            for (const entry of this._profiles.values()) {
                if (entry.covered.length > 0 && entry.profile.hasContent()) {
                    for (const [lo, hi] of entry.covered) {
                        if (entry.profile.hasContentInRange(lo, hi)) {
                            entry.profile.plowCovered(entry.covered);
                            break;
                        }
                    }
                }
            }
        }

        this.lastSimMs = Date.now() - simStart;

        // Draw phase.
        const renderStart = Date.now();
        const surfaceMap = new Map();
        for (const [id, entry] of this._profiles)
            surfaceMap.set(id, { rect: entry.surface, profile: entry.profile });
        this._renderer.beginFrame(dtMs);
        this._renderer.syncSurfaces(surfaceMap);
        this._renderer.drawParticles(this._particles.particles);
        for (const [id, entry] of this._profiles) {
            if (entry.profile.isDirty) {
                if (this._clockMs - (entry.lastDrawMs ?? 0) >= PROFILE_REDRAW_MS) {
                    this._renderer.drawProfile(id, entry.profile);
                    entry.profile.clearDirty();
                    entry.lastDrawMs = this._clockMs;
                }
            }
        }
        this._renderer.endFrame();
        this.lastRenderMs = Date.now() - renderStart;
    }
}
