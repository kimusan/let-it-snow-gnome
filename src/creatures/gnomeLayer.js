// Shell glue: the gnome layer. Loads and slices the sprite sheets,
// runs the 8fps timer, renders gnome actors on the per-monitor
// stage overlay, and steps the pure brain/director. All shell
// access goes through the injectable shellProxy so the file stays
// testable in principle; nothing here runs on the weather tick.

import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import { Gnome, GnomeDirector, ACTIONS, MARGIN } from './gnomeBrain.js';
import { SafeTicker } from '../watchdog.js';

const TICK_MS = 125; // 8 fps
const JOURNAL_EVERY_MS = 30000;
// Display sizing: gnome height tracks the feet line's own height,
// clamped (spec).
const MIN_H = 30;
const MAX_H = 70;
// Feet line fallback when no dock is found: typical Ubuntu bottom
// bar height.
const FEET_FALLBACK_H = 48;
const SPEED_PX_PER_SEC = 44; // live-round tuning: was 60, too hurried
// Random source: gjs global; the brains stay deterministic under
// the injected test random.
const _MathRandom = {
    next: () => Math.random(),
};

function premultiplyCopy(srcPixbuf, sx, sy, sw, sh, scale) {
    // copy_area into a tight RGBA buffer, downscaled, premultiplied.
    const cell = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8,
        sw, sh);
    srcPixbuf.copy_area(sx, sy, sw, sh, cell, 0, 0);
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));
    const small = cell.scale_simple(dw, dh, GdkPixbuf.InterpType.BILINEAR);
    const src = small.get_pixels();
    const stride = small.get_rowstride();
    const out = new Uint8Array(dw * dh * 4);
    for (let y = 0; y < dh; y++) {
        let si = y * stride;
        let di = y * dw * 4;
        for (let x = 0; x < dw; x++) {
            const a = src[si + 3];
            out[di] = Math.round(src[si] * a / 255);
            out[di + 1] = Math.round(src[si + 1] * a / 255);
            out[di + 2] = Math.round(src[si + 2] * a / 255);
            out[di + 3] = a;
            si += 4;
            di += 4;
        }
    }
    const image = new Clutter.Image();
    image.set_data(out, Cogl.PixelFormat.RGBA_8888_PRE, dw, dh, dw * 4);
    return { image, w: dw, h: dh };
}

export class GnomeLayer {
    constructor({ stage, monitor, worldProvider, shellProxy, dir, snapshot }) {
        this._stage = stage;
        this._monitor = monitor; // primary monitor index
        this._worldProvider = worldProvider;
        this._shell = shellProxy; // { idleMonitor, overview, layoutManager }
        this._dir = dir; // extension dir containing gnomes/
        this._snapshot = snapshot; // surface/velocity cache (may be null in tests)
        this._random = _MathRandom;
        this._director = new GnomeDirector({ random: this._random });
        this._gnomes = []; // { brain, actor }
        this._textures = null; // [personality][action][frame] -> {image,w,h}
        this._timer = 0;
        this._ticker = null;
        this._journalAcc = 0;
        this._journalCostUs = 0;
        this._journalTicks = 0;
    }

    enable() {
        this.disable();
        this._textures = this._loadTextures();
        this._ticker = new SafeTicker({
            onTick: dtMs => this._tick(dtMs),
            onDisabled: () => {
                console.warn('[let-it-snow] gnomes: self-disabled after repeated failures');
                for (const g of this._gnomes)
                    g.actor.destroy();
                this._gnomes.length = 0;
                this._timer = 0;
            },
        });
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
            const alive = this._ticker.tick(TICK_MS);
            return alive ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
        for (const g of this._gnomes) {
            try {
                g.actor.destroy();
            } catch (e) {
                // stage already gone (monitors-changed ordering)
            }
        }
        this._gnomes.length = 0;
        this._ticker = null;
        this._textures = null;
    }

    _loadTextures() {
        let textures = null;
        try {
            textures = [0, 1, 2].map(p => this._loadPersonality(this._dir, p));
        } catch (e) {
            console.warn(`[let-it-snow] gnomes: texture load failed: ${e.message}`);
        }
        return textures;
    }

    _loadPersonality(dir, p) {
        const sheet = GdkPixbuf.Pixbuf.new_from_file(
            GLib.build_filenamev([dir, 'gnomes', `gnome${p + 1}.png`]));
        const cfg = JSON.parse(GLib.file_get_contents(GLib.build_filenamev(
            [dir, 'gnomes', `gnome${p + 1}.json`]))[1]);
        const perAction = [];
        for (let a = 0; a < ACTIONS.length; a++) {
            const frames = [];
            for (let f = 0; f < 4; f++) {
                const fr = cfg.frames[a * 4 + f];
                // Downscale to display height (feet-line height per
                // frame keeps proportions per action) at load: 48
                // full-res textures would cost ~19MB GPU.
                frames.push(premultiplyCopy(sheet, fr.x, fr.y, fr.w, fr.h,
                    Math.min(1, this._feetHeight() / fr.h)));
            }
            perAction.push(frames);
        }
        return perAction;
    }

