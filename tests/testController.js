import { test, equal, ok } from './harness.js';
import { WeatherController } from '../src/weather/controller.js';
import { NullRenderer } from '../src/render/renderer.js';
import { Random } from '../src/weather/particles.js';

// The controller tests assert on pile totals over long runs; make the
// particle randomness deterministic so a failure is reproducible.
Random.next = (() => {
    let h = 1779033703;
    return () => {
        h = Math.imul(h ^ (h >>> 16), 2246822507);
        h = Math.imul(h ^ (h >>> 13), 3266489909);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    };
})();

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

test('fall-off snow leaves the pile bottom and keeps its mass', () => {
    // Live-round finding: shedding was invisible - one wind-blown
    // flake from the pile TOP while the mass silently vanished.
    // The slab must visibly fall from the edge line (the pile's
    // bottom, like water drips) and land as real snow.
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    const entry = controller._profiles.get('win1');
    controller.onFreeEvent({ type: 'fall-off', x: 10, amount: 25,
        vx: -30, vy: 100 }, entry);
    const active = controller._particles._pool.filter(p => p.active);
    equal(active.length, 1, 'one flake carries the slab');
    equal(active[0].mass, 25, 'the shed amount rides the flake');
    ok(active[0].noWind, 'the flake ignores wind');
    equal(active[0].y, WIN.y - 2, 'spawned at the edge line, not the pile top');
});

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
    ok(after >= before, `pile did not shrink from slow motion (${before} -> ${after})`);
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
    ok(after >= before, `pile did not shrink with shakeoff disabled (${before} -> ${after})`);
});

test('rain mode fills the water layer and drips', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer, {
        ...SNOW_SETTINGS,
        type: 'rain',
        intensity: 'heavy',
    });
    for (let i = 0; i < 120; i++)
        controller.tick(250);
    const profile = renderer.profiles.get('win1');
    ok(profile, 'profile exists in rain mode');
    ok(profile.waterHeightAt(300) > 0 || profile.leftFlow > 0 || profile.rightFlow > 0,
        `water collected on the window edge, water=${profile.waterHeightAt(300)} flows=${profile.leftFlow}/${profile.rightFlow}`);
    // Drip emission itself is unit-tested in testWater.js; here we only
    // prove rain deposits water into the profile wired by the controller.
});

test('weather type switch clears leftovers', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 300; i++)
        controller.tick(250);
    ok(renderer.profiles.get('win1').totalSnow() > 0, 'snow pile exists');
    controller.applySettings({ ...SNOW_SETTINGS, type: 'rain' });
    const profile = renderer.profiles.get('win1');
    ok(profile, 'profile persists across the type switch (surface still there)');
    equal(profile.totalSnow(), 0, 'snow was cleared on the switch');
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

test('occluded pile segments are plowed into a bank', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 120; i++)
        controller.tick(250);
    const profile = renderer.profiles.get('win1');
    const before = profile.totalSnow();
    ok(before > 0, 'pile exists before occlusion');
    // Another window slides over the left half of win1: the covered
    // snow is plowed into a bank, not shed as flakes.
    controller.onSurfacesChanged([{ ...WIN, covered: [[0, 250]] }]);
    controller.tick(33);
    equal(profile.heightAt(10), 0, 'covered column empty at draw time');
    const after = profile.totalSnow();
    ok(after >= before, `mass preserved (plow, no flake line), ${before} -> ${after}`);
    ok(after > 0, 'snow survives outside the covered range');
});

test('covered segments stay empty at draw time despite slumping', () => {
    // Slumping refills a scraped gap from taller neighbors every
    // step; scraping must therefore run AFTER the slump, right before
    // the draw, or a thin wedge of snow shows in front of the
    // occluding window.
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 300; i++)
        controller.tick(250);
    const profile = renderer.profiles.get('win1');
    ok(profile.totalSnow() > 5, 'tall pile exists');
    controller.onSurfacesChanged([{ ...WIN, covered: [[0, 250]] }]);
    controller.tick(100);
    controller.tick(100);
    equal(profile.heightAt(10), 0, 'covered column empty at draw time');
    equal(profile.heightAt(200), 0, 'covered column empty at draw time (2)');
});

