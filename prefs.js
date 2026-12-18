import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class LetItSnowPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_title('Let It Snow');

        const page = new Adw.PreferencesPage();
        window.add(page);

        // --- Weather ---
        const weatherGroup = new Adw.PreferencesGroup({ title: 'Weather' });
        page.add(weatherGroup);

        weatherGroup.add(this._switchRow(settings, 'weather-enabled', 'Weather enabled',
            'Render weather on the desktop'));
        weatherGroup.add(this._comboRow(settings, 'weather-type', 'Type',
            [['snow', 'Snow'], ['rain', 'Rain']]));
        weatherGroup.add(this._comboRow(settings, 'intensity', 'Intensity',
            [['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']]));

        // --- Wind ---
        const windGroup = new Adw.PreferencesGroup({ title: 'Wind' });
        page.add(windGroup);

        const strength = new Gtk.Adjustment({
            lower: 0, upper: 1, step_increment: 0.05, page_increment: 0.2,
        });
        windGroup.add(this._scaleRow(settings, 'wind-strength', 'Strength', strength));
        windGroup.add(this._comboRow(settings, 'wind-direction-mode', 'Direction mode',
            [['fixed', 'Fixed'], ['variable', 'Variable']]));
        const directionRow = this._spinRow(settings, 'wind-direction', 'Direction (degrees)',
            0, 359, 1);
        windGroup.add(directionRow);
        const updateDirectionSensitive = () => {
            directionRow.sensitive = settings.get_string('wind-direction-mode') === 'fixed';
        };
        settings.connect('changed::wind-direction-mode', updateDirectionSensitive);
        updateDirectionSensitive();
        windGroup.add(this._switchRow(settings, 'gusts-enabled', 'Gusts',
            'Occasional stronger bursts from varying directions'));

        // --- Interaction ---
        const interactGroup = new Adw.PreferencesGroup({ title: 'Interaction' });
        page.add(interactGroup);

        interactGroup.add(this._switchRow(settings, 'collect-on-windows', 'Collect on windows',
            'Snow and water collect on exposed window edges and panels'));
        interactGroup.add(this._switchRow(settings, 'corner-drape', 'Hang snow over corners',
            'Drape the pile ends past the window edge to cover rounded corners'));
        interactGroup.add(this._switchRow(settings, 'shakeoff-enabled', 'Shake off on fast movement',
            'Moving a window fast shakes its snow off'));
        interactGroup.add(this._comboRow(settings, 'fullscreen-pause', 'Fullscreen pause',
            [['per-monitor', 'Per monitor'], ['global', 'Global'], ['never', 'Never']]));

        // --- Performance ---
        const perfGroup = new Adw.PreferencesGroup({ title: 'Performance' });
        page.add(perfGroup);

        const budgetRow = new Adw.ActionRow({
            title: 'Current particle budget',
            subtitle: 'Managed automatically by the watchdog based on frame cost',
        });
        const budgetLabel = new Gtk.Label();
        budgetRow.add_suffix(budgetLabel);
        const updateBudget = () => {
            budgetLabel.label = String(settings.get_int('watchdog-budget'));
        };
        settings.connect('changed::watchdog-budget', updateBudget);
        updateBudget();
        perfGroup.add(budgetRow);
    }

    _switchRow(settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({ title, subtitle });
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _comboRow(settings, key, title, entries) {
        const model = new Gtk.StringList();
        const nickByIndex = [];
        for (const [nick, label] of entries) {
            model.append(label);
            nickByIndex.push(nick);
        }
        const row = new Adw.ComboRow({ title, model });
        const applyFromSettings = () => {
            const nick = settings.get_string(key);
            const index = nickByIndex.indexOf(nick);
            if (index >= 0)
                row.selected = index;
        };
        row.connect('notify::selected', () => {
            settings.set_string(key, nickByIndex[row.selected]);
        });
        settings.connect(`changed::${key}`, applyFromSettings);
        applyFromSettings();
        return row;
    }

    _scaleRow(settings, key, title, adjustment) {
        const row = new Adw.ActionRow({ title });
        const scale = new Gtk.Scale({
            adjustment,
            hexpand: true,
            draw_value: true,
            digits: 2,
        });
        row.add_suffix(scale);
        settings.bind(key, adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _spinRow(settings, key, title, min, max, step) {
        const row = new Adw.ActionRow({ title });
        const spin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({ lower: min, upper: max, step_increment: step }),
            hexpand: true,
        });
        row.add_suffix(spin);
        settings.bind(key, spin, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }
}
