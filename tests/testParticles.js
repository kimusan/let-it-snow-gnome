import { test, equal, ok } from './harness.js';
import { ParticleSystem, ParticleType, Random } from '../src/weather/particles.js';

const GROUND = { id: 'ground', kind: 'ground', x: -100000, y: 1080, w: 200000, h: 0, exposed: true, monitor: 0 };
const CALM = { vx: 0, vy: 0 };

test('spawn respects budget', () => {
    const system = new ParticleSystem({ budget: 3 });
    equal(system.spawn(ParticleType.SNOW, 10, 10, 0, 0), true, 'spawn 1');
    equal(system.spawn(ParticleType.SNOW, 20, 10, 0, 0), true, 'spawn 2');
    equal(system.spawn(ParticleType.SNOW, 30, 10, 0, 0), true, 'spawn 3');
    equal(system.spawn(ParticleType.SNOW, 40, 10, 0, 0), false, 'spawn 4 refused');
    equal(system.spawn(ParticleType.SNOW, 50, 10, 0, 0), false, 'spawn 5 refused');
    equal(system.size(), 3, 'three active particles');
});

test('noWind flakes fall straight through a blow', () => {
    // Sliding-off snow must not be altered by the wind (live-round
    // finding: lines of shed flakes streaming sideways). A noWind
    // spawn keeps its tumble impulse and falls at its own rate.
    const system = new ParticleSystem({ budget: 10 });
    system.spawn(ParticleType.SNOW, 500, 100, 0, 0,
        { force: true, noWind: true });
    for (let i = 0; i < 10; i++)
        system.step(100, { vx: 400, vy: 0 }, [], { x: 0, y: 0, w: 1920, h: 1080 });
    const flake = system._pool.filter(p => p.active)[0];
    ok(flake, 'flake still alive');
    ok(Math.abs(flake.x - 500) < 1, `x unmoved by the blow, got ${flake.x}`);
});

test('particles die at the ground surface', () => {
    const system = new ParticleSystem({ budget: 10 });
    system.spawn(ParticleType.SNOW, 500, 1000, 0, 0);
    for (let i = 0; i < 20; i++)
        system.step(100, CALM, [GROUND]);
    equal(system.size(), 0, 'snow reached ground and died');
});

test('wind accelerates particles horizontally', () => {
    const system = new ParticleSystem({ budget: 10 });
    system.spawn(ParticleType.SNOW, 500, 10, 0, 0);
    const wind = { vx: 200, vy: 0 };
    system.step(500, wind, [GROUND]);
    const p = system.particles.find(p => p.active);
    ok(p, 'particle still alive');
    ok(p.vx > 0, `vx drifted toward wind, got ${p.vx}`);
});

test('huge dt stays finite and substepped', () => {
    const system = new ParticleSystem({ budget: 10 });
    const surface = { id: 'win1', kind: 'window', x: 0, y: 500, w: 1000, h: 400, exposed: true, monitor: 0 };
    // Spawn with a deterministic terminal speed by seeding via spawn args:
    system.spawn(ParticleType.RAIN, 100, 0, 0, 0);
    system.step(10000, CALM, [surface, GROUND]);
    const p = system.particles.find(p => p.active);
    ok(!p, 'rain hit the 10px-tall surface instead of tunneling');
    ok(system.landings.length + system.splashes.length > 0, 'a landing or splash was recorded');
    for (const q of system.particles) {
        ok(Number.isFinite(q.x) && Number.isFinite(q.y), 'no NaN positions');
    }
});

test('wind-blown flakes that leave the screen die', () => {
    const system = new ParticleSystem({ budget: 10 });
    const bounds = { minX: 0, maxX: 1920, maxY: 1080 };
    // Spawn near the left edge with a strong leftward wind.
    system.spawn(ParticleType.SNOW, 5, 10, 0, 0);
    const gale = { vx: -600, vy: 0 };
    for (let i = 0; i < 60; i++)
        system.step(100, gale, [GROUND], bounds);
    equal(system.size(), 0, 'flakes blown past the screen edge are culled');
});

test('flakes within bounds survive', () => {
    const system = new ParticleSystem({ budget: 10 });
    const bounds = { minX: 0, maxX: 1920, maxY: 1080 };
    system.spawn(ParticleType.SNOW, 500, 10, 0, 0);
    const calm = { vx: 0, vy: 0 };
    for (let i = 0; i < 5; i++)
        system.step(100, calm, [GROUND], bounds);
    equal(system.size(), 1, 'in-bounds flake still alive');
});

