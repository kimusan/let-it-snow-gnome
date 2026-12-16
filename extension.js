import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { Stage } from './src/stage.js';
import { getSettings, snapshot } from './src/settings.js';
import { SurfaceRegistry } from './src/weather/surfaceModel.js';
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

        // Demo mode: three synthetic windows on the primary monitor so
        // the effect is visible before the real window tracker lands.
        const pm = Main.layoutManager.primaryMonitor;
        this._registry = new SurfaceRegistry();
        this._controller.onSurfacesChanged(this._registry.update([
            { id: 'demo1', kind: 'window', x: Math.round(pm.x + pm.width * 0.08), y: Math.round(pm.y + pm.height * 0.32), w: Math.round(pm.width * 0.3), h: Math.round(pm.height * 0.4), maximized: false, monitor: 0 },
            { id: 'demo2', kind: 'window', x: Math.round(pm.x + pm.width * 0.52), y: Math.round(pm.y + pm.height * 0.5), w: Math.round(pm.width * 0.36), h: Math.round(pm.height * 0.34), maximized: false, monitor: 0 },
            { id: 'demo3', kind: 'window', x: Math.round(pm.x + pm.width * 0.42), y: Math.round(pm.y + pm.height * 0.16), w: Math.round(pm.width * 0.24), h: Math.round(pm.height * 0.26), maximized: false, monitor: 0 },
        ]).all);

        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
            if (this._controller.failed) {
                console.warn('[let-it-snow] controller self-disabled; stopping tick');
                this._timer = null;
                return GLib.SOURCE_REMOVE;
            }
            this._controller.tick(TICK_MS);
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = null;
        }
        this._controller = null;
        this._registry = null;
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
