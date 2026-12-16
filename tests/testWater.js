import { test, equal, ok } from './harness.js';
import { DepthProfile } from '../src/weather/accumulation.js';

test('water accumulates up to a limit', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, waterLimit: 6 });
    p.addWater(60, 20);
    equal(p.waterHeightAt(60), 6, 'water column capped at the limit');
    ok(Math.abs((p.leftFlow + p.rightFlow) - 14) < 0.001, `overflow went to side flow, got ${p.leftFlow + p.rightFlow}`);
    ok(p.leftFlow > 0 && p.rightFlow > 0, 'mid-surface overflow splits to both sides');
});

test('overflow routes toward the nearer side', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, waterLimit: 6 });
    p.addWater(30, 20);
    ok(p.leftFlow > p.rightFlow, `left-heavy split at x=30, got L=${p.leftFlow} R=${p.rightFlow}`);
});

test('side flow decays and drips', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, waterLimit: 6 });
    p.addWater(30, 40);
    const initialLeft = p.leftFlow;
    ok(initialLeft > 0, 'flow built up');
    let drips = 0;
    for (let i = 0; i < 100; i++) {
        const events = p.step(100, 0);
        drips += events.filter(e => e.type === 'drip').length;
    }
    ok(drips > 0, `drip events were emitted, got ${drips}`);
    ok(p.leftFlow < initialLeft, `left flow decayed from ${initialLeft} to ${p.leftFlow}`);
    ok(p.leftFlow >= 0, 'flow never negative');
});

test('water and snow are independent fields', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, waterLimit: 6, edgeLimit: 1000, slopeThreshold: 10 });
    p.addSnow(60, 10);
    p.addWater(60, 3);
    equal(p.totalSnow(), 10, 'snow total unaffected by water');
    equal(p.waterHeightAt(60), 3, 'water height unaffected by snow');
    p.detach(1, 0, 0);
    equal(p.totalSnow(), 0, 'detach empties snow only');
    equal(p.waterHeightAt(60), 3, 'water survives snow detach');
});
