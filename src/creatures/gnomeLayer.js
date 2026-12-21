// Shell glue: the gnome layer. Loads and slices the sprite sheets,
// runs the 8fps timer, renders gnome actors on the per-monitor
// stage overlay, and steps the pure brain/director. All shell
// access goes through the injectable shellProxy so the file stays
// testable in principle; nothing here runs on the weather tick.

import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import { Gnome, GnomeDirector, ACTIONS, MARGIN, pickLanding }
    from './gnomeBrain.js';
import { BallSim, hitHead } from './snowball.js';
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
// A surface narrower than this is not landable, by parachute or by
// fall: too tight to stand on, let alone dig.
const MIN_LAND_W = 120;
// Synthetic id for the panel walk line: the full monitor width at
// the dock's top edge, the v1.2 ground. It exists only while a
// dock does (spec: falls land "on the panel if it exists"); bare,
// because snow only piles on the dock surface itself, which is a
// landable surface in its own right.
const PANEL_ID = '__panel';
// The dash actor can be transiently unreachable for a tick or two
// (snapshot flaps); a visible panel must not let gnomes fall
// through it during one. The last seen dock top is trusted this
// long.
const DOCK_CACHE_MS = 1500;
// Arrival drop bias: drop within +-150px of the pile's peak.
const DROP_BIAS_PX = 150;
// Per-personality display scale: the kids (gnome5/6, the boy and
// the girl) render at 70% of the dock-height reference so they
// read as kids (user ruling; the sheets are all drawn full-canvas).
const PERSONALITY_SCALE = [1, 1, 1, 1, 0.7, 0.7];
// Toss: flakes per event and their launch velocities (px/s);
// over the shoulder means opposite the facing.
const TOSS_FLAKES = 3;
const TOSS_VX = [40, 100];
const TOSS_VY = [-200, -80];
// Snowballs: pooled actors (one per sim slot, created on first
// use), white circle art, head-hit geometry. All ball coordinates
// are monitor-local, like the gnome actors' coordinate space.
const BALL_MAX = 3;
const BALL_R = 5; // visual radius, px
const BALL_HEAD_R = 25; // hit radius against a head
const BALL_HEAD_H = 0.7; // head height as a share of the sprite
const THROW_HAND_H = 40; // release height above the feet (brain)
const SPLAT_FLAKES = 3;
const SPLAT_VX = 30;
const SPLAT_VY = [40, 120];
// Which sheet and row holds each action's 4 frames; the index IS
// the ACTIONS index (gnomeBrain.js). 'main' = gnomeN.png, the
// strings are the auxiliary sheet suffixes.
const SHEET_ROWS = [
    { sheet: 'main', row: 0 },  // walk
    { sheet: 'main', row: 1 },  // shovel
    { sheet: 'main', row: 2 },  // umbrella
    { sheet: 'main', row: 3 },  // sleep
    { sheet: '-2', row: 0 },    // parachute
    { sheet: '-2', row: 1 },    // hang-on
    { sheet: '-4', row: 0 },    // sunglasses-walk
    { sheet: '-4', row: 1 },    // umbrella-walk
    { sheet: '-3', row: 0 },    // wind-walk
    { sheet: '-3', row: 0 },    // hat-sequence
    { sheet: '-3', row: 0 },    // kite
    { sheet: '-3', row: 0 },    // inside-out
    { sheet: '-4', row: 2 },    // snowball-throw
    { sheet: '-5', row: 0 },    // hit-face
];

// Character-scale factors per sheet family, per personality
// (index = personality, gnome1..gnome6), measured from the
// delivered art: median torso width vs each main sheet's walk
// row, cross-checked against bottom-band width and frame height
// so POSES (hang-on's spread eagle, the throw stance) do not read
// as scale. The delivered sheets are NOT one uniform scale
// (live-round finding: gnomes visibly grew) - Pip's hat row and
// Brum's inside-out are walk-scale, the other -3 rows and every
// -5 hit-face row are drawn ~2x, the -4 family ~1.2x. The -2
// family is walk-scale (1.0). Rendering divides these out so the
// character body matches his walking size everywhere; props may
// still extend above him.
const SHEET_SCALE = {
    '-2': [1, 1, 1, 1, 1, 1],
    '-3': [1, 2, 1, 2, 2, 1.8],
    '-4': [1.2, 1.2, 1.2, 1.2, 1.2, 1.2],
    '-5': [2.3, 2.1, 2.0, 2.3, 2.1, 2.2],
};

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

