import Adw from 'gi://Adw';
import { ExtensionPreferences } from 'resource:///org/gnome/shell/extensions/prefs.js';

export default class LetItSnowPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        // Real settings UI is added in a later task.
        window.add(new Adw.PreferencesPage());
    }
}
