// Shell glue: the panel indicator. Icon shows the weather; the
// menu states it in words, carries the master switch (the same
// weather-enabled key as preferences) and opens preferences.

import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { iconName, titleText } from './weather/display.js';

const INDICATOR_ID = 'let-it-snow';
// Dimmed look while weather is not rendering.
const INACTIVE_OPACITY = 102; // 40%

export class PanelIndicator {
    constructor({ settings, onToggleEnabled, onOpenPreferences }) {
        this._settings = settings;
        this._onToggleEnabled = onToggleEnabled;
        this._onOpenPreferences = onOpenPreferences;
        this._active = false;

        this._button = new PanelMenu.Button(0.0, 'Let It Snow');
        this._icon = new St.Icon({
            style_class: 'system-status-icon',
            icon_name: 'weather-clear-symbolic',
        });
        this._button.add_child(this._icon);

        this._titleItem = new PopupMenu.PopupMenuItem('', {
            reactive: false,
            can_focus: false,
        });
        this._titleItem.label.add_style_class_name('dim-label');
        this._button.menu.addMenuItem(this._titleItem);
        this._button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._switchItem = new PopupMenu.PopupSwitchMenuItem(
            'Weather enabled', this._settings.get_boolean('weather-enabled'));
        this._switchItem.connect('toggled', (item, state) =>
            this._onToggleEnabled(state));
        this._button.menu.addMenuItem(this._switchItem);
        this._button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem('Preferences…');
        prefsItem.connect('activate', () => this._onOpenPreferences());
        this._button.menu.addMenuItem(prefsItem);

        // Re-render whenever a key we display changes.
        this._signalIds = [];
        const renderKeys = ['weather-source', 'weather-type', 'intensity',
            'live-status', 'live-weather-code'];
        for (const key of renderKeys) {
            this._signalIds.push(this._settings.connect(`changed::${key}`,
                () => this._render()));
        }
        // The switch follows the key (prefs writes it too); setting
        // the state programmatically does not emit 'toggled'.
        this._signalIds.push(this._settings.connect('changed::weather-enabled',
            () => this._syncSwitch()));
        // Visibility is ours to own; the extension ignores this key.
        this._signalIds.push(this._settings.connect('changed::show-panel-icon',
            () => this._syncVisibility()));

        this._render();
        Main.panel.addToStatusArea(INDICATOR_ID, this._button);
        this._syncVisibility();
    }

    _render() {
        const s = this._settings;
        this._icon.icon_name = iconName({
            source: s.get_string('weather-source'),
            liveCode: s.get_int('live-weather-code'),
            type: s.get_string('weather-type'),
        });
        this._titleItem.label.text = titleText({
            source: s.get_string('weather-source'),
            liveStatus: s.get_string('live-status'),
            type: s.get_string('weather-type'),
            intensity: s.get_string('intensity'),
        });
    }

    _syncSwitch() {
        this._switchItem.setToggleState(
            this._settings.get_boolean('weather-enabled'));
    }

    _syncVisibility() {
        if (this._settings.get_boolean('show-panel-icon'))
            this._button.show();
        else
            this._button.hide();
    }

    /**
     * Whether weather is currently rendering on the desktop; false
     * dims the icon (clear sky, master switch off, ...).
     */
    setActive(active) {
        this._active = !!active;
        this._icon.opacity = this._active ? 255 : INACTIVE_OPACITY;
    }

    destroy() {
        for (const id of this._signalIds)
            this._settings.disconnect(id);
        this._signalIds = [];
        this._button.destroy();
    }
}