function makeBallTexture(r) {
    // A white circle, premultiplied, built once and shared by all
    // ball actors.
    const d = r * 2;
    const px = new Uint8Array(d * d * 4);
    for (let y = 0; y < d; y++) {
        for (let x = 0; x < d; x++) {
            const dx = x - r + 0.5;
            const dy = y - r + 0.5;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const a = dist <= r - 1 ? 255
                : dist <= r ? Math.round(255 * (r - dist)) : 0;
            const i = (y * d + x) * 4;
            px[i] = a;
            px[i + 1] = a;
            px[i + 2] = a;
            px[i + 3] = a;
        }
    }
    const image = new Clutter.Image();
    image.set_data(px, Cogl.PixelFormat.RGBA_8888_PRE, d, d, d * 4);
    return image;
}

export class GnomeLayer {
    constructor({ stage, monitor, worldProvider, shellProxy, dir,
        snapshot, spawnFlake = null }) {
        this._stage = stage;
        this._monitor = monitor; // primary monitor index
        this._worldProvider = worldProvider;
        this._shell = shellProxy; // { idleMonitor, overview, layoutManager }
        this._dir = dir; // extension dir containing gnomes/
        this._snapshot = snapshot; // surface/velocity cache (may be null in tests)
        this._spawnFlake = spawnFlake; // (x, y, vx, vy) global coords
        this._random = _MathRandom;
        this._director = new GnomeDirector({ random: this._random });
        this._gnomes = []; // { brain, actor, id, ground, originX, landingY, lastW }
        this._textures = null; // [personality][action][frame] -> {image,w,h}
        // Snowballs: pooled sim, shared circle texture, lazily
        // created actors (tracked for teardown), reused target
        // objects for the brain's aim (no per-tick allocation).
        this._ballSim = null;
        this._ballTex = null;
        this._ballActors = [];
        this._targets = [];
        this._targetPool = [{ x: 0, y: 0, destX: 0 },
            { x: 0, y: 0, destX: 0 }, { x: 0, y: 0, destX: 0 }];
        this._timer = 0;
        this._ticker = null;
        this._journalAcc = 0;
        this._journalCostUs = 0;
        this._journalTicks = 0;
        // Last seen dock top edge (global y) and when; see
        // _dockLine.
        this._dockTopY = 0;
        this._dockTopUs = 0;
    }

    /** Monitor hotplug can move the primary index (review M6). */
    setMonitor(index) {
        this._monitor = index;
    }

