import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Full-bleed, click-through overlay actor per monitor. This is where all
 * weather is drawn. Actors are never reactive, so the overlay can never
 * interfere with input.
 *
 * Insertion uses addTopChrome with affectsInputRegion: false and
 * trackFullscreen: true, which gives us:
 *   - above app windows (top chrome),
 *   - zero input-region impact,
 *   - hidden automatically on monitors with a fullscreen window
 *     (trackFullscreen) - the per-monitor pause in a later task layers
 *     on top of this.
 * The debug tint exists to verify stacking during the stage spike.
 */
export class Stage {
    constructor({ debug = false } = {}) {
        this.debug = debug;
        this.monitorActors = new Map();
    }

    enable() {
        this.disable();
        const monitors = Main.layoutManager.monitors;
        for (let i = 0; i < monitors.length; i++) {
            const m = monitors[i];
            const actor = new Clutter.Actor({
                name: `let-it-snow-stage-${i}`,
                reactive: false,
                x: m.x,
                y: m.y,
                width: m.width,
                height: m.height,
            });
            if (this.debug) {
                actor.background_color = Clutter.Color.from_string('red')[1];
                actor.opacity = 60;
            }
            Main.layoutManager.addTopChrome(actor, {
                affectsInputRegion: false,
                trackFullscreen: true,
            });
            this.monitorActors.set(i, actor);
        }
        console.log(`[let-it-snow] stage enabled: ${this.monitorActors.size} monitor(s)`);
    }

    disable() {
        for (const actor of this.monitorActors.values()) {
            try {
                Main.layoutManager.removeChrome(actor);
            } catch (e) {
                console.warn(`[let-it-snow] removeChrome failed: ${e.message}`);
            }
            actor.destroy();
        }
        this.monitorActors.clear();
    }
}
