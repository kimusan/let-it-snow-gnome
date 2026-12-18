import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import St from 'gi://St';
import Cairo from 'cairo';
import { ParticleType } from '../weather/particles.js';

// Snow pile canvas height (px); edgeLimit (40) stays below this.
const PROFILE_MAX_DEPTH = 64;
const SNOW_TEX = 10;
const RAIN_TEX_W = 4;
const RAIN_TEX_H = 18;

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
        try {
            this._snowTex = makeBlobImage(SNOW_TEX, 1, 1, 1);
            this._rainTex = makeStreakImage(RAIN_TEX_W, RAIN_TEX_H);
            this._textured = true;
        } catch (e) {
            this._textured = false;
            console.warn(`[let-it-snow] texture upload failed, using plain actors: ${e}`);
        }
    }

    _monitorAt(x, y) {
        for (const [index, actor] of this._stage.monitorActors) {
            if (x >= actor.x && x <= actor.x + actor.width &&
                y >= actor.y && y <= actor.y + actor.height)
                return index;
        }
        return -1;
    }

    _monitorActor(index) {
        return this._stage.monitorActors.get(index);
    }

    _applyParticleLook(actor, type) {
        if (this._textured) {
            actor.content = type === ParticleType.RAIN ? this._rainTex : this._snowTex;
        } else {
            actor.background_color = type === ParticleType.RAIN
                ? Clutter.Color.from_string('rgba(153,191,240,0.7)')[1]
                : Clutter.Color.from_string('rgba(255,255,255,0.8)')[1];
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
            const first = this._monitorActor(0);
            if (first)
                first.add_child(actor);
            this._particleActors.push(actor);
        }
        return this._particleActors[i];
    }

    beginFrame() {
    }

    drawParticles(particles) {
        let i = 0;
        for (const p of particles) {
            if (!p.active)
                continue;
            const actor = this._ensureParticleActor(i);
            const monitor = this._monitorAt(p.x, p.y);
            if (monitor === -1) {
                actor.visible = false;
            } else {
                if (actor._letItSnowMonitor !== monitor) {
                    const parent = this._monitorActor(monitor);
                    if (parent) {
                        parent.add_child(actor);
                        actor._letItSnowMonitor = monitor;
                    }
                }
                const ma = this._monitorActor(actor._letItSnowMonitor);
                if (actor._letItSnowType !== p.type) {
                    this._applyParticleLook(actor, p.type);
                    actor._letItSnowType = p.type;
                    if (p.type === ParticleType.RAIN) {
                        actor.set_size(RAIN_TEX_W, RAIN_TEX_H);
                    } else {
                        actor.set_size(SNOW_TEX, SNOW_TEX);
                    }
                }
                actor.set_position(
                    p.x - ma.x - actor.width / 2,
                    p.y - ma.y - actor.height / 2
                );
                actor.visible = true;
            }
            i++;
        }
        // Hide the rest of the pool.
        for (; i < this._particleActors.length; i++)
            this._particleActors[i].visible = false;
    }

    syncSurfaces(surfaceMap) {
        const seen = new Set();
        for (const [id, { rect }] of surfaceMap) {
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
                    height: PROFILE_MAX_DEPTH,
                });
                entry = { area, profile: null, monitor };
                area.visible = this._pilesVisible;
                // GNOME 46 St: the repaint signal carries no parameters;
                // the Cairo context comes from get_context().
                area.connect('repaint', a => this._drawProfileCairo(a, entry));
                ma.add_child(area);
                this._profileAreas.set(id, entry);
            }
            if (entry.area.width !== rect.w)
                entry.area.set_size(rect.w, PROFILE_MAX_DEPTH);
            if (entry.monitor !== monitor) {
                entry.monitor = monitor;
                this._monitorActor(monitor)?.add_child(entry.area);
            }
            const ma2 = this._monitorActor(entry.monitor);
            entry.area.set_position(rect.x - ma2.x, rect.y - ma2.y - PROFILE_MAX_DEPTH);
        }
        for (const [id, entry] of [...this._profileAreas]) {
            if (!seen.has(id)) {
                entry.area.destroy();
                this._profileAreas.delete(id);
            }
        }
    }

    /**
     * Hide or show all pile overlays. Piles are hidden while the
     * overview is up (window thumbnails get no snow ledges) and
     * restored when it has fully closed. Particles keep falling.
     */
    setPilesVisible(visible) {
        this._pilesVisible = !!visible;
        for (const [, entry] of this._profileAreas) {
            try {
                entry.area.visible = this._pilesVisible;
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

            // Snow: a smooth white mass growing up from the bottom edge.
            cr.setSourceRGBA(0.97, 0.99, 1, 0.96);
            cr.moveTo(0, h);
            for (let i = 0; i < n; i++) {
                const x = Math.min(i * res, w);
                const y = h - Math.min(profile.heightAt(i * res), h - 1);
                cr.lineTo(x, y);
            }
            cr.lineTo(w, h);
            cr.closePath();
            cr.fill();

            // Water: a translucent sheen riding on top of the snow line.
            let anyWater = false;
            for (let i = 0; i < n; i++) {
                if (profile.waterHeightAt(i * res) > 0) {
                    anyWater = true;
                    break;
                }
            }
            if (anyWater) {
                cr.setSourceRGBA(0.45, 0.65, 0.9, 0.4);
                cr.moveTo(0, h);
                for (let i = 0; i < n; i++) {
                    const x = Math.min(i * res, w);
                    const snow = Math.min(profile.heightAt(i * res), h - 1);
                    const water = Math.min(profile.waterHeightAt(i * res), h - 1);
                    cr.lineTo(x, h - snow - water);
                }
                cr.lineTo(w, h);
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
