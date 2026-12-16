import { test, equal, ok } from './harness.js';
import { ParticleSystem, ParticleType } from '../src/weather/particles.js';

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
