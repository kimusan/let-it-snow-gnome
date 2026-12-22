import { test, equal, ok } from './harness.js';
import { DepthProfile } from '../src/weather/accumulation.js';

test('addSnow raises the column', () => {
    const p = new DepthProfile({ width: 120, resolution: 6 });
    p.addSnow(50, 4);
    equal(p.heightAt(50), 4, 'column at x=50 holds the snow');
});

test('snow slumps toward lower neighbors', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, edgeLimit: 40, slopeThreshold: 1.0 });
    p.addSnow(30, 20);
    const before = p.totalSnow();
    equal(before, 20, 'total before slump');
    const events = p.step(1000, 0);
    const afterA = p.heightAt(30);
    const afterB = p.heightAt(36);
    ok(afterA < 20, `tall column slumped down, got ${afterA}`);
    ok(afterB > 0, `neighbor gained snow, got ${afterB}`);
    ok(Math.abs(p.totalSnow() - 20) < 0.001, 'slumping preserves total mass');
    equal(events.length, 0, 'no fall-off from a small pile');
});

test('edge overflow falls off', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, edgeLimit: 40, slopeThreshold: 1.0 });
    p.addSnow(0, 60);
    const events = p.step(1000, 0);
    const edgeEvents = events.filter(e => e.type === 'fall-off' && e.x < 6);
    ok(edgeEvents.length > 0, 'a fall-off event was emitted at the left edge');
    ok(edgeEvents[0].amount > 0, 'event carries the shed amount');
    ok(p.heightAt(0) < 60, 'edge column shrank');
});

test('fall-off snow ignores the wind', () => {
    // Live-round finding: shed snow streamed sideways in lines
    // with any wind. Sliding snow leaves the pile with a small
    // tumble impulse only - the fall itself is wind-free.
    const p = new DepthProfile({ width: 120, resolution: 6, edgeLimit: 40, slopeThreshold: 1.0 });
    p.addSnow(0, 60);
    const events = p.step(1000, 500);
    const e = events.filter(ev => ev.type === 'fall-off')[0];
    ok(e, 'fall-off emitted despite wind');
    ok(Math.abs(e.vx) <= 30, `no wind in the tumble impulse, got ${e.vx}`);
});

test('detach removes proportional snow', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, edgeLimit: 1000, slopeThreshold: 10.0 });
    p.addSnow(30, 30);
    p.addSnow(60, 30);
    equal(p.totalSnow(), 60, 'total before detach');
    const flakes = p.detach(0.5, 100, -50);
    ok(flakes.length > 0, 'flakes were produced');
    const sum = flakes.reduce((acc, f) => acc + f.amount, 0);
    ok(Math.abs(sum - 30) < 1, `flakes carry about half the snow, got ${sum}`);
    ok(Math.abs(p.totalSnow() - 30) < 1, `profile keeps about half, got ${p.totalSnow()}`);
    for (const f of flakes) {
        ok(Math.abs(f.vx - 100) <= 60, `flake vx near window vx, got ${f.vx}`);
        equal(typeof f.x, 'number', 'flake has x');
        equal(typeof f.y, 'number', 'flake has y');
    }
});

test('detach clamps impulse', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, edgeLimit: 1000, slopeThreshold: 10.0 });
    p.addSnow(30, 30);
    p.addSnow(60, 30);
    p.addSnow(90, 30);
    const flakes = p.detach(1, 1e9, -1e9);
    ok(flakes.length > 0, 'flakes were produced');
    for (const f of flakes) {
        ok(Math.abs(f.vx) <= 1500, `flake vx clamped, got ${f.vx}`);
        ok(Math.abs(f.vy) <= 1500, `flake vy clamped, got ${f.vy}`);
    }
    equal(p.totalSnow(), 0, 'detach of 1 empties the profile');
});

