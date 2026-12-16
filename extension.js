import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { Stage } from './src/stage.js';

export default class LetItSnowExtension extends Extension {
    enable() {
        console.log(`[let-it-snow] enabled (${this.uuid})`);
        // Stage spike: debug tint stays on until stacking is verified.
        this._stage = new Stage({ debug: true });
        this._stage.enable();
    }

    disable() {
        if (this._stage) {
            this._stage.disable();
            this._stage = null;
        }
        console.log('[let-it-snow] disabled');
    }
}
