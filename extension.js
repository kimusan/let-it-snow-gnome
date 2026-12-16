import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { Stage } from './src/stage.js';
import { getSettings, snapshot } from './src/settings.js';
import { buildSurfaces } from './src/weather/surfaceModel.js';
import { WindowTracker } from './src/windows.js';
import { WeatherController } from './src/weather/controller.js';
import { ClutterRenderer } from './src/render/clutterRenderer.js';

const TICK_MS = 33; // ~30 fps

export default class LetItSnowExtension extends Extension {
    enable() {
        console.log(`[let-it-snow] enabled (${this.uuid})`);
        this._stage = new Stage();
        this._stage.enable();
        this._renderer = new ClutterRenderer(this._stage);
        this._settings = getSettings();

        const monitors = Main.layoutManager.monitors;
        const spawnRects = monitors.map((m, i) => ({
            x: m.x,
            y: m.y,
            w: m.width,
            h: m.height,
            monitor: i,
        }));
        this._controller = new WeatherController({
            renderer: this._renderer,
            settings: snapshot(this._settings),
            spawnRects,
        });

        this._tracker = new WindowTracker();
        this._lastSurfaceIds = new Set();
        this._fullscreenPauseMode = snapshot(this._settings).fullscreenPause;
        this._settings.connect('changed::fullscreen-pause', () => {
            this._fullscreenPauseMode = this._settings.get_string('fullscreen-pause');
        });

        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
            if (this._controller.failed) {
                console.warn('[let-it-snow] controller self-disabled; stopping tick');
                this._timer = null;
                return GLib.SOURCE_REMOVE;
            }
            try {
                this._tick();
            } catch (e) {
                console.warn(`[let-it-snow] tick glue failed: ${e}`);
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _tick() {
        const { rects, velocities } = this._tracker.sample();
        const surfaces = buildSurfaces(rects);

        // Fullscreen pause (per-monitor default; global/never via settings).
        this._applyFullscreenPause(rects);

        // Surface set changes: drop piles of vanished windows as flakes.
        const nextIds = new Set(surfaces.map(s => s.id));
        for (const id of this._lastSurfaceIds) {
            if (!nextIds.has(id))
                this._controller.onSurfaceRemoved(id);
        }
        this._lastSurfaceIds = nextIds;
        this._controller.onSurfacesChanged(surfaces);

        // Shake-off: fast window motion sheds its snow.
        for (const [id, v] of velocities)
            this._controller.applyWindowMotion(id, v);

        this._controller.tick(TICK_MS);
    }

    _applyFullscreenPause(rects) {
        const mode = this._fullscreenPauseMode;
        const monitors = Main.layoutManager.monitors;
        let anyFullscreen = false;
        const fullscreenMonitors = new Set();
        for (const r of rects) {
            if (r.kind !== 'window' || !r.fullscreen)
                continue;
            anyFullscreen = true;
            fullscreenMonitors.add(r.monitor);
        }
        for (let i = 0; i < monitors.length; i++) {
            let paused = false;
            if (mode === 'per-monitor')
                paused = fullscreenMonitors.has(i);
            else if (mode === 'global')
                paused = anyFullscreen;
            this._controller.setPaused(i, paused);
        }
    }

    disable() {
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = null;
        }
        this._tracker?.stop();
        this._tracker = null;
        this._controller = null;
        if (this._renderer) {
            this._renderer.clear();
            this._renderer = null;
        }
        if (this._stage) {
            this._stage.disable();
            this._stage = null;
        }
        console.log('[let-it-snow] disabled');
    }
}
