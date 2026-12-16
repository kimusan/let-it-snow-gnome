import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

export default class LetItSnowExtension extends Extension {
    enable() {
        console.log(`[let-it-snow] enabled (${this.uuid})`);
    }

    disable() {
        console.log('[let-it-snow] disabled');
    }
}
