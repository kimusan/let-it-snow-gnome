import { test, equal, ok } from './harness.js';
import { WindModel } from '../src/weather/wind.js';

test('zero strength gives zero wind', () => {
    const wind = new WindModel({ strength: 0, directionMode: 'variable', gusts: true, seed: 1 });
    wind.update(1000);
    const v = wind.velocity;
    equal(v.vx, 0, 'vx is zero');
    equal(v.vy, 0, 'vy is zero');
});

test('fixed direction is constant', () => {
    const wind = new WindModel({ strength: 1, directionMode: 'fixed', directionDeg: 0, gusts: false, seed: 1 });
    wind.update(100);
    const v1 = wind.velocity;
    const mag1 = Math.hypot(v1.vx, v1.vy);
    ok(mag1 >= 295 && mag1 <= 300, `magnitude within [295, 300], got ${mag1}`);
    ok(v1.vx > 0 && Math.abs(v1.vy) < 1, 'points +x');
    wind.update(100);
    const v2 = wind.velocity;
    equal(v2.vx, v1.vx, 'vx unchanged after second update');
    equal(v2.vy, v1.vy, 'vy unchanged after second update');
});

test('variable mode drifts but stays bounded', () => {
    const wind = new WindModel({ strength: 1, directionMode: 'variable', gusts: true, seed: 42 });
    let changed = false;
    let firstAngle = null;
    for (let i = 0; i < 500; i++) {
        wind.update(100);
        const v = wind.velocity;
        const mag = Math.hypot(v.vx, v.vy);
        ok(mag <= 600, `magnitude ${mag} <= 600 at step ${i}`);
        const angle = (Math.atan2(v.vy, v.vx) * 180 / Math.PI + 360) % 360;
        if (firstAngle === null)
            firstAngle = angle;
        else if (Math.abs(angle - firstAngle) > 1)
            changed = true;
    }
    ok(changed, 'direction actually changed over the run');
});

test('same seed reproduces the same sequence', () => {
    const a = new WindModel({ strength: 0.5, directionMode: 'variable', gusts: true, seed: 7 });
    const b = new WindModel({ strength: 0.5, directionMode: 'variable', gusts: true, seed: 7 });
    for (let i = 0; i < 50; i++) {
        a.update(100);
        b.update(100);
        equal(a.velocity.vx, b.velocity.vx, `vx identical at step ${i}`);
        equal(a.velocity.vy, b.velocity.vy, `vy identical at step ${i}`);
    }
});

test('gusts off caps at base speed', () => {
    const wind = new WindModel({ strength: 1, directionMode: 'variable', gusts: false, seed: 3 });
    for (let i = 0; i < 200; i++) {
        wind.update(100);
        const mag = Math.hypot(wind.velocity.vx, wind.velocity.vy);
        ok(mag <= 300, `magnitude ${mag} <= 300 at step ${i}`);
    }
});