    enable() {
        this.disable();
        this._textures = this._loadTextures();
        // Any personality loadable at all? (Per-personality
        // degradation: partial loads keep the feature alive.)
        this._texOk = this._textures.some(t => t !== null);
        this._ballSim = new BallSim({ max: BALL_MAX });
        this._ballTex = makeBallTexture(BALL_R);
        this._ticker = new SafeTicker({
            onTick: dtMs => this._tick(dtMs),
            onDisabled: () => {
                console.warn('[let-it-snow] gnomes: self-disabled after repeated failures');
                for (const g of this._gnomes)
                    g.actor.destroy();
                this._gnomes.length = 0;
                // The timer is gone, so flights would freeze
                // mid-air forever: tear the balls down too (review
                // I4 - the fourth teardown path).
                this._teardownBalls();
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
        this._teardownBalls();
        this._ballSim = null;
        this._ballTex = null;
        this._ticker = null;
        this._textures = null;
    }

    _loadTextures() {
        // Per-personality degradation (review M1): one corrupt
        // sheet must not kill the whole feature - the director's
        // arrivals for that personality are dropped instead.
        const textures = [];
        this._avail = [];
        for (let p = 0; p < PERSONALITY_SCALE.length; p++) {
            try {
                textures.push(this._loadPersonality(this._dir, p));
            } catch (e) {
                console.warn(`[let-it-snow] gnomes: gnome${p + 1} ` +
                    `texture load failed: ${e.message}`);
                textures.push(null);
                this._avail.push(null);
            }
        }
        return textures;
    }

    _loadPersonality(dir, p) {
        // Five sheet families per personality, each action's 4
        // frames addressed by SHEET_ROWS. The main sheet and -2
        // are mandatory (a missing one fails the personality, as
        // in v1.3); -3/-4/-5 are optional - a missing one leaves
        // its actions without textures (null slots) and the
        // availability mask drops them, so the feature degrades
        // per personality instead of dying (review M1).
        //
        // The character is drawn at one scale across the auxiliary
        // sheets - a frame is taller only because something towers
        // over the gnome (parachute canopy, hat in mid-air,
        // umbrella overhead, kite) - so -2/-3/-4/-5 scale by the
        // MAIN sheet's walk-row height, not each frame's own
        // height: scaling a 430px parachute frame to the 48px feet
        // line would shrink the gnome under the canopy to ~60% of
        // his walking size (live-round finding). Main-sheet rows
        // keep v1.3's per-frame scaling (the shipped look).
        const main = this._openSheet(dir, `gnome${p + 1}`);
        const sheets = {
            main,
            '-2': this._openSheet(dir, `gnome${p + 1}-2`),
        };
        for (const suffix of ['-3', '-4', '-5']) {
            const s = this._tryOpenSheet(dir, `gnome${p + 1}${suffix}`);
            if (!s)
                console.warn(`[let-it-snow] gnomes: gnome${p + 1}` +
                    `${suffix} sheet unavailable - its actions degrade`);
            sheets[suffix] = s;
        }
        let walkRefH = 0;
        for (let f = 0; f < 4; f++)
            walkRefH += main.cfg.frames[f].h;
        walkRefH = Math.max(1, walkRefH / 4);
        const feetH = this._feetHeight() * PERSONALITY_SCALE[p];
        const perAction = [];
        const avail = [];
        for (let a = 0; a < SHEET_ROWS.length; a++) {
            const { sheet, row } = SHEET_ROWS[a];
            const src = sheets[sheet];
            if (!src) {
                perAction.push(null);
                continue;
            }
            const frames = [];
            for (let f = 0; f < 4; f++) {
                const fr = src.cfg.frames[row * 4 + f];
                if (!fr)
                    break; // truncated sheet: degrade this action
                // Downscale at load: full-res textures across six
                // personalities would cost tens of MB of GPU
                // memory. Aux sheets divide out their drawn
                // character scale (SHEET_SCALE) so the body
                // renders at walk size.
                const refH = sheet === 'main' ? fr.h
                    : walkRefH * SHEET_SCALE[sheet][p];
                frames.push(premultiplyCopy(src.img, fr.x, fr.y, fr.w, fr.h,
                    Math.min(1, feetH / refH)));
            }
            if (frames.length === 4) {
                perAction.push(frames);
                avail.push(a);
            } else {
                // A structurally valid JSON with too few frames
                // must not take the whole personality down with a
                // throw mid-loop (review M9): the action degrades
                // like a missing sheet.
                perAction.push(null);
            }
        }
        // Side table for _spawnArrival: which actions this
        // personality actually has textures for. The brain
        // intersects it with its per-personality rules.
        this._avail[p] = avail;
        return perAction;
    }

    _openSheet(dir, name) {
        const img = GdkPixbuf.Pixbuf.new_from_file(
            GLib.build_filenamev([dir, 'gnomes', `${name}.png`]));
        const cfg = JSON.parse(GLib.file_get_contents(GLib.build_filenamev(
            [dir, 'gnomes', `${name}.json`]))[1]);
        return { img, cfg };
    }

    /** Optional sheet open: null instead of a throw. */
    _tryOpenSheet(dir, name) {
        try {
            return this._openSheet(dir, name);
        } catch (e) {
            return null;
        }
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
        if (!this._texOk)
            return; // no personality loaded; enable() logged it

        const idleMs = shell.idleMonitor.get_idletime();
        const overview = shell.overview.visible;
        const world = this._worldProvider();

        if (!world.creaturesEnabled || !world.masterEnabled) {
            // Gone for good: destroy everything now (the brains
            // would go gone next step anyway).
            this._cullAll();
            this._snapshot?.consumed(); // no stale peaks (review M4)
            return;
        }
        const snapshot = this._snapshot;
        const staleOverview = snapshot !== null && snapshot.alive === true &&
            snapshot.overviewVisible === true;
        if (overview || staleOverview) {
            // Hidden but not gone: resume where they left off when
            // the overview closes. The stale-snapshot arm covers
            // the first tick(s) after close: the weather tick
            // sampled THUMBNAIL geometry while the overview was
            // open, and until it republishes real rects the gnome
            // layer must not re-anchor anyone to them (review I2).
            for (const g of this._gnomes)
                g.actor.hide();
            for (const a of this._ballActors)
                if (a) a.hide();
            this._snapshot?.consumed();
            return;
        }

        const alive = snapshot !== null && snapshot.alive === true;
        const m = shell.layoutManager
            ? shell.layoutManager.monitors[this._monitor] : null;
        const monX = m ? m.x : 0;
        const monY = m ? m.y : 0;
        const monW = m ? m.width : 1920;
        const monH = m ? m.height : 1080;

        const result = this._director.update(dtMs, {
            idleMs,
            active: world.active,
            masterEnabled: world.masterEnabled,
            creaturesEnabled: world.creaturesEnabled,
            population: this._gnomes.map(g => g.brain),
        });
        if (alive) {
            for (const personality of result.arrivals)
                this._spawnArrival(personality, world, snapshot, monX, monY);
        }
        // A dead snapshot drops arrivals: no landable surfaces, and
        // gnomes must not ride stale rects.
        for (const brain of result.departures) {
            const idx = this._gnomes.findIndex(g => g.brain === brain);
            if (idx >= 0) {
                this._gnomes[idx].actor.destroy();
                this._gnomes.splice(idx, 1);
            }
        }

        for (const g of this._gnomes) {
            const brain = g.brain;
            this._resolveGround(g, alive, monX, monY, monW);
            // One shared world object: surfaceVelocity is the only
            // per-gnome field, set just before the step that reads
            // it (no allocations on the tick path). v1.4: targets
            // follows the same lifetime - built per thrower, cleared
            // right after, so a stale list never reaches another
            // gnome's step.
            world.surfaceVelocity = alive && snapshot.velocityOf
                ? (snapshot.velocityOf(g.id) || 0) : 0;
            world.targets = this._targetsFor(g);
            const state = brain.step(dtMs, world);
            world.targets = null;
            if (state.toss > 0 && this._spawnFlake)
                this._tossFlakes(g, state, monX, monY);
            if (state.throwMass > 0)
                this._launchBall(g, state, monX, monY);
            if (brain._state === 'falling')
                this._resolveFall(g, state, alive, monX, monY, monW, monH);
            this._syncActor(g, state);
        }

        this._stepBalls(dtMs, alive, snapshot, monX, monY, monW, monH);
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

    /** Surface lookup in the cached snapshot: primary monitor only. */
    _findSurface(snapshot, id) {
        const surfaces = snapshot.surfaces;
        for (let i = 0; i < surfaces.length; i++) {
            const s = surfaces[i];
            if (s.id === id && s.monitor === this._monitor)
                return s;
        }
        return null;
    }

    /** Landable: exposed, sane width, on the primary monitor. */
    _landable(s) {
        return s.exposed && s.w >= MIN_LAND_W &&
            (s.kind === 'window' || s.kind === 'dock');
    }

    /**
     * Ground wrapper around a surface's live DepthProfile. Built
     * once per landing; the profile reference is refreshed in
     * place each tick (weather flips empty the same object, window
     * resizes resample it), so the brain never sees a stale pile.
     * Methods delegate through this.profile - never captured.
     */
    _makeGround(kind, profile) {
        return {
            kind,
            width: profile.width,
            profile,
            heightAt(x) {
                return this.profile.heightAt(x);
            },
            dig(x0, x1, maxAmount) {
                return this.profile.dig(x0, x1, maxAmount);
            },
            addSnow(x, amount) {
                this.profile.addSnow(x, amount);
            },
            totalSnow() {
                return this.profile.totalSnow();
            },
        };
    }

    /** The dock surface on the primary monitor, or null. */
    _dockSurface(snapshot) {
        const surfaces = snapshot.surfaces;
        for (let i = 0; i < surfaces.length; i++) {
            const s = surfaces[i];
            if (s.kind === 'dock' && s.monitor === this._monitor)
                return s;
        }
        return null;
    }

    /**
     * Global y of the dock's top edge, live or very recently
     * seen. Deliberately ignores the dock's exposed flag: a
     * full-height window under a full-width dock marks the edge
     * covered (rightly - snow cannot pile there), but the panel
     * is still visibly there and must still catch gnomes.
     */
    _dockLine(snapshot) {
        const dock = this._dockSurface(snapshot);
        if (dock) {
            this._dockTopY = dock.y;
            this._dockTopUs = GLib.get_monotonic_time();
            return dock.y;
        }
        if (GLib.get_monotonic_time() - this._dockTopUs < DOCK_CACHE_MS)
            return this._dockTopY;
        return null;
    }

    /** Bare full-width panel ground at the dock's top edge. It can
     * neither give snow nor take it: hits on a panel-line gnome
     * splat as flakes instead of depositing. */
    _panelGround(monW) {
        return {
            kind: 'panel',
            bare: true,
            width: monW,
            heightAt: () => 0,
            dig: () => 0,
            addSnow: () => {},
            totalSnow: () => 0,
        };
    }

    _spawnArrival(personality, world, snapshot, monX, monY) {
        const stageActor = this._stage.monitorActors.get(this._monitor);
        if (!stageActor)
            return;
        // A personality whose sheets failed to load has no
        // textures: its arrivals are dropped (review M1).
        if (!this._textures[personality])
            return;
        // Snow-biased choice over the landable surfaces (pure
        // pickLanding; weight = pile mass with a dry-day floor).
        const cands = [];
        for (const s of snapshot.surfaces) {
            if (s.monitor !== this._monitor || !this._landable(s))
                continue;
            const profile = snapshot.profileFor(s.id);
            if (!profile)
                continue;
            const snow = profile.totalSnow();
            cands.push({ id: s.id, kind: s.kind, x: s.x, y: s.y, w: s.w,
                profile, weight: Math.max(1, snow) });
        }
        const cand = pickLanding(cands, this._random);
        if (!cand)
            return; // nothing to land on: the arrival is dropped
        // Drop x biased toward the pile's peak; a dry surface gets
        // any spot. Clamped so narrow windows still fit a margin.
        const w = cand.profile.width;
        const lo = Math.min(MARGIN, w / 2);
        const hi = w - lo;
        let maxX = 0;
        let maxH = -1;
        for (let i = 0; i < 10; i++) {
            const x = (i + 0.5) * w / 10;
            const h = cand.profile.heightAt(x);
            if (h > maxH) {
                maxH = h;
                maxX = x;
            }
        }
        let dropX;
        if (maxH < 1)
            dropX = lo + this._random.next() * (hi - lo);
        else
            dropX = Math.max(lo, Math.min(hi,
                maxX + (this._random.next() * 2 - 1) * DROP_BIAS_PX));
        const ground = this._makeGround(cand.kind, cand.profile);
        const facing = this._random.next() < 0.5 ? -1 : 1;
        const brain = new Gnome({ personality,
            random: this._random, facing,
            airborne: true, dropX, dropFromY: 0,
            landingY: cand.y - monY, ground,
            speedPxPerSec: SPEED_PX_PER_SEC,
            actions: this._avail[personality] });
        const actor = new Clutter.Actor({ reactive: false });
        actor.set_content(this._textures[personality][4][0].image);
        actor.set_size(this._textures[personality][4][0].w,
            this._textures[personality][4][0].h);
        stageActor.add_child(actor);
        const entry = { brain, actor, id: cand.id, ground,
            originX: cand.x - monX, landingY: cand.y - monY,
            lastW: cand.w };
        this._gnomes.push(entry);
        this._syncActor(entry, brain.step(0, world));
    }

    /**
     * Keep a grounded or descending gnome anchored to its surface:
     * moved geometry re-anchors (setGround snaps the feet with the
     * surface), a vanished surface detaches him into a fall, and a
     * dead snapshot detaches everything (no riding stale rects).
     * Falling gnomes are NOT touched here - their landing is
     * resolved from scratch in _resolveFall, and setGround during
     * a fall is the touchdown trigger.
     */
    _resolveGround(g, alive, monX, monY, monW) {
        const brain = g.brain;
        const state = brain._state;
        if (state === 'gone' || state === 'falling')
            return;
        const snapshot = this._snapshot;
        if (!alive) {
            brain.detached();
            return;
        }
        if (g.id === PANEL_ID) {
            // The panel line follows the dock's top edge while a
            // dock exists; no dock, no panel - he drops.
            const line = this._dockLine(snapshot);
            if (line === null) {
                brain.detached();
                return;
            }
            const top = line - monY;
            if (top !== g.landingY) {
                g.landingY = top;
                brain.setGround(g.ground, top);
            }
            g.ground.width = monW;
            return;
        }
        const s = this._findSurface(snapshot, g.id);
        const profile = s ? snapshot.profileFor(s.id) : null;
        if (!s || !profile) {
            // Window closed/minimized/moved off-primary, dock hid,
            // or the pile is gone (weather flip drops profiles):
            // drop where he stands; the fall resolves below.
            brain.detached();
            return;
        }
        g.ground.profile = profile;
        g.ground.width = profile.width;
        g.ground.kind = s.kind;
        g.originX = s.x - monX;
        // Occluded top edge under his feet: another window slid
        // over the strip he stands on. The pile is plowed away; a
        // gnome left anchored there is drawn standing on the
        // covering window's face - same treatment as the surface
        // vanishing (review I3).
        const localX = g.brain._x;
        if (s.covered) {
            for (const [lo, hi] of s.covered) {
                if (localX >= lo && localX <= hi) {
                    brain.detached();
                    return;
                }
            }
        }
        const landingY = s.y - monY;
        if (landingY !== g.landingY || s.w !== g.lastW) {
            g.landingY = landingY;
            g.lastW = s.w;
            // Only on real change: an unchanged call would snap the
            // feet every tick and defeat the ridge-walking clamp.
            // A parachuting arrival just retargets its descent.
            brain.setGround(g.ground, landingY);
        }
    }

    /**
     * A falling gnome lands on the highest surface whose top edge
     * was below his fall START once the descent reaches it; the
     * full-width panel line at the dock's top edge catches him
     * anywhere else at that height. The start line and the
     * surface he fell from are frozen on the fall's first tick.
     *
     * Eligibility must NOT be tested against his current
     * position: the descent crosses a surface's top edge between
     * ticks, so by the first tick where he has reached it, the
     * edge is no longer strictly below him and the very scan that
     * should land him skips it - the two conditions can never
     * both hold. That dead landing check is why every gnome
     * falling from a window passed through all surfaces and sailed
     * past the panel (live finding). The surface he fell from is
     * excluded by id for the whole fall: its top edge sits at his
     * feet at the start and would otherwise catch him straight
     * back (the cost: a window dragged below him mid-fall no
     * longer re-catches him; the surfaces below it do).
     */
    _resolveFall(g, state, alive, monX, monY, monW, monH) {
        const brain = g.brain;
        if (!alive) {
            if (state.airborneY >= monH)
                brain.abort();
            return;
        }
        if (g.fellFromId === undefined) {
            g.fellFromId = g.id;
            g.fallStartY = monY + brain.fallFromY;
        }
        const snapshot = this._snapshot;
        const gx = monX + g.originX + state.x;
        let best = null;
        let bestTop = Infinity;
        for (const s of snapshot.surfaces) {
            if (s.monitor !== this._monitor || !this._landable(s))
                continue;
            if (s.id === g.fellFromId)
                continue;
            if (s.y <= g.fallStartY + 1)
                continue; // not below where the fall began
            if (gx < s.x || gx > s.x + s.w)
                continue;
            if (s.y < bestTop) {
                bestTop = s.y;
                best = s;
            }
        }
        const dockLine = this._dockLine(snapshot);
        const panelTop = dockLine === null ? Infinity : dockLine - monY;
        // Ties go to the real surface (the dock's top edge IS the
        // panel line's y): a fall onto the dock's x-range lands on
        // the snowy, diggable dock surface, not the bare line
        // (review M3; fellFromId already prevents re-catching the
        // surface the fall started from).
        if (best && bestTop <= panelTop) {
            const topLocal = best.y - monY;
            if (state.airborneY >= topLocal) {
                const profile = snapshot.profileFor(best.id);
                if (profile) {
                    const ground = this._makeGround(best.kind, profile);
                    brain.setGround(ground, topLocal, gx - best.x);
                    g.id = best.id;
                    g.ground = ground;
                    g.originX = best.x - monX;
                    g.landingY = topLocal;
                    g.lastW = best.w;
                    g.fellFromId = undefined;
                    g.fallStartY = 0;
                }
            }
            return;
        }
        if (panelTop !== Infinity) {
            // Catches even a gnome flung loose below the dock's top
            // edge (a window dragged down into the dock zone): the
            // pop-up is at most the dock's own height and reads as
            // landing on the panel.
            if (state.airborneY >= panelTop) {
                const ground = this._panelGround(monW);
                brain.setGround(ground, panelTop, gx - monX);
                g.id = PANEL_ID;
                g.ground = ground;
                g.originX = 0;
                g.landingY = panelTop;
                g.lastW = monW;
                g.fellFromId = undefined;
                g.fallStartY = 0;
            }
            return;
        }
        if (state.airborneY >= monH) {
            console.log('[let-it-snow] gnomes: a fall found no surface and ' +
                `no panel line below x=${Math.round(gx)} - gone`);
            brain.abort();
        }
    }

    /** Shovel toss: 1-3 real flakes over his shoulder, sharing the
     * tossed mass exactly (mass-conserving end-to-end: the profile
     * lost it, the flakes deposit it back wherever they land). */
    _tossFlakes(g, state, monX, monY) {
        const n = 1 + Math.floor(this._random.next() * TOSS_FLAKES);
        const gx = monX + g.originX + state.x;
        const gy = monY + state.y;
        const back = -state.facing;
        const each = state.toss / n;
        for (let i = 0; i < n; i++) {
            const vx = back * (TOSS_VX[0] +
                this._random.next() * (TOSS_VX[1] - TOSS_VX[0]));
            const vy = TOSS_VY[0] +
                this._random.next() * (TOSS_VY[1] - TOSS_VY[0]);
            this._spawnFlake(gx, gy - 30, vx, vy, each);
        }
    }

    /** Throw targets for one gnome's step, in HIS surface-local
     * frame - or null. Only a gnome currently acting a throw needs
     * them; everyone else steps without the field. Reused target
     * objects (max 3 concurrent gnomes, one is the thrower). */
    _targetsFor(thrower) {
        const brain = thrower.brain;
        if (brain._state !== 'acting' ||
            brain._action !== ACTIONS.indexOf('snowball-throw'))
            return null;
        const targets = this._targets;
        targets.length = 0;
        let n = 0;
        for (const g of this._gnomes) {
            if (g === thrower || !g.state || !g.state.visible)
                continue;
            const b = g.brain;
            if (b._state === 'parachuting' || b._state === 'falling' ||
                b._hanging)
                continue;
            const t = this._targetPool[n++];
            // The brain speaks thrower-surface-local x and
            // monitor-local y; destX leads a walker to where he is
            // heading. The aim point is the head (0.7 of the sprite
            // up from the feet), mirroring the hit test exactly -
            // an arc solved to the feet crosses head height well
            // short of the victim and never connects (review C1).
            t.x = g.originX + g.state.x - thrower.originX;
            t.y = g.state.y - BALL_HEAD_H * g.actorH;
            t.destX = g.originX + b.destinationX() - thrower.originX;
            targets.push(t);
        }
        return targets.length > 0 ? targets : null;
    }

    /** The hand-release became a real ball: monitor-global coords,
     * velocity as solved. A full pool means the ball never left
     * his hand - the mass goes straight back on his pile. */
    _launchBall(g, state, monX, monY) {
        if (!this._ballSim)
            return;
        const gx = monX + g.originX + state.x;
        const gy = monY + state.y - THROW_HAND_H;
        const ball = this._ballSim.launch(gx, gy, state.throwVx,
            state.throwVy, state.throwMass, g);
        if (!ball) {
            g.ground.addSnow(state.x, state.throwMass);
            return;
        }
        // Landing surfaces must be strictly below the throw origin
        // (a window top above his hand must not catch the ball on
        // its way up); see _ballLandingTop.
        ball.startY = gy;
    }

    /** One flight pass: step the sim, resolve hits and landings,
     * sync the survivors' actors. */
    _stepBalls(dtMs, alive, snapshot, monX, monY, monW, monH) {
        const sim = this._ballSim;
        if (!sim || sim.balls.length === 0)
            return;
        sim.step(dtMs);
        // Retiring splices the active list; a backward index walk
        // keeps unvisited indices valid without copying (review
        // M11: no per-tick allocation, even on the rare path).
        const balls = sim.balls;
        for (let i = balls.length - 1; i >= 0; i--) {
            const ball = balls[i];
            const victim = this._ballHitVictim(ball, monX, monY);
            if (victim) {
                this._retireBall(ball);
                const thrower = ball.thrownBy;
                const throwerX = thrower && thrower.state
                    ? monX + thrower.originX + thrower.state.x
                    : ball.x;
                // The reaction is the brain's call (hat events and
                // mid-hit victims no-op it; the splat still lands).
                victim.brain.hitBy(throwerX - monX - victim.originX);
                const headY = monY + victim.state.y -
                    BALL_HEAD_H * victim.actorH;
                if (victim.ground.bare) {
                    // The bare panel line cannot hold a pile: the
                    // splat shows on the victim and the flakes
                    // carry the mass to whatever is below, instead
                    // of silently annihilating it (review M8).
                    this._splatBall(ball, headY);
                } else {
                    victim.ground.addSnow(victim.state.x, ball.mass);
                }
                continue;
            }
            const top = this._ballLandingTop(ball, alive, snapshot,
                monY, monH);
            if (ball.y >= top) {
                this._retireBall(ball);
                this._splatBall(ball, top);
            }
        }
        for (const ball of sim.balls) {
            const a = this._ballActor(ball.slot);
            if (a) {
                // Ball coordinates are monitor-global; the actor
                // lives in the monitor-local space of its
                // monitorActor, like the gnome actors (review I2).
                a.set_translation(Math.round(ball.x - monX - BALL_R),
                    Math.round(ball.y - monY - BALL_R), 0);
                a.show();
            }
        }
    }

    /** First grounded, visible gnome whose head the ball has
     * reached (never the thrower himself). */
    _ballHitVictim(ball, monX, monY) {
        for (const g of this._gnomes) {
            if (g === ball.thrownBy || !g.state || !g.state.visible)
                continue;
            const brain = g.brain;
            if (brain._state === 'parachuting' ||
                brain._state === 'falling' || brain._hanging)
                continue;
            const headX = monX + g.originX + g.state.x;
            const headY = monY + g.state.y - BALL_HEAD_H * g.actorH;
            if (hitHead(ball, headX, headY, BALL_HEAD_R))
                return g;
        }
        return null;
    }

    /** The top edge the ball lands on: landable surface in the
     * monitor, the panel line, or the monitor floor. Surfaces at
     * or above the throw origin are excluded - the ball starts
     * below their tops and must not splat on the way up. */
    _ballLandingTop(ball, alive, snapshot, monY, monH) {
        let top = monY + monH;
        if (alive && snapshot) {
            for (const s of snapshot.surfaces) {
                if (s.monitor !== this._monitor || !this._landable(s))
                    continue;
                if (ball.x < s.x || ball.x > s.x + s.w)
                    continue;
                if (s.y < ball.startY + 1)
                    continue;
                if (s.y < top)
                    top = s.y;
            }
            const dockLine = this._dockLine(snapshot);
            if (dockLine !== null && dockLine >= ball.startY + 1 &&
                dockLine < top)
                top = dockLine;
        }
        return top;
    }

    /** A landed ball is 2-3 event flakes sharing its exact mass:
     * the existing machinery deposits it wherever they fall. */
    _splatBall(ball, topY) {
        if (!this._spawnFlake)
            return;
        const n = 2 +
            Math.floor(this._random.next() * (SPLAT_FLAKES - 1));
        const each = ball.mass / n;
        for (let i = 0; i < n; i++) {
            const vx = (this._random.next() * 2 - 1) * SPLAT_VX;
            const vy = SPLAT_VY[0] +
                this._random.next() * (SPLAT_VY[1] - SPLAT_VY[0]);
            this._spawnFlake(ball.x, topY - 4, vx, vy, each);
        }
    }

    /** End of flight: free the slot, hide its actor. The ball
     * object stays pooled with its last position (ghosts are
     * inert: retire removes them from the step list). */
    _retireBall(ball) {
        this._ballSim.retire(ball);
        const a = this._ballActors[ball.slot];
        if (a)
            a.hide();
    }

    /** The pooled actor for a sim slot, created on first use and
     * reused for the slot's lifetime (destroyed only on
     * disable/cull, never per flight). */
    _ballActor(slot) {
        let a = this._ballActors[slot];
        if (!a) {
            const stageActor =
                this._stage.monitorActors.get(this._monitor);
            if (!stageActor)
                return null; // monitor gone: the flight resolves
                             // without an actor
            a = new Clutter.Actor({ reactive: false });
            a.set_content(this._ballTex);
            a.set_size(BALL_R * 2, BALL_R * 2);
            stageActor.add_child(a);
            this._ballActors[slot] = a;
        }
        return a;
    }

    /** Retire every flight and destroy the pooled actors. */
    _teardownBalls() {
        if (this._ballSim) {
            for (const ball of this._ballSim.balls.slice())
                this._ballSim.retire(ball);
        }
        for (const a of this._ballActors) {
            if (a) {
                try {
                    a.destroy();
                } catch (e) {
                    // stage already gone
                }
            }
        }
        this._ballActors = [];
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
        // No gnomes, no fights: flights in the air resolve to
        // nothing rather than haunting a creature-free desktop.
        this._teardownBalls();
    }

    _syncActor(g, state) {
        const tex = this._textures[g.brain.personality][state.action][state.frame];
        // Kept for the ball wiring: live pose (reused brain out)
        // and sprite height for the head-hit geometry.
        g.state = state;
        g.actorH = tex.h;
        g.actor.set_content(tex.image);
        g.actor.set_size(tex.w, tex.h);
        const w = tex.w;
        // Flip around the sprite's own center: with pivot at the
        // actor's center, scale_x = -1 mirrors in place.
        g.actor.set_pivot_point(0.5, 0.5);
        g.actor.scale_x = state.facing;
        // The brain speaks surface-local x and monitor-local y;
        // originX is the surface's left edge in monitor space.
        g.actor.set_translation(Math.round(g.originX + state.x - w / 2),
            Math.round(state.y - tex.h), 0);
        if (state.visible)
            g.actor.show();
        else
            g.actor.hide();
    }
}
