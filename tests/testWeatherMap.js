import { test, equal, ok } from './harness.js';
import { mapReport } from '../src/weather/weatherMap.js';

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
