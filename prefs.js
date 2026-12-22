import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { geocodeCity } from './src/liveWeather.js';
import { statusRowText } from './src/weather/display.js';

const REPO_URL = 'https://github.com/kimusan/let-it-snow-gnome';
// Human-facing version, matching the release tag (vX.Y). Bumped
// together with metadata.json's EGO integer at release time -
// see docs/superpowers/notes/release.md. metadata.version is the
// extensions.gnome.org upload counter and never matches the tag.
const DISPLAY_VERSION = '1.4';
const GNOME_BLURB = 'Watched over by a crew of weather gnomes ' +
    'that shovel snow, hang on to shaken windows, and ' +
    'start snowball fights.';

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
        const typeRow = this._comboRow(settings, 'weather-type', 'Type',
            [['snow', 'Snow'], ['rain', 'Rain']]);
        weatherGroup.add(typeRow);
        const intensityRow = this._comboRow(settings, 'intensity', 'Intensity',
            [['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']]);
        weatherGroup.add(intensityRow);

        // --- Wind ---
        const windGroup = new Adw.PreferencesGroup({ title: 'Wind' });
        page.add(windGroup);

        const strength = new Gtk.Adjustment({
            lower: 0, upper: 1, step_increment: 0.05, page_increment: 0.2,
        });
        const strengthRow = this._scaleRow(settings, 'wind-strength', 'Strength', strength);
        windGroup.add(strengthRow);
        const dirModeRow = this._comboRow(settings, 'wind-direction-mode', 'Direction mode',
            [['fixed', 'Fixed'], ['variable', 'Variable']]);
        windGroup.add(dirModeRow);
        const directionRow = this._spinRow(settings, 'wind-direction', 'Direction (degrees)',
            'Compass direction the wind blows towards', 0, 359, 1);
        windGroup.add(directionRow);
        const gustsRow = this._switchRow(settings, 'gusts-enabled', 'Gusts',
            'Occasional stronger bursts from varying directions');
        windGroup.add(gustsRow);

        // --- Panel ---
        const panelGroup = new Adw.PreferencesGroup({ title: 'Panel' });
        page.add(panelGroup);

        panelGroup.add(this._switchRow(settings, 'show-panel-icon', 'Panel icon',
            'Show a panel icon with the master switch, the current weather and preferences access'));

        // --- Creatures ---
        const creaturesGroup = new Adw.PreferencesGroup({ title: 'Creatures' });
        page.add(creaturesGroup);

        creaturesGroup.add(this._switchRow(settings, 'creatures-enabled', 'Gnomes',
            'Small gnomes occasionally walk along the panel while the computer is idle'));
        creaturesGroup.add(this._spinRow(settings, 'gnome-idle-delay', 'Idle delay',
            'Seconds of idle time before the first gnome arrives',
            5, 600, 5, 'seconds'));
        creaturesGroup.add(this._spinRow(settings, 'gnome-arrival-spacing', 'Arrival spacing',
            'Seconds between gnome arrivals, counted from the last arrival',
            5, 300, 5, 'seconds'));
        creaturesGroup.add(this._spinRow(settings, 'gnome-max-concurrent', 'Maximum gnomes at once',
            'How many gnomes may visit at the same time',
            1, 5, 1, 'gnomes'));
        creaturesGroup.add(this._spinRow(settings, 'gnome-size', 'Gnome size',
            'Gnome height as a percentage of the size derived from the dock',
            50, 200, 5, '%'));
        creaturesGroup.add(this._comboRow(settings, 'gnome-show-mode', 'Show gnomes', [
            ['idle-only', 'Only while idle'],
            ['always', 'Always (they will happily fight while you work)'],
        ]));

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

        // --- Live weather ---
        const liveGroup = new Adw.PreferencesGroup({ title: 'Live weather' });
        page.add(liveGroup);

        liveGroup.add(this._comboRow(settings, 'weather-source', 'Weather source',
            [['manual', 'Manual'], ['live', 'Live (real conditions)']]));
        const locationRow = this._comboRow(settings, 'location-mode', 'Location',
            [['auto', 'Automatic (GeoClue)'], ['manual', 'Search city']]);
        liveGroup.add(locationRow);

        // City search: entry fires on Enter, results appear as
        // clickable rows; picking one stores the location. Stale
        // async results are ignored via a generation counter.
        const searchRow = new Adw.ActionRow({ title: 'City search' });
        const searchEntry = new Gtk.SearchEntry({
            hexpand: true,
            placeholder_text: 'Type a city and press Enter',
        });
        searchRow.add_suffix(searchEntry);
        liveGroup.add(searchRow);
        const searchResults = [];
        const clearResults = () => {
            for (const row of searchResults)
                liveGroup.remove(row);
            searchResults.length = 0;
        };
        const cityRow = new Adw.ActionRow({
            title: 'Selected location',
            subtitle: settings.get_string('location-name') || 'None',
        });
        liveGroup.add(cityRow);
        let searchGen = 0;
        searchEntry.connect('activate', () => {
            const query = searchEntry.text.trim();
            if (!query)
                return;
            clearResults();
            const gen = ++searchGen;
            geocodeCity(query).then(results => {
                if (gen !== searchGen)
                    return; // a newer search superseded this one
                for (const r of results.slice(0, 5)) {
                    const row = new Adw.ActionRow({
                        title: r.name,
                        subtitle: `${r.lat.toFixed(2)}, ${r.lon.toFixed(2)}`,
                        activatable: true,
                    });
                    row.connect('activated', () => {
                        settings.set_string('location-name', r.name);
                        settings.set_double('location-lat', r.lat);
                        settings.set_double('location-lon', r.lon);
                        cityRow.subtitle = r.name;
                        clearResults();
                    });
                    searchResults.push(row);
                    liveGroup.add(row);
                }
                if (results.length === 0) {
                    const none = new Adw.ActionRow({
                        title: `No city matching "${query}"`,
                    });
                    searchResults.push(none);
                    liveGroup.add(none);
                }
            }).catch(e => {
                if (gen !== searchGen)
                    return;
                const errRow = new Adw.ActionRow({
                    title: 'City search failed',
                    subtitle: String(e),
                });
                searchResults.push(errRow);
                liveGroup.add(errRow);
            });
        });

        // Status: the extension writes live-status / live-last-success
        // over GSettings (prefs is a separate process); render them
        // with a local minute timer for the "updated N min ago" part.
        const statusRow = new Adw.ActionRow({ title: 'Status' });
        const statusLabel = new Gtk.Label({ wrap: true });
        statusRow.add_suffix(statusLabel);
        liveGroup.add(statusRow);
        const updateStatus = () => {
            statusLabel.label = statusRowText({
                source: settings.get_string('weather-source'),
                status: settings.get_string('live-status'),
                lastSuccess: settings.get_int64('live-last-success'),
                nowSec: Math.floor(Date.now() / 1000),
            });
        };
        settings.connect('changed::live-status', updateStatus);
        settings.connect('changed::live-last-success', updateStatus);
        settings.connect('changed::weather-source', updateStatus);
        updateStatus();
        const statusTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
            updateStatus();
            return GLib.SOURCE_CONTINUE;
        });
        window.connect('destroy', () => GLib.source_remove(statusTimer));

        // In live mode the sky owns the weather-defining rows; the
        // master switch and the interaction rows stay with the user.
        const updateLiveSensitive = () => {
            const live = settings.get_string('weather-source') === 'live';
            for (const row of [typeRow, intensityRow, strengthRow, dirModeRow, gustsRow])
                row.sensitive = !live;
            directionRow.sensitive =
                !live && settings.get_string('wind-direction-mode') === 'fixed';
            searchRow.sensitive =
                settings.get_string('location-mode') === 'manual';
        };
        settings.connect('changed::weather-source', updateLiveSensitive);
        settings.connect('changed::wind-direction-mode', updateLiveSensitive);
        settings.connect('changed::location-mode', updateLiveSensitive);
        updateLiveSensitive();

        // --- Performance ---
        const perfGroup = new Adw.PreferencesGroup({ title: 'Performance' });
        page.add(perfGroup);

        perfGroup.add(this._switchRow(settings, 'auto-performance',
            'Automatic performance',
            'The watchdog shrinks and grows the particle budget with the frame cost'));

        const budgetRow = new Adw.ActionRow({
            title: 'Current particle budget',
            subtitle: 'The live value the watchdog has settled on',
        });
        const budgetLabel = new Gtk.Label();
        budgetRow.add_suffix(budgetLabel);
        const updateBudget = () => {
            budgetLabel.label = String(settings.get_int('watchdog-budget'));
        };
        settings.connect('changed::watchdog-budget', updateBudget);
        updateBudget();
        perfGroup.add(budgetRow);

        perfGroup.add(this._spinRow(settings, 'watchdog-budget',
            'Particle budget',
            'Maximum flakes on screen; used as-is when automatic performance is off',
            50, 8000, 50, 'flakes'));

        // --- About ---
        const aboutGroup = new Adw.PreferencesGroup({ title: 'About' });
        page.add(aboutGroup);
        aboutGroup.add(this._aboutRow(window));
    }

    /** The About row: presents the standard libadwaita about
     * window. Name, version and description come live from
     * metadata, so a release bump updates them automatically. */
    _aboutRow(window) {
        const meta = this.metadata;
        const row = new Adw.ActionRow({
            title: 'About Let It Snow',
            subtitle: `Version ${DISPLAY_VERSION}`,
        });
        row.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));
        row.activatable = true;
        row.connect('activated', () => {
            const about = new Adw.AboutWindow({
                transient_for: window,
                application_name: 'Let It Snow',
                application_icon: 'weather-snow-symbolic',
                version: DISPLAY_VERSION,
                comments: `${meta.description} ${GNOME_BLURB}`,
                website: REPO_URL,
                issue_url: `${REPO_URL}/issues`,
                developers: ['Kim Schulz'],
            });
            about.present();
        });
        return row;
    }

    _switchRow(settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({ title, subtitle });
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _spinRow(settings, key, title, subtitle, min, max, step, unit) {
        // The adjustment's value binds straight to the int key;
        // gsettings/dconf edits reflect through the bind. A unit
        // label in the suffix slot says what the number means.
        const row = new Adw.SpinRow({
            title, subtitle,
            adjustment: new Gtk.Adjustment({
                lower: min, upper: max,
                step_increment: step, page_increment: step * 10,
            }),
        });
        if (unit)
            row.add_suffix(new Gtk.Label({ label: unit, use_markup: false }));
        settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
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
}