test('overview freezes occlusion scraping', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 120; i++)
        controller.tick(250);
    const before = renderer.profiles.get('win1').totalSnow();
    ok(before > 5, 'pile exists');
    // Cover the whole width: if scraping ran, the pile would be gone.
    controller.setOverviewVisible(true);
    controller.onSurfacesChanged([{ ...WIN, covered: [[0, 500]] }]);
    controller.tick(33);
    const during = renderer.profiles.get('win1').totalSnow();
    ok(during >= before, `no scraping while the overview is visible (${before} -> ${during})`);
    controller.setOverviewVisible(false);
    controller.onSurfacesChanged([{ ...WIN, covered: [[0, 500]] }]);
    controller.tick(33);
    ok(renderer.profiles.get('win1').totalSnow() < during,
        'scraping resumes once the overview closes');
});

test('pile repaints are throttled while snow lands every tick', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    // Build a pile first (slow ticks, long fall distance).
    for (let i = 0; i < 60; i++)
        controller.tick(250);
    ok(renderer.profiles.get('win1').totalSnow() > 0, 'pile exists');
    // 3 more seconds at 30fps: snow keeps landing, the pile is dirty
    // every tick. A naive renderer repaints ~90 times; the 100ms
    // throttle caps the draws near 30.
    const before = renderer.drawProfileCount;
    for (let i = 0; i < 90; i++)
        controller.tick(33);
    const draws = renderer.drawProfileCount - before;
    ok(draws > 0, 'pile was drawn at least once');
    ok(draws <= 40, `pile repaints throttled to ~10Hz, got ${draws}`);
});

test('applySettings preserves the wind model when wind fields are unchanged', () => {
    // The watchdog calls applySettings on every budget change; an
    // unconditional wind rebuild snapped the drift angle and gust
    // envelope each time, visibly jerking the snow under load.
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    const windBefore = controller._wind;
    controller.applySettings({ ...SNOW_SETTINGS, budget: 100 });
    equal(controller._wind, windBefore, 'wind instance preserved');
    controller.applySettings({ ...SNOW_SETTINGS, windStrength: 0.9 });
    ok(controller._wind !== windBefore, 'wind rebuilt when strength changes');
});

test('weather-enabled false clears and freezes the weather', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 20; i++)
        controller.tick(250);
    ok(renderer.particleCount > 0, 'snow is running');
    const frames = renderer.beginCount;
    controller.applySettings({ ...SNOW_SETTINGS, enabled: false });
    controller.tick(250);
    controller.tick(250);
    ok(renderer.clearCount >= 1, 'renderer cleared when disabled');
    equal(renderer.beginCount, frames, 'no frames rendered while disabled');
    controller.applySettings(SNOW_SETTINGS);
    controller.tick(250);
    equal(renderer.beginCount, frames + 1, 'frames resume when re-enabled');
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

test('window resize resamples the pile profile', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 120; i++)
        controller.tick(250);
    const before = renderer.profiles.get('win1').totalSnow();
    ok(before > 0, `pile exists before resize, got ${before}`);
    controller.onSurfacesChanged([{ ...WIN, w: 1000 }]);
    const profile = renderer.profiles.get('win1');
    equal(profile.width, 1000, 'profile width follows the window');
    ok(Math.abs(profile.totalSnow() - before) < 0.001,
        `mass preserved across resize, got ${profile.totalSnow()} vs ${before}`);
});

test('overview freezes profile widths', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    for (let i = 0; i < 120; i++)
        controller.tick(250);
    // In the overview windows shrink to thumbnails; the piles must keep
    // their geometry so they survive the round-trip unscaled.
    controller.setOverviewVisible(true);
    controller.onSurfacesChanged([{ ...WIN, w: 250 }]);
    const profile = renderer.profiles.get('win1');
    equal(profile.width, WIN.w, 'profile width frozen while overview is visible');
    controller.setOverviewVisible(false);
    controller.onSurfacesChanged([WIN]);
    equal(profile.width, WIN.w, 'width unchanged after overview exit');
});

