import { test, equal, ok } from './harness.js';
import { NullRenderer, sideStreakLength } from '../src/render/renderer.js';

test('side streak length follows the flow', () => {
    equal(sideStreakLength(0), 0, 'no flow, no streak');
    equal(sideStreakLength(-5), 0, 'negative flow clamps to zero');
    ok(sideStreakLength(20) > sideStreakLength(5), 'more flow means a longer streak');
    ok(sideStreakLength(20) === sideStreakLength(20), 'deterministic');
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
