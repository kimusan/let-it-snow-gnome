import { test, equal } from './harness.js';
import { iconName, titleText } from '../src/weather/display.js';

test('live snow and rain codes map to their icons', () => {
    equal(iconName({ source: 'live', liveCode: 73 }), 'weather-snow-symbolic');
    equal(iconName({ source: 'live', liveCode: 63 }), 'weather-showers-symbolic');
});

test('dry-but-cloudy live day shows clouds, not sun', () => {
    equal(iconName({ source: 'live', liveCode: 3 }), 'weather-overcast-symbolic');
    equal(iconName({ source: 'live', liveCode: 45 }), 'weather-fog-symbolic');
    equal(iconName({ source: 'live', liveCode: 0 }), 'weather-clear-symbolic');
});

test('manual mode ignores the stale live code', () => {
    equal(iconName({ source: 'manual', liveCode: 73, type: 'snow' }),
        'weather-snow-symbolic');
    equal(iconName({ source: 'manual', liveCode: 73, type: 'rain' }),
        'weather-showers-symbolic');
});

test('never-connected live mode falls back to clear', () => {
    equal(iconName({ source: 'live', liveCode: -1 }), 'weather-clear-symbolic');
});

test('manual title names the configured weather', () => {
    equal(titleText({ source: 'manual', type: 'snow', intensity: 'heavy' }),
        'Snow — heavy (manual settings)');
});

test('live title passes the status through and explains dry non-clear days', () => {
    equal(titleText({ source: 'live', liveStatus: 'Live: light snow, 12 km/h NW' }),
        'Light snow, 12 km/h NW');
    equal(titleText({ source: 'live', liveStatus: 'Live: clear outside' }),
        'Clear sky — desktop dry');
    equal(titleText({ source: 'live', liveStatus: '' }), 'Connecting…');
});