test('window sides block wind-blown flakes', () => {
    const system = new ParticleSystem({ budget: 10 });
    const bounds = { minX: 0, maxX: 1920, maxY: 1080 };
    const win = { id: 'w', kind: 'window', x: 500, y: 300, w: 400, h: 300, exposed: true };
    const ground = { id: 'ground', x: -100000, y: 1080, w: 200000, exposed: true };
    // Flake drifting right, on a collision course with the window's left side.
    system.spawn(ParticleType.SNOW, 480, 400, 200, 0);
    system.step(1000, { vx: 200, vy: 0 }, [win, ground], bounds);
    equal(system.size(), 1, 'flake survived, pinned at the wall');
    const p = system.particles.find(q => q.active);
    ok(p.x <= win.x, `flake stopped at the wall instead of crossing, got ${p.x}`);
    equal(p.vx, 0, 'horizontal velocity zeroed at the wall');
});

test('flakes above the window edge pass over sides freely', () => {
    const system = new ParticleSystem({ budget: 10 });
    const bounds = { minX: 0, maxX: 1920, maxY: 1080 };
    const win = { id: 'w', kind: 'window', x: 500, y: 600, w: 400, h: 300, exposed: true };
    const ground = { id: 'ground', x: -100000, y: 1080, w: 200000, exposed: true };
    // Flake drifting right well above the window: must not be pinned.
    system.spawn(ParticleType.SNOW, 480, 100, 200, 0);
    system.step(1500, { vx: 400, vy: 0 }, [win, ground], bounds);
    equal(system.size(), 1, 'flake passed over the window untouched');
    const p = system.particles.find(q => q.active);
    ok(p.x > win.x + win.w, `flake crossed the window's x-range above it, got ${p.x}`);
});

test('forced spawn evicts the oldest particle when full', () => {
    const system = new ParticleSystem({ budget: 3 });
    system.spawn(ParticleType.SNOW, 10, 10, 0, 0);
    system.step(2000, CALM, [GROUND]); // ages the first particle via life
    system.spawn(ParticleType.SNOW, 20, 10, 0, 0);
    system.spawn(ParticleType.SNOW, 30, 10, 0, 0);
    equal(system.size(), 3, 'budget full');
    equal(system.spawn(ParticleType.SNOW, 40, 10, 0, 0), false, 'normal spawn refused');
    equal(system.spawn(ParticleType.SNOW, 99, 10, 0, 0, { force: true }), true, 'forced spawn succeeds');
    equal(system.size(), 3, 'still at budget');
    const newXs = system.particles.filter(p => p.active).map(p => p.x).sort((a, b) => a - b);
    equal(newXs.includes(99), true, 'the forced particle is alive');
    equal(newXs.includes(10), false, 'the oldest particle was evicted');
});

test('dead particles are recycled, not allocated', () => {
    const system = new ParticleSystem({ budget: 10 });
    let highWater = 0;
    for (let round = 0; round < 3; round++) {
        for (let i = 0; i < 5; i++)
            equal(system.spawn(ParticleType.SNOW, 100 + i, 1000, 0, 0), true, `round ${round} spawn ${i}`);
        equal(system.size(), 5, `round ${round}: five active`);
        for (let i = 0; i < 20; i++)
            system.step(100, CALM, [GROUND]);
        equal(system.size(), 0, `round ${round}: all dead`);
        if (round === 0)
            highWater = system.poolSize;
        else
            equal(system.poolSize, highWater, `round ${round}: pool stays at high-water mark`);
    }
    ok(highWater <= 10, 'pool never grew beyond budget');
});

// --- Wall-sticking behavior -------------------------------------------
// A flake pinned against a window side must slide straight down,
// ignoring wind until it leaves the window band.

const WALL_WIN = { id: 'w', kind: 'window', x: 500, y: 300, w: 400, h: 300, exposed: true, monitor: 0 };
const WALL_BOUNDS = { minX: 0, maxX: 1920, maxY: 1080 };

function pinnedFlake() {
    // Fixed fall speed (100 px/s) so band exits are exactly
    // predictable. Set here, not at module top level: other test
    // files reassign Random.next at import time and import order is
    // not guaranteed.
    Random.next = () => 0.5;
    const system = new ParticleSystem({ budget: 10 });
    system.spawn(ParticleType.SNOW, 480, 400, 200, 0);
    system.step(100, { vx: 200, vy: 0 }, [WALL_WIN, GROUND], WALL_BOUNDS);
    const p = system.particles.find(q => q.active);
    return { system, p };
}

test('pinned flakes stay on the wall through wind shifts', () => {
    const { system, p } = pinnedFlake();
    ok(p, 'flake alive after pinning');
    equal(p.x, 500, 'flake pinned at the left wall');
    // Strong wind now pushes it AWAY from the wall; it must not budge.
    for (let i = 0; i < 5; i++)
        system.step(50, { vx: -400, vy: 0 }, [WALL_WIN, GROUND], WALL_BOUNDS);
    equal(p.x, 500, 'flake still at the wall despite headwind');
    equal(p.vx, 0, 'flake has no horizontal velocity while pinned');
    ok(p.y > 400, `flake slid down the wall, got y=${p.y}`);
});