    _feetHeight() {
        // Preferred: the dock's own height (gnomes as tall as the
        // bar). Fallback: the standard Ubuntu bottom bar.
        try {
            const dash = this._shell.overview.dash;
            if (dash && dash.get_stage()) {
                const [, h] = dash.get_transformed_size();
                if (h > 0)
                    return Math.max(MIN_H, Math.min(MAX_H, h));
            }
        } catch (e) {
            // no dash reachable
        }
        return FEET_FALLBACK_H;
    }

    _tick(dtMs) {
        const shell = this._shell;
        const start = GLib.get_monotonic_time();
        if (!this._textures)
            return; // load failed; enable() logged it

        const idleMs = shell.idleMonitor.get_idletime();
        const overview = shell.overview.visible;
        const world = this._worldProvider();

        if (!world.creaturesEnabled || !world.masterEnabled) {
            // Gone for good: destroy everything now (the brains
            // would go gone next step anyway).
            this._cullAll();
            return;
        }
        if (overview) {
            // Hidden but not gone: resume where they left off when
            // the overview closes.
            for (const g of this._gnomes)
                g.actor.hide();
            return;
        }

        const result = this._director.update(dtMs, {
            idleMs,
            active: world.active,
            masterEnabled: world.masterEnabled,
            creaturesEnabled: world.creaturesEnabled,
            population: this._gnomes.map(g => g.brain),
        });
        for (const personality of result.arrivals) {
            const facing = this._random.next() < 0.5 ? -1 : 1;
            const stageActor = this._stage.monitorActors.get(this._monitor);
            if (!stageActor)
                continue;
            const startX = facing === 1
                ? -MARGIN : this._panelWidth() + MARGIN;
            const brain = new Gnome({ personality,
                random: this._random, startX, facing,
                panelWidth: this._panelWidth(),
                speedPxPerSec: SPEED_PX_PER_SEC });
            const actor = new Clutter.Actor({ reactive: false });
            actor.set_content(this._textures[personality][0][0].image);
            actor.set_size(this._textures[personality][0][0].w,
                this._textures[personality][0][0].h);
            stageActor.add_child(actor);
            const entry = { brain, actor, w: 0, h: 0 };
            this._gnomes.push(entry);
            this._syncActor(entry, brain.step(0, world));
        }
        for (const brain of result.departures) {
            const idx = this._gnomes.findIndex(g => g.brain === brain);
            if (idx >= 0) {
                this._gnomes[idx].actor.destroy();
                this._gnomes.splice(idx, 1);
            }
        }

        for (const g of this._gnomes) {
            const state = g.brain.step(dtMs, world);
            this._syncActor(g, state);
        }
        // Gone gnomes are NOT culled here: the director must see
        // them in the next update's population to report them as
        // departures (which is what frees their arrival slot).
        // The director's departures loop above destroys them one
        // tick later; they are invisible in the meantime.

        this._journalAcc += dtMs;
        this._journalCostUs += GLib.get_monotonic_time() - start;
        this._journalTicks++;
        if (this._journalAcc >= JOURNAL_EVERY_MS) {
            this._journalAcc = 0;
            const meanMs = this._journalTicks > 0
                ? this._journalCostUs / this._journalTicks / 1000 : 0;
            console.log(`[let-it-snow] gnomes: n=${this._gnomes.length} mean=${meanMs.toFixed(3)}ms`);
            this._journalCostUs = 0;
            this._journalTicks = 0;
        }
        // Peaks were read this tick; the next gnome tick starts a
        // fresh peak window.
        this._snapshot?.consumed();
    }

    _cullAll() {
        for (const g of this._gnomes) {
            try {
                g.actor.destroy();
            } catch (e) {
                // stage gone
            }
        }
        this._gnomes.length = 0;
    }

    _panelWidth() {
        const m = this._shell.layoutManager ?
            this._shell.layoutManager.monitors[this._monitor] : null;
        if (m)
            return m.width;
        return 1920; // unreachable with the real shell proxy
    }

    _syncActor(g, state) {
        const tex = this._textures[g.brain.personality][state.action][state.frame];
        g.actor.set_content(tex.image);
        g.actor.set_size(tex.w, tex.h);
        const feetY = this._feetTop();
        const w = tex.w;
        // Flip around the sprite's own center: with pivot at the
        // actor's center, scale_x = -1 mirrors in place.
        g.actor.set_pivot_point(0.5, 0.5);
        g.actor.scale_x = state.facing;
        g.actor.set_translation(Math.round(state.x - w / 2),
            Math.round(feetY - tex.h), 0);
        if (state.visible)
            g.actor.show();
        else
            g.actor.hide();
    }

    _feetTop() {
        // Y of the feet line in stage-actor coordinates (the stage
        // actor spans the monitor).
        const m = this._shell.layoutManager ?
            this._shell.layoutManager.monitors[this._monitor] : null;
        const monitorH = m ? m.height : 1080;
        try {
            const dash = this._shell.overview.dash;
            if (dash && dash.get_stage()) {
                const [, y] = dash.get_transformed_position();
                if (y > 0)
                    return y - (m ? m.y : 0);
            }
        } catch (e) {
            // no dash
        }
        return monitorH - FEET_FALLBACK_H;
    }
}