test('resize preserves mass at the far edge', () => {
    // Regression: mass in the last column's bucket, scaled beyond the
    // new last column, used to leak away instead of clamping.
    const p = new DepthProfile({ width: 500, resolution: 6, edgeLimit: 1000, slopeThreshold: 10 });
    p.addSnow(500, 30); // clamps into the last column
    p.resizeTo(1000);
    ok(Math.abs(p.totalSnow() - 30) < 0.001,
        `far-edge mass preserved, got ${p.totalSnow()}`);
    p.addSnow(1000, 10);
    p.resizeTo(250); // shrink: right-edge mass clamps into the new end
    ok(Math.abs(p.totalSnow() - 40) < 0.001,
        `far-edge mass preserved when shrinking, got ${p.totalSnow()}`);
});

test('plowCovered pushes covered snow to the nearest exposed column', () => {
    const p = new DepthProfile({ width: 600, resolution: 6, edgeLimit: 1000, slopeThreshold: 10 });
    p.addSnow(300, 10);
    p.addSnow(100, 10);
    p.addWater(300, 3);
    const before = p.totalSnow();
    p.plowCovered([[250, 350]]);
    equal(p.totalSnow(), before, 'mass preserved on the profile');
    equal(p.heightAt(300), 0, 'covered column emptied');
    equal(p.waterHeightAt(300), 0, 'water wiped');
    equal(p.heightAt(100), 10, 'distant snow untouched');
    ok(p.heightAt(244) > 0, 'bank formed just outside the covered range');
});

test('plowCovered drops mass when the whole edge is covered', () => {
    const p = new DepthProfile({ width: 120, resolution: 6, edgeLimit: 1000, slopeThreshold: 10 });
    p.addSnow(60, 20);
    p.plowCovered([[0, 120]]);
    equal(p.totalSnow(), 0, 'nowhere exposed: mass vanishes');
});

test('plowCovered settles between adjacent covered segments without ping-pong', () => {
    const p = new DepthProfile({ width: 300, resolution: 6, edgeLimit: 1000, slopeThreshold: 10 });
    p.addSnow(130, 10); // inside the left covered segment, near the gap
    p.plowCovered([[0, 140], [160, 300]]);
    equal(p.totalSnow(), 10, 'mass preserved');
    equal(p.heightAt(130), 0, 'covered column emptied');
    ok(p.heightAt(144) > 0, 'snow moved into the exposed gap');
    // Idempotence: re-plowing the same segments must not bounce the
    // bank back into a covered zone.
    p.plowCovered([[0, 140], [160, 300]]);
    equal(p.totalSnow(), 10, 'mass still preserved on second pass');
    equal(p.heightAt(144), 10, 'bank stayed in the gap');
});

test('resize preserves mass and resamples columns', () => {
    const p = new DepthProfile({ width: 600, resolution: 6, edgeLimit: 1000, slopeThreshold: 10 });
    p.addSnow(100, 20);
    p.addSnow(500, 20);
    equal(p.totalSnow(), 40, 'mass before resize');
    p.resizeTo(1200);
    equal(p.width, 1200, 'width updated');
    ok(Math.abs(p.totalSnow() - 40) < 0.001, `mass preserved after resize, got ${p.totalSnow()}`);
    // Scaled positions: snow at 100/600 maps to 200/1200.
    ok(p.heightAt(200) > 0, 'snow resampled to scaled position');
    ok(p.heightAt(100) < p.heightAt(200), 'old position holds less than scaled position');
});

test('resize down clamps into range', () => {
    const p = new DepthProfile({ width: 1200, resolution: 6, edgeLimit: 1000, slopeThreshold: 10 });
    p.addSnow(1190, 30); // near the right edge: scaled mass must clamp inside
    p.resizeTo(300);
    ok(Math.abs(p.totalSnow() - 30) < 0.001, `mass preserved when shrinking, got ${p.totalSnow()}`);
    ok(p.heightAt(299) > 0, 'snow clamped into the smaller profile');
});

