import { test, equal, ok } from './harness.js';
import { WeatherController } from '../src/weather/controller.js';
import { NullRenderer } from '../src/render/renderer.js';

const SNOW_SETTINGS = {
    enabled: true,
    type: 'snow',
    intensity: 'light',
    windStrength: 0,
    windDirectionMode: 'fixed',
    windDirection: 0,
    gusts: false,
    collectOnWindows: true,
    shakeoff: true,
    fullscreenPause: 'per-monitor',
    budget: 400,
};

const SPAWN_RECTS = [{ x: 0, y: 0, w: 700, h: 1080, monitor: 0 }];
const WIN = { id: 'win1', kind: 'window', x: 100, y: 600, w: 500, h: 400, exposed: true, monitor: 0 };

function makeController(renderer, settings = SNOW_SETTINGS) {
    const controller = new WeatherController({
        renderer,
        settings,
        spawnRects: SPAWN_RECTS,
    });
    controller.onSurfacesChanged([WIN]);
    return controller;
}

test('snow lands and grows a profile', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 300; i++)
        controller.tick(250);
    const profile = renderer.profiles.get('win1');
    ok(profile, 'renderer saw the profile');
    ok(profile.totalSnow() > 0, `profile accumulated snow, got ${profile.totalSnow()}`);
});

test('fast window motion sheds snow', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 300; i++)
        controller.tick(250);
    const before = renderer.profiles.get('win1').totalSnow();
    ok(before > 5, `pile exists before shaking, got ${before}`);
    const particleCountBefore = renderer.particleCount;
    controller.applyWindowMotion('win1', { vx: 1500, vy: 0, speed: 2000 });
    controller.tick(33);
    const after = renderer.profiles.get('win1').totalSnow();
    ok(after < before, `pile shrank from ${before} to ${after}`);
    ok(renderer.particleCount > particleCountBefore, 'shed snow became free flakes');
});

test('slow window motion sheds nothing', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 300; i++)
        controller.tick(250);
    const before = renderer.profiles.get('win1').totalSnow();
    controller.applyWindowMotion('win1', { vx: 50, vy: 10, speed: 100 });
    controller.tick(33);
    const after = renderer.profiles.get('win1').totalSnow();
    ok(Math.abs(after - before) < 0.001, `pile unchanged (${before} -> ${after})`);
});

test('shake-off setting off disables shedding', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer, { ...SNOW_SETTINGS, shakeoff: false });
    for (let i = 0; i < 300; i++)
        controller.tick(250);
    const before = renderer.profiles.get('win1').totalSnow();
    controller.applyWindowMotion('win1', { vx: 1500, vy: 0, speed: 2000 });
    controller.tick(33);
    const after = renderer.profiles.get('win1').totalSnow();
    ok(Math.abs(after - before) < 0.001, 'no shedding when shakeoff disabled');
});

test('tick exceptions are counted, not thrown', () => {
    const renderer = new NullRenderer();
    renderer.throwInDraw = true;
    const controller = makeController(renderer);
    for (let i = 0; i < 3; i++)
        controller.tick(33); // must not throw
    equal(controller.failed, true, 'controller self-disables after 3 failures');
    const beginCountAfterThree = renderer.beginCount;
    controller.tick(33);
    equal(renderer.beginCount, beginCountAfterThree, 'a failed controller no longer renders');
    ok(renderer.clearCount >= 1, 'renderer was cleared on self-disable');
});

test('paused monitor spawns nothing', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    controller.setPaused(0, true);
    for (let i = 0; i < 5; i++)
        controller.tick(100);
    equal(renderer.particleCount, 0, 'no particles on the paused monitor');
});

test('onSurfaceRemoved spawns free flakes and forgets the profile', () => {
    // Light intensity keeps the particle system below budget so the
    // flake count is observable (forced spawns would evict at budget).
    const renderer = new NullRenderer();
    const controller = makeController(renderer, { ...SNOW_SETTINGS, intensity: 'light' });
    for (let i = 0; i < 60; i++)
        controller.tick(250);
    ok(renderer.profiles.get('win1').totalSnow() > 0, 'pile exists before removal');
    const before = renderer.particleCount;
    controller.onSurfaceRemoved('win1');
    controller.tick(33); // refreshes the renderer's particle count
    ok(renderer.particleCount > before, `the pile became free flakes (${before} -> ${renderer.particleCount})`);
    ok(!renderer.profiles.has('win1'), 'profile entry is gone after removal');
});
