import { test, equal, ok } from './harness.js';
import { mapReport, mergeLiveSnapshot, effectiveSnapshot } from '../src/weather/weatherMap.js';

test('snow by snowfall rate picks type and intensity', () => {
    const r = mapReport({ weathercode: 73, snowfall: 3.0, precipitation: 3.0,
        windspeed: 12, winddirection: 315, windgusts: 20 });
    equal(r.precipitating, true);
    equal(r.type, 'snow');
    equal(r.intensity, 'heavy');
});

test('rain by precipitation rate', () => {
    const r = mapReport({ weathercode: 63, precipitation: 4.0, snowfall: 0,
        windspeed: 6, winddirection: 90, windgusts: 7 });
    equal(r.type, 'rain');
    equal(r.intensity, 'medium');
});

test('clear report is dry', () => {
    const r = mapReport({ weathercode: 0, precipitation: 0, snowfall: 0,
        windspeed: 5, winddirection: 0, windgusts: 6 });
    equal(r.precipitating, false);
});

test('WMO code breaks near-zero-rate ties', () => {
    // Code 71 (snow) with negligible snowfall rate still snows lightly.
    const r = mapReport({ weathercode: 71, precipitation: 0.02, snowfall: 0.01,
        windspeed: 3, winddirection: 0, windgusts: 4 });
    equal(r.type, 'snow');
    equal(r.intensity, 'light');
    // Code 0 with a stray 0.05 mm/h reading stays dry.
    equal(mapReport({ weathercode: 0, precipitation: 0.05, snowfall: 0,
        windspeed: 1, winddirection: 0, windgusts: 1 }).precipitating, false);
});

test('wind is quantized so poll noise never rebuilds the model', () => {
    const a = mapReport({ weathercode: 71, snowfall: 1, precipitation: 1,
        windspeed: 12.3, winddirection: 187.1, windgusts: 25 });
    const b = mapReport({ weathercode: 71, snowfall: 1, precipitation: 1,
        windspeed: 12.6, winddirection: 187.4, windgusts: 25 });
    equal(a.windStrength, b.windStrength);
    equal(a.windDirection, b.windDirection);
    equal(a.windStrength % 0.05 < 1e-9, true);
    equal(a.windDirection % 5, 0);
});

test('gusts on only when gust meaningfully exceeds mean', () => {
    const calm = mapReport({ weathercode: 63, precipitation: 2, snowfall: 0,
        windspeed: 10, winddirection: 0, windgusts: 15 });
    const gusty = mapReport({ weathercode: 63, precipitation: 2, snowfall: 0,
        windspeed: 10, winddirection: 0, windgusts: 22 });
    equal(calm.gusts, false);
    equal(gusty.gusts, true);
});

test('malformed report degrades to dry with finite output', () => {
    const r = mapReport({});
    equal(r.precipitating, false);
    const r2 = mapReport({ weathercode: null, precipitation: 'x',
        snowfall: NaN, windspeed: undefined, winddirection: Infinity,
        windgusts: -1 });
    equal(r2.precipitating, false);
    ok(Number.isFinite(r2.windStrength) && Number.isFinite(r2.windDirection));
});

// Fixture: the manual snapshot shape src/settings.js snapshot() returns.
const MANUAL = {
    enabled: true,
    type: 'rain',
    intensity: 'light',
    windStrength: 0.2,
    windDirectionMode: 'variable',
    windDirection: 45,
    gusts: false,
    collectOnWindows: true,
    cornerDrape: true,
    shakeoff: true,
    fullscreenPause: 'per-monitor',
    budget: 400,
};
const LIVE_SNOW = mapReport({ weathercode: 73, snowfall: 3.0, precipitation: 3.0,
    windspeed: 30, winddirection: 315, windgusts: 44 });
const LIVE_DRY = mapReport({ weathercode: 0, precipitation: 0, snowfall: 0,
    windspeed: 5, winddirection: 20, windgusts: 6 });

test('snapshots carry a precipitating flag for the gnomes', () => {
    // Manual mode always precipitates (only snow/rain exist).
    const m = effectiveSnapshot({ manual: MANUAL, live: LIVE_SNOW,
        source: 'manual', masterEnabled: true, budget: 400 });
    equal(m.precipitating, true);
    // A dry live report marks the merged snapshot dry - that is
    // what makes sunny-day gnome behavior possible.
    const d = effectiveSnapshot({ manual: MANUAL, live: LIVE_DRY,
        source: 'live', masterEnabled: true, budget: 400 });
    equal(d.precipitating, false);
    // And a precipitating live report keeps it true.
    const w = effectiveSnapshot({ manual: MANUAL, live: LIVE_SNOW,
        source: 'live', masterEnabled: true, budget: 400 });
    equal(w.precipitating, true);
});

test('master switch off stays off regardless of the report', () => {
    const s = mergeLiveSnapshot({ manual: MANUAL, live: LIVE_SNOW,
        masterEnabled: false, budget: 120 });
    equal(s.enabled, false);
});

test('live weather drives the weather-defining fields', () => {
    const s = mergeLiveSnapshot({ manual: MANUAL, live: LIVE_SNOW,
        masterEnabled: true, budget: 120 });
    equal(s.enabled, true);
    equal(s.type, 'snow');
    equal(s.intensity, 'heavy');
    equal(s.windDirectionMode, 'fixed');
    equal(s.windStrength, LIVE_SNOW.windStrength);
    equal(s.windDirection, LIVE_SNOW.windDirection);
    equal(s.gusts, LIVE_SNOW.gusts);
});

test('dry report disables weather but keeps user fields', () => {
    const s = mergeLiveSnapshot({ manual: MANUAL, live: LIVE_DRY,
        masterEnabled: true, budget: 120 });
    equal(s.enabled, false);
    equal(s.collectOnWindows, MANUAL.collectOnWindows);
    equal(s.cornerDrape, MANUAL.cornerDrape);
    equal(s.shakeoff, MANUAL.shakeoff);
    equal(s.fullscreenPause, MANUAL.fullscreenPause);
    equal(s.budget, 120);
});

test('budget re-apply in live dry mode stays dry', () => {
    // Regression: the watchdog applies a new budget by re-applying
    // settings; in live mode that re-apply must go through the merge,
    // not the raw manual snapshot (which would resurrect manual snow
    // on a clear day).
    const s = effectiveSnapshot({ manual: MANUAL, live: LIVE_DRY,
        source: 'live', masterEnabled: true, budget: 250 });
    equal(s.enabled, false);
    equal(s.budget, 250);
});

test('effectiveSnapshot with no report yet applies manual settings', () => {
    // Before the first successful poll, live mode runs on manual
    // settings - the service has not said anything yet.
    const s = effectiveSnapshot({ manual: MANUAL, live: null,
        source: 'live', masterEnabled: true, budget: 400 });
    equal(s.enabled, MANUAL.enabled);
    equal(s.type, MANUAL.type);
});

test('effectiveSnapshot in manual mode ignores live reports', () => {
    const s = effectiveSnapshot({ manual: MANUAL, live: LIVE_SNOW,
        source: 'manual', masterEnabled: true, budget: 300 });
    equal(s.type, MANUAL.type);
    equal(s.windDirectionMode, MANUAL.windDirectionMode);
});
