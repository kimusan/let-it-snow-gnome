import { test, equal, ok } from './harness.js';
import { NullRenderer, sideStreakLength, cornerTaper, CORNER_INSET } from '../src/render/renderer.js';

test('side streak length follows the flow', () => {
    equal(sideStreakLength(0), 0, 'no flow, no streak');
    equal(sideStreakLength(-5), 0, 'negative flow clamps to zero');
    ok(sideStreakLength(20) > sideStreakLength(5), 'more flow means a longer streak');
    ok(sideStreakLength(20) === sideStreakLength(20), 'deterministic');
});

test('side streaks are visible at modest flow', () => {
    // First live verification: streaks never showed. A typical side
    // flow sits near 10 units; a 0.5px-per-unit draw was invisible.
    // The draw must be generous enough to read as running water.
    ok(sideStreakLength(10) >= 10,
        `streak at flow 10 is clearly visible, got ${sideStreakLength(10)}`);
});

test('side streak length is capped', () => {
    const huge = sideStreakLength(1e6);
    ok(huge > 0, 'huge flow still draws a streak');
    ok(huge <= 300, `capped below the window height, got ${huge}`);
    ok(sideStreakLength(1e9) === huge, 'cap is a hard ceiling');
});

test('NullRenderer records profiles by id', () => {
    const renderer = new NullRenderer();
    const profile = { marker: 1 };
    renderer.syncSurfaces(new Map([['win1', { rect: {}, profile }]]));
    equal(renderer.profiles.get('win1'), profile, 'profile stored');
    renderer.syncSurfaces(new Map());
    equal(renderer.profiles.has('win1'), false, 'profile dropped with the surface');
});

test('corner taper fades the pile ends', () => {
    // Adwaita windows cut rounded corners inside the bounding box,
    // so a full-width rectangular ledge sticks out over the curve.
    // The drawn pile must taper to nothing at the rect corners.
    equal(cornerTaper(0, 500), 0, 'nothing at the very corner');
    equal(cornerTaper(500, 500), 0, 'nothing at the far corner');
    equal(cornerTaper(250, 500), 1, 'full height mid-window');
    equal(cornerTaper(CORNER_INSET, 500), 1, 'full height at the inset');
    const mid = cornerTaper(6, 500);
    ok(mid > 0 && mid < 1, `ramps smoothly inside the inset, got ${mid}`);
    equal(cornerTaper(50, 100), 1, 'narrow surface keeps full height mid-span');
    ok(cornerTaper(10, 16) > 0, 'degenerate-narrow surface still draws something');
});
