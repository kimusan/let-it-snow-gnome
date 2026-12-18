import { test, equal } from './harness.js';
import { iconName, titleText, statusRowText } from '../src/weather/display.js';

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

test('status row hides a stale live status in manual mode', () => {
    // Regression: leaving live mode never cleared live-status, so the
    // prefs Status row kept rendering last week's weather with a
    // ticking age while the source combo said Manual.
    equal(statusRowText({ source: 'manual', status: 'Live: clear outside',
        lastSuccess: 1000, nowSec: 4000 }), 'Not in live mode');
});

test('status row renders the live status with its age', () => {
    equal(statusRowText({ source: 'live', status: 'Live: light snow',
        lastSuccess: 1000, nowSec: 4000 }), 'light snow - updated 50 min ago');
});

test('status row without a success time shows the status alone', () => {
    equal(statusRowText({ source: 'live', status: 'Locating...',
        lastSuccess: 0, nowSec: 4000 }), 'Locating...');
    equal(statusRowText({ source: 'live', status: '',
        lastSuccess: 0, nowSec: 4000 }), 'Not in live mode');
});