test('sustained updraft does not wedge the particle pool', () => {
    // Controller-level regression for the immortal-flake bug: with a
    // strong fixed upward wind the pool must keep draining, not fill
    // up until every spawn fails.
    const renderer = new NullRenderer();
    const controller = makeController(renderer, {
        ...SNOW_SETTINGS,
        windStrength: 1,
        windDirectionMode: 'fixed',
        windDirection: 270,
        gusts: false,
    });
    for (let i = 0; i < 300; i++)
        controller.tick(100);
    ok(renderer.particleCount < 100,
        `pool drained under updraft, got ${renderer.particleCount}`);
});

test('rain impact spawns splash crowns', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer, {
        ...SNOW_SETTINGS,
        type: 'rain',
        intensity: 'heavy',
    });
    for (let i = 0; i < 40; i++)
        controller.tick(250);
    const crowns = controller._particles.particles
        .filter(p => p.active && p.type === 'splash');
    ok(crowns.length > 0, `crown droplets alive while rain lands, got ${crowns.length}`);
});

test('fast window motion sheds the water sheen', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer, {
        ...SNOW_SETTINGS,
        type: 'rain',
        intensity: 'heavy',
    });
    for (let i = 0; i < 120; i++)
        controller.tick(250);
    const profile = renderer.profiles.get('win1');
    const totalWater = () => {
        let sum = 0;
        for (let i = 0; i < profile.columnCount; i++)
            sum += profile.waterHeightAt(profile.columnX(i));
        return sum;
    };
    const before = totalWater();
    ok(before > 0, `water sheen exists before motion, got ${before}`);
    const particlesBefore = renderer.particleCount;
    controller.applyWindowMotion('win1', { vx: 1500, vy: 0, speed: 2000 });
    controller.tick(33);
    const after = totalWater();
    ok(after < before, `water shed by fast motion (${before} -> ${after})`);
    ok(renderer.particleCount > particlesBefore, 'shed water became loose droplets');
});

test('setSpawnRects swaps the spawn geometry mid-run', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    // Phase A: the original rect (monitor 0) feeds the window.
    for (let i = 0; i < 40; i++)
        controller.tick(250);
    const pileA = renderer.profiles.get('win1').totalSnow();
    ok(pileA > 0, `snow fell from the original rect, got ${pileA}`);
    // Phase B: hotplug - the rect list now lives on monitor 1, and
    // that monitor is paused. Nothing may spawn anymore: the old
    // monitor-0 rect must be gone, not merely supplemented. Flakes
    // already in flight when the hotplug hits still land (their snow
    // is real), so drain that backlog first, then require a freeze.
    controller.setSpawnRects([{ x: 0, y: 0, w: 700, h: 1080, monitor: 1 }]);
    controller.setPaused(1, true);
    for (let i = 0; i < 80; i++)
        controller.tick(250);
    equal(renderer.particleCount, 0, 'no particles left: nothing spawned from the stale rect');
    const pileB = renderer.profiles.get('win1').totalSnow();
    for (let i = 0; i < 20; i++)
        controller.tick(250);
    ok(Math.abs(renderer.profiles.get('win1').totalSnow() - pileB) < 1e-6,
        `pile frozen with the new monitor paused (${pileB} -> ${renderer.profiles.get('win1').totalSnow()})`);
});

test('an event flake deposits exactly its mass (gnome toss ledger)', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    // No natural snowfall interference: keep weather off and drop a
    // single event flake above the window with a fractional mass.
    controller.spawnEventFlake(150, 100, 0, 10, 0.4);
    let landed = false;
    for (let i = 0; i < 600 && !landed; i++) {
        controller.tick(16);
        landed = renderer.profiles.get('win1').totalSnow() > 0;
    }
    ok(landed, 'the event flake landed');
    equal(renderer.profiles.get('win1').totalSnow(), 0.4,
        'the window pile gained exactly the tossed mass');
});

test('an event flake without mass deposits the default per-flake amount', () => {
    const renderer = new NullRenderer();
    const controller = makeController(renderer);
    controller.spawnEventFlake(150, 100, 0, 10);
    let landed = false;
    for (let i = 0; i < 600 && !landed; i++) {
        controller.tick(16);
        landed = renderer.profiles.get('win1').totalSnow() > 0;
    }
    ok(landed, 'the event flake landed');
    equal(renderer.profiles.get('win1').totalSnow(), 1.0,
        'default flakes deposit SNOW_PER_FLAKE');
});
