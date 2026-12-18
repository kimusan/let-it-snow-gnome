import { test, equal, ok } from './harness.js';
import { Gnome, GnomeDirector, ACTIONS, makePeakTracker } from '../src/creatures/gnomeBrain.js';
import { DepthProfile } from '../src/weather/accumulation.js';

// Deterministic sequential random for tests.
function seqRandom(...values) {
    let i = 0;
    return { next: () => values[i++ % values.length] };
}

// Bare ground of a given width: no snow ever (v1.2 panel tests).
function bareGround(width) {
    return {
        kind: 'panel',
        width,
        heightAt: () => 0,
        dig: () => 0,
        addSnow: () => {},
        totalSnow: () => 0,
    };
}

// Scripted fake ground; heights is a value or a function of x.
function fakeGround(width, heights) {
    return {
        kind: 'panel',
        width,
        heightAt: x => typeof heights === 'function' ? heights(x) : heights,
        dig: (x0, x1, max) => Math.min(max, 100),
        addSnow: () => {},
        totalSnow: () => 100,
    };
}

test('gnome walks in from the left edge to a spot, then acts', () => {
    const g = new Gnome({ personality: 1, random: seqRandom(100),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    // Far from the spot: walking, facing right, x advances with dt.
    let s = g.step(500, { active: false, snowing: true,
        masterEnabled: true, creaturesEnabled: true });
    equal(s.action, ACTIONS.indexOf('walk'));
    equal(s.facing, 1);
    equal(s.x, -30); // -60 + 60px/s * 0.5s
    ok(s.visible);
});

test('shovelling requires snow in the sky and on the ground', () => {
    // First random 0.5 puts the spot at startX, so it arrives at
    // once and starts acting.
    const ground = new DepthProfile({ width: 1000, resolution: 6 });
    ground.addSnow(500, 20);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0, 0),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100; i++)
        g.step(16, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
    ok(g._action === ACTIONS.indexOf('shovel'));
    const g2 = new Gnome({ personality: 0, random: seqRandom(0.5, 0, 0),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100; i++)
        g2.step(16, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
    ok(g2._action === ACTIONS.indexOf('umbrella') ||
        g2._action === ACTIONS.indexOf('sleep'));
    ok(g2._action !== ACTIONS.indexOf('shovel'));
});

test('interrupted walk-in finishes with a valid action throughout', () => {
    // Review C1: a gnome turned around during entering reaches
    // gone with _action still null; every step output must still
    // carry a valid action index for the glue's texture lookup.
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    let badAction = false;
    let done = false;
    // Exit walk: ~580px at 2x60px/s = ~4.8s; 500 x 16ms covers it.
    for (let i = 0; i < 500 && !done; i++) {
        const s = g.step(16, { active: true, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
        if (typeof s.action !== 'number' || s.action < 0 ||
            s.action >= ACTIONS.length)
            badAction = true;
        done = s.done;
    }
    ok(done, `visit never ended (state=${g._state})`);
    ok(!badAction);
});

test('active user ends the visit within one loop boundary', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0, 0),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    for (let i = 0; i < 100; i++)
        g.step(16, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
    const wasActing = g._action !== null;
    // Activity arrives: current loop finishes, then leaving.
    for (let i = 0; i < 60; i++)
        g.step(16, { active: true, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
    ok(g._state === 'leaving' || g._state === 'gone');
    ok(wasActing); // sanity: it really was mid-visit
});

test('master switch or creatures disabled hides immediately', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0, 0),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    ok(!g.step(16, { active: false, snowing: true,
        masterEnabled: false, creaturesEnabled: true }).visible);
    const g2 = new Gnome({ personality: 0, random: seqRandom(0, 0),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    ok(!g2.step(16, { active: false, snowing: true,
        masterEnabled: true, creaturesEnabled: false }).visible);
});

test('gnome walks off the far side and reports done', () => {
    const g = new Gnome({ personality: 2, random: seqRandom(0),
        startX: 950, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    // Active from the first step: the entering gnome turns around
    // immediately... but it entered facing right, so it exits via
    // the far side: 950 -> 1080 px at 60 px/s ~= 2.2 s.
    for (let i = 0; i < 200 && !g.step(16, { active: true,
        snowing: false, masterEnabled: true, creaturesEnabled: true }).done; i++);
    ok(g._state === 'gone');
});

test('shovelling runs for more loops than the other actions', () => {
    // First random 0.5 puts the spot at startX: immediate arrival.
    // Next random 0 pins the loop count at its minimum.
    const ground = new DepthProfile({ width: 1000, resolution: 6 });
    ground.addSnow(500, 50);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    g.step(16, { active: false, snowing: true,
        masterEnabled: true, creaturesEnabled: true });
    ok(g._action === ACTIONS.indexOf('shovel'));
    ok(g._loopsLeft >= 4); // 4-7 half-second loops, not the 1-3 of the rest
});

test('leaving gnomes scurry: twice the stroll speed', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    g.step(16, { active: true, snowing: false,
        masterEnabled: true, creaturesEnabled: true }); // entering -> leaving
    const x0 = g.step(500, { active: true, snowing: false,
        masterEnabled: true, creaturesEnabled: true }).x;
    // 500ms at 2 * 60 px/s = 60 px.
    equal(Math.round(x0), 560);
});

test('persistent snow does not chain shovel stints forever', () => {
    // Arrival: spot at startX (0.5). Shovel budget pinned by 0.99
    // -> 7 loops = 3.5s. Then leaving scurries 580px at 120px/s
    // (~4.8s). The whole visit must be done well inside 15s.
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.99),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    let done = false;
    for (let i = 0; i < 1000 && !done; i++)
        done = g.step(16, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true }).done;
    ok(done, `visit never ended (state=${g._state}, loops=${g._loopsLeft})`);
});

test('director sends no one before 60s idle and when master off', () => {
    const d = new GnomeDirector({ random: seqRandom(0) });
    let r = d.update(1000, { idleMs: 30000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0);
    r = d.update(1000, { idleMs: 90000, active: false,
        masterEnabled: false, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0);
});

test('director spaces arrivals 45s apart, caps at 3 concurrent', () => {
    const d = new GnomeDirector({ random: seqRandom(0, 1, 2, 0) });
    let r = d.update(1000, { idleMs: 60000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 1); // first at 60s idle
    r = d.update(1000, { idleMs: 90000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    equal(r.arrivals.length, 0); // only 30s since the last arrival
    r = d.update(1000, { idleMs: 105000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    equal(r.arrivals.length, 1); // 45s since the last arrival
    r = d.update(1000, { idleMs: 150000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}, {}] });
    equal(r.arrivals.length, 1); // third
    r = d.update(1000, { idleMs: 200000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}, {}, {}] });
    equal(r.arrivals.length, 0); // max 3 concurrent
});

test('departures free concurrency for a spaced refill', () => {
    const d = new GnomeDirector({ random: seqRandom(0, 1, 0) });
    d.update(16, { idleMs: 60000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    d.update(16, { idleMs: 105000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    // Both leave; the director reports them and the glue discards
    // them, so the next update sees an empty panel.
    let r = d.update(16, { idleMs: 110000, active: false,
        masterEnabled: true, creaturesEnabled: true,
        population: [{ _state: 'gone' }, { _state: 'gone' }] });
    equal(r.departures.length, 2);
    // Only 5s since the last arrival: no instant backfill.
    r = d.update(16, { idleMs: 120000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0);
    // 45s past the last arrival: a fresh gnome may come.
    r = d.update(16, { idleMs: 151000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 1);
});

test('activity resets the arrival clock', () => {
    const d = new GnomeDirector({ random: seqRandom(0) });
    d.update(1000, { idleMs: 50000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    d.update(1000, { idleMs: 55000, active: true,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    let r = d.update(1000, { idleMs: 20000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0); // idle restarted, not cumulative
    r = d.update(1000, { idleMs: 61000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 1);
});

test('departures list gnomes that finished', () => {
    const d = new GnomeDirector({ random: seqRandom(0) });
    const gone = { _state: 'gone' };
    const present = { _state: 'leaving' };
    const r = d.update(16, { idleMs: 0, active: false,
        masterEnabled: true, creaturesEnabled: true,
        population: [gone, present] });
    ok(r.departures.includes(gone));
    equal(r.departures.length, 1);
});

test('shovelling digs real mass and dumps it in front', () => {
    const ground = new DepthProfile({ width: 1000, resolution: 6 });
    ground.addSnow(500, 30);
    const before = ground.totalSnow();
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.99),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    let tossTotal = 0;
    let done = false;
    for (let i = 0; i < 1200 && !done; i++) {
        const s = g.step(125, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
        tossTotal += s.toss;
        done = s.done;
    }
    ok(done, `visit never ended (state=${g._state})`);
    // Mass conserved minus what he tossed over his shoulder.
    const now = ground.totalSnow();
    ok(Math.abs(now - (before - tossTotal)) < 0.01,
        `mass: before=${before} now=${now} tossed=${tossTotal}`);
    // The spot under him is dug down; snow sits in front of him.
    ok(ground.heightAt(500) < ground.heightAt(534) + 0.01 ||
        ground.heightAt(534) > 0, 'dump in front');
});

test('digging to the bar re-locates the gnome to remaining snow', () => {
    let dugOnce = false;
    const ground = {
        kind: 'panel',
        width: 1000,
        heightAt: x => {
            if (!dugOnce && x >= 488 && x <= 512)
                return 20;
            if (x >= 640 && x <= 660)
                return 5;
            return 0;
        },
        dig: (x0, x1, max) => {
            dugOnce = true;
            return max;
        },
        addSnow: () => {},
        totalSnow: () => 25,
    };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.99),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    let moved = false;
    for (let i = 0; i < 400 && !moved; i++) {
        g.step(125, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
        if (g._x > 600)
            moved = true;
    }
    ok(moved, `never relocated (x=${g._x}, state=${g._state})`);
    ok(g._action === ACTIONS.indexOf('shovel'));
});

test('ground emptied mid-stint does not crash and ends the visit', () => {
    const ground = new DepthProfile({ width: 1000, resolution: 6 });
    ground.addSnow(500, 40);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.99),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    g.step(125, { active: false, snowing: true,
        masterEnabled: true, creaturesEnabled: true });
    ok(g._action === ACTIONS.indexOf('shovel'));
    ground._columns.fill(0); // weather flip detached everything
    let done = false;
    let crashed = false;
    try {
        for (let i = 0; i < 1000 && !done; i++)
            done = g.step(125, { active: false, snowing: true,
                masterEnabled: true, creaturesEnabled: true }).done;
    } catch (e) {
        crashed = true;
    }
    ok(!crashed);
    ok(done, `visit never ended (state=${g._state})`);
});

test('feet y follows pile height with smoothing', () => {
    // A step in the ground: 10px pile left of 550, 60px right of it.
    const ground = fakeGround(1000, x => x < 550 ? 10 : 60);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 700, facing: -1, ground, landingY: 100,
        speedPxPerSec: 200 });
    let lastY = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true }).y;
    let maxDelta = 0;
    for (let i = 0; i < 40; i++) {
        const s = g.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
        maxDelta = Math.max(maxDelta, Math.abs(s.y - lastY));
        lastY = s.y;
    }
    ok(maxDelta <= 20.01, `feet jumped ${maxDelta}px in one tick`);
});

test('step output stays valid on a ground through an interrupted visit', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    let bad = false;
    let done = false;
    for (let i = 0; i < 500 && !done; i++) {
        const s = g.step(16, { active: true, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
        if (typeof s.action !== 'number' || s.action < 0 ||
            s.action >= ACTIONS.length || typeof s.y !== 'number')
            bad = true;
        done = s.done;
    }
    ok(done);
    ok(!bad);
});

test('peak tracker holds velocity spikes between consumptions', () => {
    const t = makePeakTracker();
    // Three weather ticks between gnome ticks; the spike in the
    // middle must survive to the gnome tick's read.
    t.observe('w1', 0);
    t.observe('w1', 900);
    t.observe('w1', 0);
    equal(t.peakOf('w1'), 900);
    t.observe('w2', 300);
    equal(t.peakOf('w1'), 900); // w2's observe does not disturb w1
    t.consumed();
    equal(t.peakOf('w1'), 0);
    equal(t.peakOf('w2'), 0);
});
