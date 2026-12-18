import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const UUID = 'let-it-snow@kim.schulz.dk';

export function getSettings() {
    const ext = Extension.lookupByUUID(UUID);
    if (!ext)
        throw new Error(`[let-it-snow] extension ${UUID} not loaded`);
    return ext.getSettings();
}

/**
 * Flatten GSettings into the plain snapshot consumed by the pure
 * simulation modules (they never touch gi:// anything).
 */
export function snapshot(settings) {
    return {
        enabled: settings.get_boolean('weather-enabled'),
        type: settings.get_string('weather-type'),
        intensity: settings.get_string('intensity'),
        windStrength: settings.get_double('wind-strength'),
        windDirectionMode: settings.get_string('wind-direction-mode'),
        windDirection: settings.get_int('wind-direction'),
        gusts: settings.get_boolean('gusts-enabled'),
        collectOnWindows: settings.get_boolean('collect-on-windows'),
        cornerDrape: settings.get_boolean('corner-drape'),
        shakeoff: settings.get_boolean('shakeoff-enabled'),
        fullscreenPause: settings.get_string('fullscreen-pause'),
        budget: settings.get_int('watchdog-budget'),
        weatherSource: settings.get_string('weather-source'),
        showPanelIcon: settings.get_boolean('show-panel-icon'),
    };
}