test('shedWater removes a fraction and conserves mass', () => {
    const p = new DepthProfile({ width: 120, resolution: 6 });
    p.addWater(30, 3);
    p.addWater(90, 2);
    let before = 0;
    for (let i = 0; i < p.columnCount; i++)
        before += p.waterHeightAt(p.columnX(i));
    ok(before > 0, 'water exists before shedding');
    const drops = p.shedWater(0.5);
    let after = 0;
    for (let i = 0; i < p.columnCount; i++)
        after += p.waterHeightAt(p.columnX(i));
    const shed = drops.reduce((sum, d) => sum + d.amount, 0);
    ok(after < before, `water shrank (${before} -> ${after})`);
    ok(Math.abs(before - after - shed) < 1e-9,
        `mass conserved: before=${before} after=${after} shed=${shed}`);
    equal(p.shedWater(0).length, 0, 'zero fraction sheds nothing');
});

test('shedWater on a dry profile returns nothing', () => {
    const p = new DepthProfile({ width: 120, resolution: 6 });
    equal(p.shedWater(1).length, 0, 'no water, no drops');
});

test('dig removes requested mass proportionally and conserves it', () => {
    const p = new DepthProfile({ width: 120, resolution: 6 });
    p.addSnow(30, 10);
    p.addSnow(36, 10);   // same column as 30 at res 6
    p.addSnow(60, 20);
    const before = p.totalSnow();
    const moved = p.dig(24, 66, 12);
    equal(moved, 12);
    equal(p.totalSnow(), before - 12);
});

test('dig clamps to available mass and reports honestly', () => {
    const p = new DepthProfile({ width: 60, resolution: 6 });
    p.addSnow(30, 5);
    const moved = p.dig(0, 60, 100);
    equal(moved, 5);
    equal(p.totalSnow(), 0);
    equal(p.dig(0, 60, 10), 0); // bare profile: nothing to move
});

test('dig sets isDirty only when mass moved', () => {
    const p = new DepthProfile({ width: 60, resolution: 6 });
    p.clearDirty();
    p.dig(0, 60, 10);
    ok(!p.isDirty);
    p.addSnow(30, 5);
    p.clearDirty();
    p.dig(0, 60, 1);
    ok(p.isDirty);
});

test('interior depth is capped and the excess spreads', () => {
    // Live-round finding: the pile canvas draws at most 63px, so
    // columns beyond that were invisible snow gnomes stood on.
    // The simulation caps at the same height; a heavy deposit
    // spreads its excess to the nearest columns with room
    // (mass-conserving) instead of piling past the drawn top.
    const p = new DepthProfile({ width: 120, resolution: 6,
        edgeLimit: 1000, slopeThreshold: 10.0 });
    p.addSnow(60, 200);
    ok(p.heightAt(60) <= 63.001,
        `deposit column capped (got ${p.heightAt(60)})`);
    ok(p.heightAt(54) <= 63.001,
        `spread neighbor capped too (got ${p.heightAt(54)})`);
    ok(Math.abs(p.totalSnow() - 200) < 0.001,
        `mass conserved (got ${p.totalSnow()})`);
    ok(p.heightAt(54) > 0, 'the excess spread to neighbors');
});

test('a completely full profile sheds its excess off the edges', () => {
    // Nothing can hold more snow: the excess slides off both
    // edges as real, mass-carrying fall-off flakes - the same
    // event the edge limit already emits.
    const p = new DepthProfile({ width: 120, resolution: 6,
        edgeLimit: 1000, slopeThreshold: 10.0 });
    for (let x = 0; x <= 120; x += 6)
        p.addSnow(x, 63);
    p.addSnow(60, 30); // nowhere to go
    const events = p.step(1000, 0);
    const falls = events.filter(e => e.type === 'fall-off');
    equal(falls.length, 2, 'one event per edge');
    const shed = falls.reduce((sum, e) => sum + e.amount, 0);
    ok(Math.abs(shed - 30) < 0.001, `the excess left the pile (${shed})`);
    ok(falls[0].vx === -30 && falls[1].vx === 30, 'tumble away from the edges');
    ok(Math.abs(p.totalSnow() - 21 * 63) < 0.001,
        `the pile itself kept its cap-full (${p.totalSnow()})`);
});