test('pinned flakes are released below the window band', () => {
    const { system, p } = pinnedFlake();
    // Fall speed is 100 px/s; 2600 ms slides it past the band bottom
    // (y=600) while staying above the ground.
    system.step(2600, { vx: 0, vy: 0 }, [WALL_WIN, GROUND], WALL_BOUNDS);
    ok(p.y >= 600, `flake left the band, got y=${p.y}`);
    system.step(100, { vx: -400, vy: 0 }, [WALL_WIN, GROUND], WALL_BOUNDS);
    ok(p.x < 500, `released flake is wind-blown again, got x=${p.x}`);
});

test('pinned flakes follow a slowly moving wall', () => {
    const { system, p } = pinnedFlake();
    const shifted = { ...WALL_WIN, x: 502 };
    system.step(33, { vx: 0, vy: 0 }, [shifted, GROUND], WALL_BOUNDS);
    equal(p.x, 502, 'flake rode the wall to its new position');
    const flung = { ...WALL_WIN, x: 580 };
    system.step(33, { vx: 0, vy: 0 }, [flung, GROUND], WALL_BOUNDS);
    equal(p.x, 502, 'a fast window move releases the flake instead of dragging it');
});

test('updraft-blown flakes die above the screen', () => {
    // Regression (whole-branch review): a fixed northward wind
    // (wy = -600 at strength 1) gives snow vy = fall - 300 < 0; with
    // no upper cull such flakes rose forever, filled the pool and
    // killed all weather until settings changed.
    const system = new ParticleSystem({ budget: 10 });
    const bounds = { minX: 0, maxX: 1920, minY: 0, maxY: 1080 };
    system.spawn(ParticleType.SNOW, 500, 100, 0, 0);
    for (let i = 0; i < 40; i++)
        system.step(100, { vx: 0, vy: -600 }, [GROUND], bounds);
    equal(system.size(), 0, 'rising flake culled above the bounds');
});

test('splash droplets expire by ttl', () => {
    const system = new ParticleSystem({ budget: 10 });
    system.spawn(ParticleType.SPLASH, 500, 600, 50, -150, { ttl: 300 });
    equal(system.size(), 1, 'droplet alive at spawn');
    for (let i = 0; i < 2; i++)
        system.step(100, CALM, [GROUND]);
    equal(system.size(), 1, 'droplet alive before ttl');
    system.step(100, CALM, [GROUND]);
    equal(system.size(), 0, 'droplet died at ttl');
});

test('splash droplets arc ballistically and never collide', () => {
    const surface = { id: 'win1', kind: 'window', x: 0, y: 500, w: 1000, h: 400, exposed: true, monitor: 0 };
    const system = new ParticleSystem({ budget: 10 });
    // Tossed upward from just above the surface: it must arc over
    // the edge without landing, splashing, or sticking to walls.
    system.spawn(ParticleType.SPLASH, 500, 490, 0, -100, { ttl: 1000 });
    for (let i = 0; i < 6; i++)
        system.step(100, CALM, [surface, GROUND]);
    const p = system.particles.find(q => q.active);
    ok(p, 'droplet alive through the arc');
    ok(p.vy > 0, `gravity pulled the droplet back down, got vy ${p.vy}`);
    equal(system.landings.length + system.splashes.length, 0,
        'cosmetic droplet produced no collision events');
});

test('a flake carries its mass to the landing event', () => {
    const system = new ParticleSystem({ budget: 10 });
    // A surface 50px below, spanning the flake's fall line.
    const surfaces = [{ id: 's1', kind: 'window', x: 0, y: 50, w: 100, h: 10,
        exposed: true }];
    system.spawn(ParticleType.SNOW, 50, 0, 0, 0, { mass: 0.4 });
    let landed = null;
    for (let i = 0; i < 100 && landed === null; i++) {
        system.step(16, 0, surfaces, { x: 0, y: 0, w: 100, h: 60 });
        if (system.landings.length > 0)
            landed = system.landings[0];
    }
    ok(landed !== null, 'the flake landed');
    equal(landed.mass, 0.4, 'landing carries the spawned mass');
    // Default flakes (no mass given) read as 0: the controller
    // applies its own default per-flake snow amount.
    system.spawn(ParticleType.SNOW, 50, 0, 0, 0);
    equal(system._pool[system._pool.length - 1].mass, 0, 'default mass 0');
});
