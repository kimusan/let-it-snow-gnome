import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import St from 'gi://St';
import Cairo from 'cairo';
import { ParticleType } from '../weather/particles.js';
import { SNOW_MAX_DEPTH } from '../weather/accumulation.js';
import { sideStreakLength, cornerTaper, cornerDrape, CORNER_INSET, CORNER_DROP } from './renderer.js';

// Snow pile canvas: PROFILE_MAX_DEPTH above the edge line plus
// CORNER_DROP below it, where the draped pile ends hang over
// rounded corners. The canvas's bottom is the edge line plus the
// droop; the edge line itself sits at PROFILE_MAX_DEPTH from the
// top. The profile simulation caps piles at SNOW_MAX_DEPTH - the
// tallest drawn pile, one pixel below the edge line - so the
// canvas holds exactly one pixel of headroom above any pile the
// sim can produce.
const PROFILE_MAX_DEPTH = SNOW_MAX_DEPTH + 1;
const PROFILE_CANVAS_H = PROFILE_MAX_DEPTH + CORNER_DROP;
const SNOW_TEX = 10;
const RAIN_TEX_W = 4;
const RAIN_TEX_H = 18;
const SPLASH_TEX = 4;
// Side streaks: width (px) and the minimum flow length (px) below
// which the streak is not worth an actor.
const STREAK_WIDTH = 4;
const STREAK_MIN_PX = 2;
// The water sheen is drawn as a thin film, not with its full
// simulation depth: the profile keeps water up to waterLimit (6px)
// to time overflow and drips, but a 6px raised band reads as piled
// water, not a film.
const WATER_FILM_MAX_PX = 3;

/**
 * Particle textures are generated as premultiplied RGBA pixels in JS
 * and uploaded once via Clutter.Image (Mutter's Clutter has no Canvas;
 * St.DrawingArea repaint-per-frame would be too slow for particles).
 * If image creation fails for any reason we fall back to plain colored
 * actors so weather still renders - the journal records which path.
 */
function makeBlobImage(size, r, g, b) {
    const pixels = new Uint8Array(size * size * 4);
    const half = size / 2;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = x - half + 0.5;
            const dy = y - half + 0.5;
            const d = Math.sqrt(dx * dx + dy * dy) / half;
            const alpha = d >= 1 ? 0 : Math.round(255 * (1 - d * d));
            const i = (y * size + x) * 4;
            const premul = Math.round(r * alpha);
            pixels[i] = premul;
            pixels[i + 1] = Math.round(g * alpha);
            pixels[i + 2] = Math.round(b * alpha);
            pixels[i + 3] = alpha;
        }
    }
    const image = new Clutter.Image();
    image.set_data(pixels, Cogl.PixelFormat.RGBA_8888_PRE, size, size, size * 4);
    return image;
}

function makeStreakImage(width, height) {
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        // Fade in from the top, peak in the middle, out at the tip.
        const t = y / height;
        const alpha = Math.round(255 * Math.sin(Math.PI * Math.min(1, t * 1.2)) * 0.7);
        for (let x = 0; x < width; x++) {
            const edge = x === 0 || x === width - 1 ? 0.6 : 1;
            const a = Math.round(alpha * edge);
            const i = (y * width + x) * 4;
            pixels[i] = Math.round(0.6 * a);
            pixels[i + 1] = Math.round(0.75 * a);
            pixels[i + 2] = a;
            pixels[i + 3] = a;
        }
    }
    const image = new Clutter.Image();
    image.set_data(pixels, Cogl.PixelFormat.RGBA_8888_PRE, width, height, width * 4);
    return image;
}

/**
 * Draws the weather into the per-monitor stage actors. Particles are a
 * lazily-grown pool of small actors sharing uploaded textures; profiles
 * are one St.DrawingArea per surface, repainted only when the
 * controller marks them dirty.
 */
export class ClutterRenderer {
    constructor(stage) {
        this._stage = stage;
        this._particleActors = [];
        this._profileAreas = new Map(); // id -> {area, profile, monitor}
        this._pilesVisible = true;
        // Monitor bounds cached once per frame in plain JS: reading
        // actor geometry through GObject cost several FFI calls per
        // particle in _monitorAt, which kept the render phase above
        // the watchdog's recovery bar during normal use.
        this._bounds = [];
        this._boundsByIndex = [];
        // Corner drape (fake rounded-corner support): pile ends hang
        // below the edge line. Default on; live-toggled via settings.
        this._cornerDrape = true;
        try {
            this._snowTex = makeBlobImage(SNOW_TEX, 1, 1, 1);
            this._rainTex = makeStreakImage(RAIN_TEX_W, RAIN_TEX_H);
            this._splashTex = makeBlobImage(SPLASH_TEX, 0.55, 0.72, 0.95);
            this._textured = true;
        } catch (e) {
            this._textured = false;
            console.warn(`[let-it-snow] texture upload failed, using plain actors: ${e}`);
        }
    }

    _monitorAt(x, y) {
        const bounds = this._bounds;
        for (let i = 0; i < bounds.length; i++) {
            const b = bounds[i];
            if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)
                return b.index;
        }
        return -1;
    }

    _monitorActor(index) {
        return this._stage.monitorActors.get(index);
    }

    _applyParticleLook(actor, type) {
        if (this._textured) {
            actor.content =
                type === ParticleType.RAIN ? this._rainTex :
                type === ParticleType.SPLASH ? this._splashTex :
                this._snowTex;
        } else {
            actor.background_color = type === ParticleType.SNOW
                ? Clutter.Color.from_string('rgba(255,255,255,0.8)')[1]
                : Clutter.Color.from_string('rgba(153,191,240,0.7)')[1];
        }
    }

    _ensureParticleActor(i) {
        while (this._particleActors.length <= i) {
            const actor = new Clutter.Actor({
                reactive: false,
                visible: false,
                width: SNOW_TEX,
                height: SNOW_TEX,
            });
            actor._letItSnowMonitor = 0;
            actor._letItSnowType = null;
            actor._lisVisible = false;
            actor._lisHalfW = SNOW_TEX / 2;
            actor._lisHalfH = SNOW_TEX / 2;
            const first = this._monitorActor(0);
            if (first)
                first.add_child(actor);
            this._particleActors.push(actor);
        }
        return this._particleActors[i];
    }

    beginFrame() {
        // Refresh the cached monitor bounds: a handful of FFI reads per
        // frame instead of several per particle.
        this._bounds.length = 0;
        this._boundsByIndex.length = 0;
        for (const [index, actor] of this._stage.monitorActors) {
            const b = {
                index,
                actor,
                x: actor.x,
                y: actor.y,
                w: actor.width,
                h: actor.height,
            };
            this._bounds.push(b);
            this._boundsByIndex[index] = b;
        }
    }

    drawParticles(particles) {
        let i = 0;
        for (const p of particles) {
            if (!p.active)
                continue;
            const actor = this._ensureParticleActor(i);
            const monitor = this._monitorAt(p.x, p.y);
            if (monitor === -1) {
                if (actor._lisVisible) {
                    actor.visible = false;
                    actor._lisVisible = false;
                }
            } else {
                if (actor._letItSnowMonitor !== monitor) {
                    const parent = this._boundsByIndex[monitor]?.actor;
                    if (parent) {
                        parent.add_child(actor);
                        actor._letItSnowMonitor = monitor;
                    }
                }
                const mb = this._boundsByIndex[actor._letItSnowMonitor];
                if (actor._letItSnowType !== p.type) {
                    this._applyParticleLook(actor, p.type);
                    actor._letItSnowType = p.type;
                    if (p.type === ParticleType.RAIN) {
                        actor.set_size(RAIN_TEX_W, RAIN_TEX_H);
                        actor._lisHalfW = RAIN_TEX_W / 2;
                        actor._lisHalfH = RAIN_TEX_H / 2;
                    } else if (p.type === ParticleType.SPLASH) {
                        actor.set_size(SPLASH_TEX, SPLASH_TEX);
                        actor._lisHalfW = SPLASH_TEX / 2;
                        actor._lisHalfH = SPLASH_TEX / 2;
                    } else {
                        actor.set_size(SNOW_TEX, SNOW_TEX);
                        actor._lisHalfW = SNOW_TEX / 2;
                        actor._lisHalfH = SNOW_TEX / 2;
                    }
                }
                // Exactly one FFI call per particle per tick. Every
                // GObject property read or write costs ~10us through
                // GJS, and at 30fps x N particles that dominated the
                // render phase (journal: 2.4ms for ~50 particles); the
                // sizes come from JS constants, visibility from a JS
                // shadow, so only the translation goes through FFI.
                actor.set_translation(
                    Math.round(p.x - mb.x - actor._lisHalfW),
                    Math.round(p.y - mb.y - actor._lisHalfH),
                    0
                );
                if (!actor._lisVisible) {
                    actor.visible = true;
                    actor._lisVisible = true;
                }
            }
            i++;
        }
        // Hide the rest of the pool.
        for (; i < this._particleActors.length; i++) {
            const actor = this._particleActors[i];
            if (actor._lisVisible) {
                actor.visible = false;
                actor._lisVisible = false;
            }
        }
    }

    syncSurfaces(surfaceMap) {
        const seen = new Set();
        for (const [id, { rect, profile }] of surfaceMap) {
            seen.add(id);
            const monitor = rect.monitor ?? 0;
            const ma = this._monitorActor(monitor);
            if (!ma)
                continue;
            let entry = this._profileAreas.get(id);
            if (!entry) {
                const area = new St.DrawingArea({
                    reactive: false,
                    width: rect.w,
                    height: PROFILE_CANVAS_H,
                });
                entry = { area, profile: null, monitor, streakL: null, streakR: null };
                area.visible = this._pilesVisible;
                // GNOME 46 St: the repaint signal carries no parameters;
                // the Cairo context comes from get_context().
                area.connect('repaint', a => this._drawProfileCairo(a, entry));
                ma.add_child(area);
                this._profileAreas.set(id, entry);
            }
            if (entry.area.width !== rect.w)
                entry.area.set_size(rect.w, PROFILE_CANVAS_H);
            if (entry.monitor !== monitor) {
                entry.monitor = monitor;
                const maNew = this._monitorActor(monitor);
                maNew?.add_child(entry.area);
                for (const key of ['streakL', 'streakR']) {
                    if (entry[key])
                        maNew?.add_child(entry[key]);
                }
            }
            const ma2 = this._monitorActor(entry.monitor);
            entry.area.set_position(rect.x - ma2.x, rect.y - ma2.y - PROFILE_MAX_DEPTH);
            this._syncStreaks(entry, rect, profile, ma2);
        }
        for (const [id, entry] of [...this._profileAreas]) {
            if (!seen.has(id)) {
                entry.area.destroy();
                for (const key of ['streakL', 'streakR']) {
                    if (entry[key])
                        entry[key].destroy();
                }
                this._profileAreas.delete(id);
            }
        }
    }

    /**
     * Water overflow runs down the window's side edges: one thin
     * translucent line per side, hanging from the top corner, its
     * length proportional to that side's flow. Positions and heights
     * are cached in JS shadows so unchanged streaks cost no FFI.
     */
    _syncStreaks(entry, rect, profile, monitorActor) {
        // Streaks hang from just below the corner arc, not the rect
        // corner: rounded CSD windows have no surface up there.
        this._syncOneStreak(entry, 'streakL',
            sideStreakLength(profile ? profile.leftFlow : 0),
            rect.x, rect.y + CORNER_INSET, monitorActor);
        this._syncOneStreak(entry, 'streakR',
            sideStreakLength(profile ? profile.rightFlow : 0),
            rect.x + rect.w - STREAK_WIDTH, rect.y + CORNER_INSET, monitorActor);
    }

    _syncOneStreak(entry, key, len, x, y, monitorActor) {
        if (len < STREAK_MIN_PX) {
            const streak = entry[key];
            if (streak?._lisFlowVisible) {
                streak._lisFlowVisible = false;
                streak.visible = false;
            }
            return;
        }
        let streak = entry[key];
        if (!streak) {
            streak = new Clutter.Actor({
                reactive: false,
                visible: false,
                width: STREAK_WIDTH,
                height: STREAK_MIN_PX,
            });
            streak.background_color =
                Clutter.Color.from_string('rgba(140,180,235,0.55)')[1];
            streak._lisFlowVisible = false;
            streak._lisLen = -1;
            streak._lisX = NaN;
            streak._lisY = NaN;
            entry[key] = streak;
            monitorActor.add_child(streak);
        }
        if (streak._lisX !== x || streak._lisY !== y) {
            streak.set_position(x - monitorActor.x, y - monitorActor.y);
            streak._lisX = x;
            streak._lisY = y;
        }
        if (Math.abs(streak._lisLen - len) > 4) {
            streak.set_height(Math.round(len));
            streak._lisLen = len;
        }
        streak._lisFlowVisible = true;
        if (this._pilesVisible && !streak.visible)
            streak.visible = true;
    }

    /**
     * Hide or show all pile overlays. Piles are hidden while the
     * overview is up (window thumbnails get no snow ledges) and
     * restored when it has fully closed. Particles keep falling.
     * Side streaks follow the same rule - thumbnails get no water
     * lines either.
     */
    setPilesVisible(visible) {
        this._pilesVisible = !!visible;
        for (const [, entry] of this._profileAreas) {
            try {
                entry.area.visible = this._pilesVisible;
                for (const key of ['streakL', 'streakR']) {
                    const streak = entry[key];
                    if (streak)
                        streak.visible = this._pilesVisible && streak._lisFlowVisible;
                }
            } catch (e) {
                // an area destroyed mid-iteration is simply gone
            }
        }
    }

    /**
     * Toggle the corner drape (fake rounded-corner support). Repaints
     * every pile immediately: a settings flip must show at once, not
     * at the next dirty-marked tick.
     */
    setCornerDrape(enabled) {
        this._cornerDrape = !!enabled;
        for (const [, entry] of this._profileAreas) {
            try {
                entry.area.queue_repaint();
            } catch (e) {
                // an area destroyed mid-iteration is simply gone
            }
        }
    }

    drawProfile(id, profile) {
        const entry = this._profileAreas.get(id);
        if (!entry)
            return;
        entry.profile = profile;
        entry.area.queue_repaint();
    }

    _drawProfileCairo(area, entry) {
        const profile = entry.profile;
        if (!profile)
            return;
        try {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            const n = profile.columnCount;
            const res = profile.resolution;
            // The window's top edge line inside the canvas; the space
            // below it exists only for the corner drape.
            const edgeY = h - CORNER_DROP;

            // Snow. With the drape on, the pile keeps full height to
            // the corners and its ends droop below the edge line -
            // snow overhanging a roof edge - which covers a rounded
            // CSD corner's cut. With it off, the pile tapers to
            // nothing at the corners so nothing sticks out over the
            // cut at all.
            cr.setSourceRGBA(0.97, 0.99, 1, 0.96);
            cr.moveTo(0, edgeY);
            if (this._cornerDrape) {
                for (let i = 0; i < n; i++) {
                    const x = Math.min(i * res, w);
                    cr.lineTo(x, edgeY - Math.min(profile.heightAt(i * res), edgeY - 1));
                }
                // Down the right end, then trace the bottom (with the
                // droop) back to the left corner.
                cr.lineTo(w, edgeY + cornerDrape(w, w, profile.heightAt((n - 1) * res)));
                for (let i = n - 1; i >= 0; i--) {
                    const x = Math.min(i * res, w);
                    cr.lineTo(x, edgeY + cornerDrape(x, w, profile.heightAt(i * res)));
                }
                // The reverse loop ends at the left corner's droop;
                // closePath draws the left edge back up to the start.
            } else {
                for (let i = 0; i < n; i++) {
                    const x = Math.min(i * res, w);
                    const scale = cornerTaper(x, w);
                    cr.lineTo(x, edgeY - Math.min(profile.heightAt(i * res) * scale, edgeY - 1));
                }
                cr.lineTo(w, edgeY);
            }
            cr.closePath();
            cr.fill();

            // Water: a translucent film riding on top of the snow
            // line, drawn thin (WATER_FILM_MAX_PX) regardless of the
            // simulated depth, which only exists to time overflow.
            // Water does not drape; it ends at the edge line.
            let anyWater = false;
            for (let i = 0; i < n; i++) {
                if (profile.waterHeightAt(i * res) > 0) {
                    anyWater = true;
                    break;
                }
            }
            if (anyWater) {
                cr.setSourceRGBA(0.45, 0.65, 0.9, 0.4);
                cr.moveTo(0, edgeY);
                for (let i = 0; i < n; i++) {
                    const x = Math.min(i * res, w);
                    const scale = this._cornerDrape ? 1 : cornerTaper(x, w);
                    const snow = Math.min(profile.heightAt(i * res) * scale, edgeY - 1);
                    const water = Math.min(
                        profile.waterHeightAt(i * res) * scale, WATER_FILM_MAX_PX);
                    cr.lineTo(x, edgeY - snow - water);
                }
                cr.lineTo(w, edgeY);
                cr.closePath();
                cr.fill();
            }
        } catch (e) {
            // A paint-time throw must not spam the journal every frame.
            if (!this._profileDrawErrorLogged) {
                this._profileDrawErrorLogged = true;
                console.warn(`[let-it-snow] profile draw failed: ${e}`);
            }
        }
    }

    endFrame() {
    }

    clear() {
        for (const [, entry] of this._profileAreas) {
            try {
                entry.area.destroy();
            } catch (e) {
                console.warn(`[let-it-snow] profile area destroy failed: ${e.message}`);
            }
            for (const key of ['streakL', 'streakR']) {
                try {
                    entry[key]?.destroy();
                } catch (e) {
                    console.warn(`[let-it-snow] streak destroy failed: ${e.message}`);
                }
            }
        }
        this._profileAreas.clear();
        for (const actor of this._particleActors) {
            try {
                actor.destroy();
            } catch (e) {
                console.warn(`[let-it-snow] particle actor destroy failed: ${e.message}`);
            }
        }
        this._particleActors.length = 0;
    }
}
