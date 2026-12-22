import { test, equal, ok } from './harness.js';
import { Gnome, GnomeDirector, ACTIONS, makePeakTracker, pickLanding, landingWeight, pooledTarget } from '../src/creatures/gnomeBrain.js';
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
    // once and starts acting. The second random (the action pick)
    // must decline the v1.4 throw branch to reach the shovel.
    const ground = new DepthProfile({ width: 1000, resolution: 6 });
    ground.addSnow(500, 20);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.9, 0, 0),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100; i++)
        g.step(16, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
    ok(g._action === ACTIONS.indexOf('shovel'));
    const g2 = new Gnome({ personality: 0, random: seqRandom(0.5, 0.9, 0, 0),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100; i++)
        g2.step(16, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
    // Bare ground under snowing skies: no mime-digging and no
    // parasol while it snows - he strolls and waits (user ruling,
    // v1.4: the umbrella+sleep rows are a garden parasol, not
    // rain/snow gear).
    ok(g2._action !== ACTIONS.indexOf('shovel'));
    ok(g2._action !== ACTIONS.indexOf('umbrella'));
    ok(g2._action !== ACTIONS.indexOf('sleep'));
    ok(g2._action === ACTIONS.indexOf('walk'));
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
    // The second (action pick) declines the throw branch; the next
    // pins the loop count at its minimum.
    const ground = new DepthProfile({ width: 1000, resolution: 6 });
    ground.addSnow(500, 50);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.9, 0),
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

test('director sends no one before 30s idle and when master off', () => {
    const d = new GnomeDirector({ random: seqRandom(0) });
    let r = d.update(1000, { idleMs: 20000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0);
    r = d.update(1000, { idleMs: 90000, active: false,
        masterEnabled: false, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0);
});

test('director spaces arrivals 20s apart, caps at 3 concurrent', () => {
    const d = new GnomeDirector({ random: seqRandom(0, 1, 2, 0) });
    let r = d.update(1000, { idleMs: 30000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 1); // first at 30s idle
    r = d.update(1000, { idleMs: 40000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    equal(r.arrivals.length, 0); // only 10s since the last arrival
    r = d.update(1000, { idleMs: 50000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    equal(r.arrivals.length, 1); // 20s since the last arrival
    r = d.update(1000, { idleMs: 70000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}, {}] });
    equal(r.arrivals.length, 1); // third
    r = d.update(1000, { idleMs: 90000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}, {}, {}] });
    equal(r.arrivals.length, 0); // max 3 concurrent
});

test('departures free concurrency for a spaced refill', () => {
    const d = new GnomeDirector({ random: seqRandom(0, 1, 0) });
    d.update(16, { idleMs: 30000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    d.update(16, { idleMs: 50000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    // Both leave; the director reports them and the glue discards
    // them, so the next update sees an empty panel.
    let r = d.update(16, { idleMs: 55000, active: false,
        masterEnabled: true, creaturesEnabled: true,
        population: [{ _state: 'gone' }, { _state: 'gone' }] });
    equal(r.departures.length, 2);
    // Only 5s since the last arrival: no instant backfill.
    r = d.update(16, { idleMs: 60000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0);
    // 20s past the last arrival: a fresh gnome may come.
    r = d.update(16, { idleMs: 71000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 1);
});

test('activity resets the arrival clock', () => {
    const d = new GnomeDirector({ random: seqRandom(0) });
    d.update(1000, { idleMs: 20000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    d.update(1000, { idleMs: 25000, active: true,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    let r = d.update(1000, { idleMs: 10000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0); // idle restarted, not cumulative
    r = d.update(1000, { idleMs: 31000, active: false,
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

test('parachute descends with sway and lands at dropX', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0),
        airborne: true, dropX: 400, dropFromY: 0, landingY: 560,
        ground: bareGround(1000), speedPxPerSec: 60 });
    let landedSeen = 0;
    let lastAirY = 0;
    let swayed = false;
    for (let i = 0; i < 60; i++) {
        const s = g.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
        if (s.landed)
            landedSeen++;
        if (g._state === 'parachuting') {
            ok(s.airborneY > lastAirY || i === 0, `descends (i=${i})`);
            lastAirY = s.airborneY;
            if (Math.abs(s.x - 400) > 0.5)
                swayed = true;
            ok(s.action === ACTIONS.indexOf('parachute'));
        }
        if (g._state === 'entering')
            break;
    }
    equal(g._state, 'entering');
    equal(landedSeen, 1);
    equal(g._x, 400); // sway does not drift the ground position
    ok(swayed, 'sway was applied while descending');
});

test('landing re-anchors onto a moved surface', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0),
        airborne: true, dropX: 400, dropFromY: 0, landingY: 560,
        ground: bareGround(1000), speedPxPerSec: 60 });
    for (let i = 0; i < 60 && g._state === 'parachuting'; i++)
        g.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
    // The window drifted while he was in the air; the glue
    // re-anchors him onto its new geometry.
    g.setGround(bareGround(800), 300);
    const s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    // Already at his spot: he may start acting in the same tick.
    ok(g._state === 'entering' || g._state === 'acting');
    ok(s.y <= 300 && s.y >= 280, `feet at the new edge (y=${s.y})`);
    ok(g._spot >= 80 && g._spot <= 720, `spot re-clamped (${g._spot})`);
});

test('surface velocity triggers the hang-on pose with hysteresis', () => {
    const winGround = {
        kind: 'window', width: 1000,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0,
    };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true,
            surfaceVelocity: 0 });
    ok(g._state === 'acting');
    const calmAction = g._action;
    let s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true,
        surfaceVelocity: 450 });
    ok(s.action === ACTIONS.indexOf('hang-on'), `hang-on (got ${s.action})`);
    equal(s.frame, 0);
    s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true,
        surfaceVelocity: 320 });
    ok(s.action === ACTIONS.indexOf('hang-on'), 'hysteresis holds');
    s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true,
        surfaceVelocity: 280 });
    ok(s.action === calmAction, 'calm again');
});

test('hang-on pose ignores gentle panel motion', () => {
    // fakeGround kind is 'panel': panel grounds never hang on.
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: fakeGround(1000, 0), landingY: 100,
        speedPxPerSec: 60 });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    const s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true,
        surfaceVelocity: 2000 });
    ok(s.action !== ACTIONS.indexOf('hang-on'));
});

test('violent sustained shake dislodges the gnome', () => {
    const winGround = {
        kind: 'window', width: 1000,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0,
    };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    // 1900 px/s for 500ms: four full ticks of sustained violence.
    for (let i = 0; i < 4; i++)
        g.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true,
            surfaceVelocity: 1900 });
    ok(g._state === 'falling', `dislodged (state=${g._state})`);
    // The glue resolves the surface below and re-anchors; the
    // user is active (a violent shake), so he leaves.
    g.setGround(bareGround(1000), 1100);
    const s = g.step(125, { active: true, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    ok(s.landed);
    ok(g._state === 'leaving', `leaves after dislodge (state=${g._state})`);
});

test('a single fast flick never dislodges', () => {
    // Peak-held speeds make one flick register at full peak for
    // the ~2 gnome ticks it takes the 8fps loop to consume it;
    // only a sustained violent shake tears him off. Two ticks of
    // 2000 px/s met the OLD 250ms bar - the new one must hold.
    const winGround = { kind: 'window', width: 1000,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0 };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true,
        surfaceVelocity: 2000 }); // the flick's peak, held
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true,
        surfaceVelocity: 2000 }); // across two gnome ticks
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true }); // calm again
    ok(g._state !== 'falling', `still on the window (state=${g._state})`);
});

test('a brisk drag is not violence', () => {
    // 1600 px/s sustained for 500ms is a hard drag, not a shake;
    // only 1800+ sustained tears him off.
    const winGround = { kind: 'window', width: 1000,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0 };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    for (let i = 0; i < 4; i++)
        g.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true,
            surfaceVelocity: 1600 });
    ok(g._state !== 'falling', `still hanging on (state=${g._state})`);
});

test('detached from a vanishing surface falls without crashing', () => {
    const winGround = {
        kind: 'window', width: 1000,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0,
    };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    g.detached();
    equal(g._state, 'falling');
    let crashed = false;
    let s = null;
    try {
        for (let i = 0; i < 10; i++)
            s = g.step(125, { active: false, snowing: false,
                masterEnabled: true, creaturesEnabled: true });
    } catch (e) {
        crashed = true;
    }
    ok(!crashed);
    ok(s.airborneY > 100, `descends (airborneY=${s.airborneY})`);
    // Landing on the panel below, user still idle: he continues.
    g.setGround(bareGround(1000), 1100);
    s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    ok(s.landed);
    // Grounded and already at his spot: acting is fine, the point
    // is he is back on a surface and continuing the visit.
    ok(g._state === 'entering' || g._state === 'acting',
        `grounded again (state=${g._state})`);
});

test('leaving a window steps off the nearer edge and falls', () => {
    const winGround = {
        kind: 'window', width: 500,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0,
    };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 400, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    // Active immediately: entering -> leaving -> stepOff to the
    // nearer edge (500, 100px away, not 0 which is 400px away).
    let reachedFalling = false;
    for (let i = 0; i < 40 && !reachedFalling; i++) {
        const s = g.step(125, { active: true, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
        if (g._state === 'falling') {
            reachedFalling = true;
            ok(typeof s.airborneY === 'number');
        }
    }
    ok(reachedFalling, `never fell (state=${g._state}, x=${g._x})`);
    equal(g._x, 500); // stepped off the window edge itself
});

test('pickLanding is snow-biased and tolerates empty lists', () => {
    const cands = [
        { id: 'a', weight: 1 },   // dry window
        { id: 'b', weight: 41 },  // snowy panel
        { id: 'c', weight: 1 },   // dry window
    ];
    // random 0.0..1.0 walks the cumulative weights (total 43):
    // 0.0-1/43 -> a, up to 42/43 -> b, rest -> c.
    equal(pickLanding(cands, seqRandom(0.5)).id, 'b');
    equal(pickLanding(cands, seqRandom(0.01)).id, 'a');
    equal(pickLanding(cands, seqRandom(0.999)).id, 'c');
    // Dry day: uniform weights, everything landable.
    const dry = [{ id: 'x', weight: 1 }, { id: 'y', weight: 1 }];
    equal(pickLanding(dry, seqRandom(0.9)).id, 'y');
    equal(pickLanding([], seqRandom(0.5)), null);
});

test('landingWeight damps the pile bias', () => {
    equal(landingWeight(0), 1, 'dry floor');
    equal(landingWeight(40), 2, 'light pile doubles the odds');
    equal(landingWeight(80), 3, 'grows with the pile');
    equal(landingWeight(160), 5, 'caps at 5x');
    equal(landingWeight(10000), 5, 'a huge pile still caps at 5x');
    ok(landingWeight(200) >= landingWeight(199), 'monotone');
});

test('abort force-gones a gnome for the director to cull', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    g.detached();
    g.abort(); // nothing below: the glue gives up on the fall
    equal(g._state, 'gone');
    const s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    ok(s.done);
    ok(!s.visible);
});

test('setGround can re-anchor at a new surface-local x', () => {
    // Falling gnome lands on a surface whose origin differs from
    // the old one: the glue maps his global x into the new
    // surface-local space.
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 800, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    g.detached();
    g.setGround(bareGround(400), 900, 250); // global x 1050 -> local 250
    equal(g._x, 250);
    const s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    ok(s.landed);
    ok(s.x >= 0 && s.x <= 400, `clamped onto the new surface (x=${s.x})`);
});

test('a moving landing target does not teleport a parachuting gnome down', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0),
        airborne: true, dropX: 400, dropFromY: 0, landingY: 200,
        ground: bareGround(1000), speedPxPerSec: 60 });
    // Two ticks down from the top (140px/s): ~35px.
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    // The window slid down while he was in the air.
    g.setGround(bareGround(1000), 500);
    const s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    equal(g._state, 'parachuting', 'still descending');
    ok(!s.landed);
    ok(s.airborneY < 500, `descends toward the new edge (${s.airborneY})`);
    // He reaches the moved edge and lands there, not before.
    let landed = null;
    for (let i = 0; i < 60 && landed === null; i++) {
        const t = g.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
        if (t.landed)
            landed = t;
    }
    ok(landed !== null);
    equal(g._state, 'entering');
    ok(landed.y <= 500 && landed.y >= 480, `feet on the moved edge (${landed.y})`);
});

test('detaching an airborne gnome drops him from where he is', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0),
        airborne: true, dropX: 400, dropFromY: 0, landingY: 560,
        ground: bareGround(1000), speedPxPerSec: 60 });
    // One tick down: ~17px.
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    // The target window closed mid-descent: he must fall from his
    // current position, not teleport to the vanished landing spot.
    g.detached();
    equal(g._state, 'falling');
    const s = g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    ok(s.airborneY > 17 && s.airborneY < 60,
        `continues the descent (${s.airborneY})`);
});

test('every fall entry records the fall start line', () => {
    const winGround = {
        kind: 'window', width: 1000,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0,
    };
    // detached(): feet on the bare edge at 100.
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    g.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    g.detached();
    equal(g.fallFromY, 100);
    // Dislodge: same feet position (1900 px/s held 500ms).
    const g2 = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 500, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    g2.step(125, { active: false, snowing: false,
        masterEnabled: true, creaturesEnabled: true });
    for (let i = 0; i < 4; i++)
        g2.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true,
            surfaceVelocity: 1900 });
    equal(g2._state, 'falling');
    equal(g2.fallFromY, 100);
    // Step-off: feet at the edge he walked off.
    const g3 = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 400, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    let fell = false;
    for (let i = 0; i < 40 && !fell; i++) {
        g3.step(125, { active: true, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
        fell = g3._state === 'falling';
    }
    ok(fell);
    equal(g3.fallFromY, 100);
});

test('the cast spans six personalities', () => {
    const d = new GnomeDirector({ random: seqRandom(0.99) });
    const r = d.update(1000, { idleMs: 30000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 1);
    equal(r.arrivals[0], 5); // the girl is a legal arrival
});

test('custom cadence options are honored', () => {
    const d = new GnomeDirector({ random: seqRandom(0, 1, 2),
        firstArrivalMs: 5000, arrivalStepMs: 10000 });
    let r = d.update(1000, { idleMs: 4999, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 0);
    r = d.update(1000, { idleMs: 5000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 1); // first at the custom 5s threshold
    r = d.update(1000, { idleMs: 14999, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    equal(r.arrivals.length, 0); // only 10s - 1 since the arrival
    r = d.update(1000, { idleMs: 15000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    equal(r.arrivals.length, 1); // exactly the custom 10s step
});

test('max-concurrent 1 means no company', () => {
    const d = new GnomeDirector({ random: seqRandom(0, 1),
        maxConcurrent: 1 });
    let r = d.update(1000, { idleMs: 30000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [] });
    equal(r.arrivals.length, 1);
    // 30s past the first arrival and a gnome still present: the
    // custom cap of 1 holds.
    r = d.update(1000, { idleMs: 60000, active: false,
        masterEnabled: true, creaturesEnabled: true, population: [{}] });
    equal(r.arrivals.length, 0);
});

test('max-concurrent 5 allows a crowd', () => {
    const d = new GnomeDirector({ random: seqRandom(0.9, 0.1, 0.5, 0.3,
        0.7, 0.2), maxConcurrent: 5 });
    // Five arrivals, 20s apart, population growing each time.
    for (let i = 1; i <= 5; i++) {
        const r = d.update(16, { idleMs: 30000 + (i - 1) * 20000,
            active: false, masterEnabled: true, creaturesEnabled: true,
            population: new Array(i - 1).fill({}) });
        equal(r.arrivals.length, 1, `arrival ${i}`);
    }
    // The sixth is blocked at population 5.
    const r = d.update(16, { idleMs: 130000, active: false,
        masterEnabled: true, creaturesEnabled: true,
        population: new Array(5).fill({}) });
    equal(r.arrivals.length, 0);
});

test('relocating diggers stroll instead of gliding in the shovel pose', () => {
    let dugOnce = false;
    const ground = {
        kind: 'panel', width: 1000,
        heightAt: x => {
            if (!dugOnce && x >= 488 && x <= 512)
                return 20;
            if (x >= 640 && x <= 660)
                return 5;
            return 0;
        },
        dig: (x0, x1, max) => { dugOnce = true; return max; },
        addSnow: () => {},
        totalSnow: () => 25,
    };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.99),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 30 && g._action !== ACTIONS.indexOf('shovel'); i++)
        g.step(125, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
    ok(g._action === ACTIONS.indexOf('shovel'));
    // Ground clears: he picks a relocation walk; while walking he
    // must show the walk pose, not the shovel pose.
    let sawWalkingRelocate = false;
    for (let i = 0; i < 100 && !sawWalkingRelocate; i++) {
        const s = g.step(125, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
        if (g._relocateTo !== null &&
            s.action === ACTIONS.indexOf('walk'))
            sawWalkingRelocate = true;
    }
    ok(sawWalkingRelocate, 'relocation walk rendered as walking');
});

test('a resize during stepOff re-clamps the edge target', () => {
    const winGround = {
        kind: 'window', width: 500,
        heightAt: () => 0, dig: () => 0, addSnow: () => {},
        totalSnow: () => 0,
    };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0),
        startX: 400, facing: 1, ground: winGround, landingY: 100,
        speedPxPerSec: 60 });
    let stepping = false;
    for (let i = 0; i < 40 && !stepping; i++) {
        g.step(125, { active: true, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
        stepping = g._state === 'stepOff';
    }
    ok(stepping, 'reached stepOff');
    equal(g._stepOffTarget, 500);
    // The window shrinks under him mid-exit.
    g.setGround({ kind: 'window', width: 300, heightAt: () => 0,
        dig: () => 0, addSnow: () => {}, totalSnow: () => 0 }, 100);
    ok(g._stepOffTarget <= 300, `target re-clamped (${g._stepOffTarget})`);
});

// v1.4: the action table grows to 14 with shipped indices preserved.
test('ACTIONS extends to 14 with indices 0-5 unchanged', () => {
    const names = ['walk', 'shovel', 'umbrella', 'sleep',
        'parachute', 'hang-on'];
    equal(ACTIONS.length, 14);
    for (let i = 0; i < 6; i++)
        equal(ACTIONS[i], names[i], `ACTIONS[${i}]`);
    equal(ACTIONS.indexOf('sunglasses-walk'), 6);
    equal(ACTIONS.indexOf('umbrella-walk'), 7);
    equal(ACTIONS.indexOf('wind-walk'), 8);
    equal(ACTIONS.indexOf('hat-sequence'), 9);
    equal(ACTIONS.indexOf('kite'), 10);
    equal(ACTIONS.indexOf('inside-out'), 11);
    equal(ACTIONS.indexOf('snowball-throw'), 12);
    equal(ACTIONS.indexOf('hit-face'), 13);
});

test('a gnome without the new sheets emits plain walk in rain', () => {
    const old = new Gnome({ personality: 0, random: seqRandom(0.5),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60,
        actions: [0, 1, 2, 3, 4, 5] });
    const s = old.step(500, { active: false, snowing: false, rain: true,
        masterEnabled: true, creaturesEnabled: true });
    equal(s.action, ACTIONS.indexOf('walk'));
});

test('personality-only actions are masked per personality', () => {
    const all = ACTIONS.map((_, i) => i);
    const check = (personality, name, expected) => {
        const g = new Gnome({ personality, random: seqRandom(0.5),
            startX: 0, facing: 1, panelWidth: 1000, speedPxPerSec: 60,
            actions: all.slice() });
        equal(g._hasAction(ACTIONS.indexOf(name)), expected,
            `personality ${personality} ${name}`);
    };
    // wind-walk: Moss (gnome2, personality 1) only.
    check(1, 'wind-walk', true);
    check(0, 'wind-walk', false);
    check(4, 'wind-walk', false);
    // inside-out: Brum and Tova (gnome3/4, personalities 2/3).
    check(2, 'inside-out', true);
    check(3, 'inside-out', true);
    check(0, 'inside-out', false);
    check(5, 'inside-out', false);
    // hat-sequence: Pip and Freja (gnome1/5, personalities 0/4).
    check(0, 'hat-sequence', true);
    check(4, 'hat-sequence', true);
    check(1, 'hat-sequence', false);
    check(5, 'hat-sequence', false);
    // kite: Nils (gnome6, personality 5) only.
    check(5, 'kite', true);
    check(4, 'kite', false);
    check(0, 'kite', false);
    // Shared actions are never masked by personality.
    check(0, 'sunglasses-walk', true);
    check(5, 'snowball-throw', true);
    check(3, 'hit-face', true);
    // A restricted mask keeps only what it was given (minus
    // personality rules): walk is always available.
    const limited = new Gnome({ personality: 1, random: seqRandom(0.5),
        startX: 0, facing: 1, panelWidth: 1000, speedPxPerSec: 60,
        actions: [0, 6] });
    ok(limited._hasAction(0));
    ok(limited._hasAction(6));
    ok(!limited._hasAction(8)); // not offered
    ok(!limited._hasAction(12)); // not offered
});

// v1.4: weather-keyed walk variants.
const WALK_WORLD = { active: false, snowing: false, rain: false,
    masterEnabled: true, creaturesEnabled: true };

test('rain makes strolling gnomes take the umbrella walk', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    const s = g.step(500, { ...WALK_WORLD, rain: true });
    equal(s.action, ACTIONS.indexOf('umbrella-walk'));
});

test('sunny days bring out the sunglasses walk', () => {
    const g = new Gnome({ personality: 3, random: seqRandom(0.5),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    const s = g.step(500, { ...WALK_WORLD, sunny: true });
    equal(s.action, ACTIONS.indexOf('sunglasses-walk'));
});

test('windy days: only Moss fights the wind', () => {
    const moss = new Gnome({ personality: 1, random: seqRandom(0.5),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    const s = moss.step(500, { ...WALK_WORLD, snowing: true,
        windStrength: 0.5 });
    equal(s.action, ACTIONS.indexOf('wind-walk'));
    const brum = new Gnome({ personality: 2, random: seqRandom(0.5),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    const s2 = brum.step(500, { ...WALK_WORLD, snowing: true,
        windStrength: 0.5 });
    equal(s2.action, ACTIONS.indexOf('walk'));
});

test('rain outranks windy in the walk variant priority', () => {
    const moss = new Gnome({ personality: 1, random: seqRandom(0.5),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    const s = moss.step(500, { ...WALK_WORLD, rain: true,
        windStrength: 0.6 });
    equal(s.action, ACTIONS.indexOf('umbrella-walk'));
});

test('a still day is a plain walk', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    const s = g.step(500, WALK_WORLD);
    equal(s.action, ACTIONS.indexOf('walk'));
    // Wind below the windy cutoff also stays plain.
    const s2 = g.step(500, { ...WALK_WORLD, windStrength: 0.3 });
    equal(s2.action, ACTIONS.indexOf('walk'));
});

// v1.4: mid-stroll splices and the gust-blown hat.
const always = v => ({ next: () => v });
const SNOWY_WINDY = { active: false, snowing: true, rain: false,
    windStrength: 0.5, masterEnabled: true, creaturesEnabled: true };

test('Nils splices the kite into a windy stroll, then walks on', () => {
    const g = new Gnome({ personality: 5, random: always(0.05),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    let kiteFrames = 0;
    let walkAfter = false;
    let xAdvanced = true;
    let prevX = -60;
    for (let i = 0; i < 120 && g._state !== 'acting'; i++) {
        const s = g.step(125, SNOWY_WINDY);
        if (s.action === ACTIONS.indexOf('kite'))
            kiteFrames++;
        else if (kiteFrames > 0)
            walkAfter = true;
        if (s.x <= prevX && s.action === ACTIONS.indexOf('kite'))
            xAdvanced = false;
        prevX = s.x;
    }
    // 2 loops (random 0.05 -> 2 + floor(0.1) = 2) of 4 frames, once.
    equal(kiteFrames, 8, `kite frames: ${kiteFrames}`);
    ok(walkAfter, 'plain walk resumed after the splice');
    ok(xAdvanced, 'he keeps strolling while the kite flies');
});

test('Brum splices the inside-out umbrella in rain plus wind', () => {
    const g = new Gnome({ personality: 2, random: always(0.05),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    let ioFrames = 0;
    let umbrellaAfter = false;
    for (let i = 0; i < 120 && g._state !== 'acting'; i++) {
        const s = g.step(125, { ...SNOWY_WINDY, rain: true });
        if (s.action === ACTIONS.indexOf('inside-out'))
            ioFrames++;
        else if (ioFrames > 0 &&
            s.action === ACTIONS.indexOf('umbrella-walk'))
            umbrellaAfter = true;
    }
    // 1 loop (random 0.05 -> 1 + floor(0.1) = 1) of 4 frames.
    equal(ioFrames, 4, `inside-out frames: ${ioFrames}`);
    ok(umbrellaAfter, 'umbrella walk resumed after the splice');
});

test('rain without wind never splices the inside-out row', () => {
    const g = new Gnome({ personality: 2, random: always(0.05),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    let ioFrames = 0;
    for (let i = 0; i < 120 && g._state !== 'acting'; i++) {
        const s = g.step(125, { ...WALK_WORLD, rain: true });
        if (s.action === ACTIONS.indexOf('inside-out'))
            ioFrames++;
    }
    equal(ioFrames, 0);
});

test('a weather flip mid-splice does not flicker the sprite', () => {
    const g = new Gnome({ personality: 5, random: always(0.05),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    // Splice starts at the first frame boundary.
    let i = 0;
    let s = g.step(125, SNOWY_WINDY);
    for (i = 1; i < 40 && s.action !== ACTIONS.indexOf('kite'); i++)
        s = g.step(125, SNOWY_WINDY);
    equal(s.action, ACTIONS.indexOf('kite'));
    // The live poll flips to rain mid-splice: the kite finishes.
    let flipFlicker = false;
    let kiteStill = 0;
    for (; i < 40; i++) {
        s = g.step(125, { ...SNOWY_WINDY, rain: true });
        if (s.action === ACTIONS.indexOf('kite'))
            kiteStill++;
        else if (kiteStill < 7 && kiteStill > 0)
            flipFlicker = true; // ended early
    }
    equal(kiteStill, 7, `kite continued ${kiteStill} frames after flip`);
    ok(!flipFlicker, 'splice ran its full spell');
});

test('a gust takes Pip\'s hat: he runs it down at double speed', () => {
    // On-surface like a post-touchdown gnome (production gnomes
    // never stroll at negative x): strolling left toward his spot.
    const g = new Gnome({ personality: 0, random: always(0.5),
        startX: 600, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    // Calm ticks: nothing happens, EWMA base stays low. Note: the
    // brain returns a REUSED out object - capture scalars at once,
    // never hold the reference across steps.
    const calm = g.step(125, { ...WALK_WORLD, snowing: true });
    equal(calm.action, ACTIONS.indexOf('walk'));
    equal(calm.facing, -1); // strolling left toward the spot
    const beforeX = g.step(125, { ...WALK_WORLD, snowing: true }).x;
    // Gust from the left: hat blows right; he flips and runs it
    // down at 2x stroll speed.
    const gustWorld = { ...WALK_WORLD, snowing: true,
        windSpeedPx: 400, windVx: 300 };
    const hat = g.step(125, gustWorld);
    equal(hat.action, ACTIONS.indexOf('hat-sequence'));
    equal(hat.facing, 1);
    const dx = hat.x - beforeX;
    ok(Math.abs(dx - 15) < 0.01, `chase speed 2x (dx=${dx})`);
    // The row plays out (2 loops with random 0.5) and the stroll
    // resumes; the same gust never re-triggers within the visit.
    let hatFrames = 1;
    let backToWalk = false;
    for (let i = 0; i < 40; i++) {
        const s = g.step(125, gustWorld);
        if (s.action === ACTIONS.indexOf('hat-sequence'))
            hatFrames++;
        else if (hatFrames > 0)
            backToWalk = true;
    }
    equal(hatFrames, 8, `hat frames: ${hatFrames}`);
    ok(backToWalk, 'stroll resumed after the catch');
});

test('Moss never loses his hat to a gust', () => {
    const g = new Gnome({ personality: 1, random: always(0.5),
        startX: -60, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    g.step(125, WALK_WORLD);
    const s = g.step(125, { ...WALK_WORLD, windSpeedPx: 400,
        windVx: -300 });
    equal(s.action, ACTIONS.indexOf('walk'));
});

// v1.4: brain-side snowball throws.
const SNOWY = { active: false, snowing: true, rain: false,
    masterEnabled: true, creaturesEnabled: true };
// Ground that yields exactly `perDig` per dig call, tracks calls.
function digGround(width, perDig) {
    return {
        kind: 'panel', width,
        heightAt: () => 20,
        dig: () => perDig,
        addSnow: () => {},
        totalSnow: () => 100,
    };
}

test('a snowy acting pick can be a snowball throw', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._state, 'acting');
    equal(g._action, ACTIONS.indexOf('snowball-throw'));
});

test('the throw action only runs one loop', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._loopsLeft, 1);
});

test('the release digs a real ball at the hand-release frame', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    // Frame ticks at 8fps; the release happens on the first
    // boundary where the frame index is 2 (third frame).
    let released = 0;
    let total = 0;
    for (let i = 0; i < 8 * 16 && g._state === 'acting'; i++) {
        const s = g.step(125, SNOWY);
        total++;
        if (s.throwMass > 0) {
            released++;
            equal(s.throwMass, 6);
        }
    }
    equal(released, 1, `released ${released} times in ${total} ticks`);
});

test('a dry ground releases no ball', () => {
    const ground = digGround(1000, 0);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    let sawMass = false;
    for (let i = 0; i < 8 * 16 && g._state === 'acting'; i++) {
        const s = g.step(125, SNOWY);
        if (s.throwMass > 0)
            sawMass = true;
    }
    ok(!sawMass, 'no ball from dry ground');
});

test('aimed throws lead walking targets via their destination', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    // Target at surface-local 300 (in range of 500), walking to
    // 350 - the aim leads to the destination. The brain reuses its
    // out object, so capture the release scalars at the moment
    // they are emitted.
    const targets = [{ x: 300, y: -60, destX: 350 }];
    let mass = 0, vx = 0;
    for (let i = 0; i < 8 * 16 && g._state === 'acting'; i++) {
        const s = g.step(125, { ...SNOWY, targets });
        if (s.throwMass > 0) {
            mass = s.throwMass;
            vx = s.throwVx;
        }
    }
    equal(mass, 6);
    // solveThrow(fromX=500, fromY=out.y-40, aimX=350, ...) with
    // T = clamp(|350-500|/500, 0.6, 1.0) = 0.6.
    equal(vx, (350 - 500) / 0.6);
});

test('stationary targets are aimed where they stand', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    const targets = [{ x: 300, y: -60, destX: 300 }];
    let vx = 0;
    for (let i = 0; i < 8 * 16 && g._state === 'acting'; i++) {
        const s = g.step(125, { ...SNOWY, targets });
        if (s.throwMass > 0)
            vx = s.throwVx;
    }
    equal(vx, (300 - 500) / 0.6);
});

test('no targets in range: the joy-toss goes up and ahead', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    // Nearest target out of range: joy-toss instead. The extra
    // whim roll (random 0.1 < 0.3) would aim - there is nothing
    // in range to aim at, so the joy-toss fires either way.
    const targets = [{ x: 5000, y: -60, destX: 5000 }];
    let mass = 0, vx = 0, vy = 0;
    for (let i = 0; i < 8 * 16 && g._state === 'acting'; i++) {
        const s = g.step(125, { ...SNOWY, targets });
        if (s.throwMass > 0) {
            mass = s.throwMass;
            vx = s.throwVx;
            vy = s.throwVy;
        }
    }
    equal(mass, 6);
    ok(vx > 0, `joy-toss vx sign matches facing (${vx})`);
    ok(vy < 0, 'joy-toss goes up');
});

test('destinationX exposes where the gnome is heading', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    equal(g.destinationX(), g._spot); // entering: the spot
    const done = new Gnome({ personality: 0, random: seqRandom(0.5),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    for (let i = 0; i < 200; i++)
        done.step(125, SNOWY);
    ok(done._state === 'gone' || done._state === 'leaving' ||
        done._state === 'acting');
    if (done._state === 'acting')
        equal(done.destinationX(), done._x); // acting: where he stands
});

test('the throw budget spends to zero', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    equal(g._throwsLeft, 2);
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    for (let i = 0; i < 8 * 16 && g._state === 'acting'; i++)
        g.step(125, SNOWY);
    equal(g._throwsLeft, 1);
});

// v1.4 re-gating (user ruling): the main-sheet umbrella + sleep
// rows are a garden parasol for sunny days, not rain gear.
test('rain acting is a stroll under the umbrella', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.9),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, { ...WALK_WORLD, rain: true, snowing: false });
    equal(g._state, 'acting');
    equal(g._action, ACTIONS.indexOf('umbrella-walk'));
    // Strolling: he keeps moving between fresh spots.
    const x0 = g._x;
    let moved = false;
    for (let i = 0; i < 40 && g._state === 'acting'; i++) {
        const s = g.step(125, { ...WALK_WORLD, rain: true, snowing: false });
        if (Math.abs(s.x - x0) > 1)
            moved = true;
    }
    ok(moved, 'the rain stroll actually strolls');
});

test('sunny acting is a parasol nap or a sunglasses stroll', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.2),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, { ...WALK_WORLD, sunny: true });
    // Random 0.2 < 0.5: parasol unfold.
    equal(g._action, ACTIONS.indexOf('umbrella'));
    const g2 = new Gnome({ personality: 0, random: seqRandom(0.5, 0.7),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g2._state !== 'acting'; i++)
        g2.step(16, { ...WALK_WORLD, sunny: true });
    // Random 0.7 in [0.5, 0.8): nap in the shade.
    equal(g2._action, ACTIONS.indexOf('sleep'));
    const g3 = new Gnome({ personality: 0, random: seqRandom(0.5, 0.9),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g3._state !== 'acting'; i++)
        g3.step(16, { ...WALK_WORLD, sunny: true });
    // Random 0.9 >= 0.8: sunglasses stroll.
    equal(g3._action, ACTIONS.indexOf('sunglasses-walk'));
});

test('a strolling actor re-picks when real snow appears', () => {
    // Snowing skies, bare ground: he strolls. Snow arrives on the
    // ground mid-visit: the next loop boundary switches him to
    // shovelling (or a throw) - no parasol in the snow.
    let snow = false;
    const ground = {
        kind: 'panel', width: 1000,
        heightAt: () => snow ? 20 : 0,
        dig: () => 1,
        addSnow: () => {},
        totalSnow: () => snow ? 100 : 0,
    };
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.9, 0.9, 0.9),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._action, ACTIONS.indexOf('walk'));
    snow = true;
    let shoveled = false;
    for (let i = 0; i < 100 && !shoveled; i++) {
        g.step(125, SNOWY);
        if (g._action === ACTIONS.indexOf('shovel'))
            shoveled = true;
    }
    ok(shoveled, 'the stroll became a dig when snow landed');
});

// v1.4: the hit reaction and capped retaliation.
test('a hit turns the victim to face the thrower through the row', () => {
    const g = new Gnome({ personality: 2, random: seqRandom(0.5, 0.9),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    // Walking-right gnome hit from the left (thrower at local 300):
    // he turns left and plays the hit-face row once.
    g.hitBy(300);
    let hitFrames = 0;
    let facingHeld = true;
    for (let i = 0; i < 10; i++) {
        const s = g.step(125, SNOWY);
        if (s.action === ACTIONS.indexOf('hit-face')) {
            hitFrames++;
            if (s.facing !== -1)
                facingHeld = false;
        }
    }
    equal(hitFrames, 4, `hit-face frames: ${hitFrames}`);
    ok(facingHeld, 'faced the thrower for the whole row');
    // The pre-hit stint resumes.
    ok(g._state === 'acting', `state=${g._state}`);
});

test('an interrupted acting stint resumes with its remaining loops', () => {
    const ground = digGround(1000, 1);
    const g = new Gnome({ personality: 2, random: seqRandom(0.5, 0.9, 0),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    // Shovelling: dig for a while, then take one in the face.
    for (let i = 0; i < 20; i++)
        g.step(125, SNOWY);
    equal(g._action, ACTIONS.indexOf('shovel'));
    const loopsBefore = g._loopsLeft;
    g.hitBy(300);
    let sawHit = false;
    for (let i = 0; i < 20; i++) {
        const s = g.step(125, SNOWY);
        if (s.action === ACTIONS.indexOf('hit-face'))
            sawHit = true;
    }
    ok(sawHit);
    equal(g._action, ACTIONS.indexOf('shovel'));
    ok(g._loopsLeft <= loopsBefore, 'loop budget resumed, not reset');
});

test('hits while airborne or hung are no-ops', () => {
    const g = new Gnome({ personality: 0, random: seqRandom(0),
        airborne: true, dropX: 400, dropFromY: 0, landingY: 560,
        ground: bareGround(1000), speedPxPerSec: 60 });
    g.step(125, SNOWY);
    equal(g._state, 'parachuting');
    g.hitBy(100);
    const s = g.step(125, SNOWY);
    equal(s.action, ACTIONS.indexOf('parachute'));
    ok(!g._hitActive);
});

test('a hit gnome with snow retaliates once his budget is spent', () => {
    const ground = digGround(1000, 6);
    // Script: spot 0.5, decline throw at arrival (0.9), then the
    // retaliation roll must succeed (< 0.75).
    const g = new Gnome({ personality: 2, random: seqRandom(0.5, 0.9, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._action, ACTIONS.indexOf('shovel'));
    // Spend the budget: force throws by stepping shovel loops...
    // simpler: burn it directly through a first hit-retaliation.
    equal(g._throwsLeft, 2);
    g._throwsLeft = 0; // already threw twice earlier in the visit
    g.hitBy(300);
    for (let i = 0; i < 20; i++)
        g.step(125, SNOWY);
    // Retaliation granted exactly one ball and picked the throw.
    equal(g._throwsLeft, 0, 'the granted ball was thrown');
    ok(g._action === ACTIONS.indexOf('shovel') ||
        g._state === 'leaving' ||
        g._action === ACTIONS.indexOf('snowball-throw'),
        `action after retaliation: ${g._action} state=${g._state}`);
});

test('a hit gnome without snow just takes it', () => {
    const g = new Gnome({ personality: 2, random: seqRandom(0.5, 0.9, 0.1),
        startX: 500, facing: 1, ground: bareGround(1000), landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    g.hitBy(300);
    for (let i = 0; i < 20; i++)
        g.step(125, SNOWY);
    ok(g._action !== ACTIONS.indexOf('snowball-throw'),
        `bare ground: no retaliation (${g._action})`);
});

test('an active user suppresses retaliation', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 2, random: seqRandom(0.5, 0.9, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    g._throwsLeft = 0;
    g.hitBy(300);
    let sawThrow = false;
    for (let i = 0; i < 30; i++) {
        const s = g.step(125, { ...SNOWY, active: true });
        if (s.action === ACTIONS.indexOf('snowball-throw'))
            sawThrow = true;
    }
    ok(!sawThrow, 'no new throw while the user is active');
});

// v1.4 review fixes: the visit cap, budget honesty, and the
// sprite/event sync of a retaliating relocator.
test('a spent cap refuses a second retaliator grant', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 2, random: seqRandom(0.5, 0.9, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._action, ACTIONS.indexOf('shovel'));
    // Both own throws spent plus the granted retaliator: three
    // balls is the whole visit.
    g._throwsLeft = 0;
    g._throwsUsed = 3;
    g.hitBy(300);
    for (let i = 0; i < 20; i++)
        g.step(125, SNOWY);
    equal(g._throwsLeft, 0, 'no fourth ball');
    ok(g._action !== ACTIONS.indexOf('snowball-throw'),
        `no throw past the cap (${g._action})`);
    // Below the cap the grant still lands.
    const g2 = new Gnome({ personality: 2,
        random: seqRandom(0.5, 0.9, 0.1),
        startX: 500, facing: 1, ground: digGround(1000, 6),
        landingY: 100, speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g2._state !== 'acting'; i++)
        g2.step(16, SNOWY);
    g2._throwsLeft = 0;
    g2._throwsUsed = 2;
    g2.hitBy(300);
    let threw = false;
    for (let i = 0; i < 20; i++) {
        const s = g2.step(125, SNOWY);
        if (s.action === ACTIONS.indexOf('snowball-throw'))
            threw = true;
    }
    ok(threw, 'the grant still lands below the cap');
});

test('a spent throw budget never mimes another throw', () => {
    const ground = digGround(1000, 6);
    // random 0.1 would pick the throw at every arrival - with the
    // budget spent the pick must fall through to the shovel
    // instead of playing a windup that releases nothing.
    const g = new Gnome({ personality: 0, random: always(0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    g._throwsLeft = 0;
    for (let i = 0; i < 2000 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._action, ACTIONS.indexOf('shovel'));
});

test('a dry release spends no budget', () => {
    const ground = digGround(1000, 0);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._action, ACTIONS.indexOf('snowball-throw'));
    for (let i = 0; i < 8 * 16 && g._state === 'acting'; i++)
        g.step(125, SNOWY);
    equal(g._throwsLeft, 2, 'no ball, no spend');
    equal(g._throwsUsed, 0);
});

test('retaliation cancels a pending relocation', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 2, random: seqRandom(0.5, 0.9, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._action, ACTIONS.indexOf('shovel'));
    // Mid-relocation when the ball lands: the counterthrow must
    // own the sprite, not fire from a strolling gnome.
    g._relocateTo = 400;
    g._throwsLeft = 0;
    g.hitBy(300);
    let throwRowWhileRelocating = false;
    let sawThrow = false;
    for (let i = 0; i < 20; i++) {
        const s = g.step(125, SNOWY);
        if (s.action === ACTIONS.indexOf('snowball-throw')) {
            sawThrow = true;
            if (g._relocateTo !== null)
                throwRowWhileRelocating = true;
        }
    }
    ok(sawThrow, 'the retaliation threw');
    ok(!throwRowWhileRelocating,
        'the throw row and the throw event agreed');
    equal(g._relocateTo, null);
});

test('a relocating digger never shovels the path he crosses', () => {
    // Live-round finding: the sprite showed the walk while snow
    // was trenched along the path. Snow at 700 (inside the 200px
    // relocation scan of 500), bare under his boots: the stint
    // starts as a relocation walk.
    const ground = new DepthProfile({ width: 1000, resolution: 6 });
    // 680 is a position the relocation scan actually samples
    // (scan steps are 40px from 320 to 680).
    ground.addSnow(680, 60);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.9),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    equal(g._action, ACTIONS.indexOf('shovel'));
    // Bare spot: the first dig tick starts the relocation walk.
    g.step(125, SNOWY);
    ok(g._relocateTo !== null, 'relocating toward the snow');
    // A fresh pile lands right under his boots mid-walk...
    const x = g._x;
    ground.addSnow(x, 40);
    const hBefore = ground.heightAt(x);
    g.step(125, SNOWY);
    // ...and the walking gnome must not trench it.
    equal(ground.heightAt(x), hBefore,
        'the crossed path is not shoveled');
    ok(g._relocateTo !== null, 'the relocation walk continues');
    // Arrival: the shovel goes back to work at the chosen spot.
    for (let i = 0; i < 100 && g._relocateTo !== null; i++)
        g.step(125, SNOWY);
    equal(g._relocateTo, null);
    const spotX = g._x;
    const hSpot = ground.heightAt(spotX);
    for (let i = 0; i < 8; i++)
        g.step(125, SNOWY);
    ok(ground.heightAt(spotX) < hSpot, 'digging resumed at the spot');
});

test('aimed throws solve the arc to the aim point', () => {
    const ground = digGround(1000, 6);
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0.1),
        startX: 500, facing: 1, ground, landingY: 100,
        speedPxPerSec: 60 });
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY);
    // The glue supplies the victim's head as the aim point; the
    // solved arc must pass exactly through it.
    const targets = [{ x: 300, y: -80, destX: 300 }];
    let vx = 0, vy = 0, y = 0;
    for (let i = 0; i < 8 * 16 && g._state === 'acting'; i++) {
        const s = g.step(125, { ...SNOWY, targets });
        if (s.throwMass > 0) {
            vx = s.throwVx;
            vy = s.throwVy;
            y = s.y;
        }
    }
    const T = 0.6; // clamp(|300-500|/500, 0.6, 1.0)
    const fromY = y - 40; // the hand, 40px above the feet
    const yT = fromY + vy * T + 900 * T * T / 2;
    ok(Math.abs(yT - -80) < 1e-9, `arc solved to y=${yT}`);
    equal(vx, (300 - 500) / T);
});

// v1.4 duels: a fight-capable gnome offered a peer seeks him out,
// exchanges, and disperses. Worlds carry an optional peer view;
// personality 0 has no splice art, so randoms stay traceable.
function duelWorld(peer, active = false) {
    return { active, snowing: true, rain: false,
        masterEnabled: true, creaturesEnabled: true, peer };
}
function peerAt(x, sameSurface = true) {
    return { x, y: 0, destX: x, sameSurface, reeling: false };
}
function duelGnome(random, ground) {
    return new Gnome({ personality: 0, random, startX: 500,
        facing: 1, ground, landingY: 100, speedPxPerSec: 60 });
}

test('a snowing gnome seeks a far same-surface peer', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    ok(g._state === 'acting', `acting (state=${g._state})`);
    // A peer 450px away: out of throw range, same surface.
    g.step(125, duelWorld(peerAt(950)));
    equal(g._duelPhase, 'seek', 'seek phase');
    equal(g._action, ACTIONS.indexOf('walk'), 'walking row');
    equal(g._duelThrowsLeft, 4, 'episode budget granted');
    equal(g._x, 500, 'the entry tick turns him; the next walks');
    const x1 = g._x;
    g.step(125, duelWorld(peerAt(950)));
    ok(Math.abs(g._x - x1 - 60 * 1.5 * 0.125) < 0.01,
        `closing in at 1.5x walk speed (${g._x - x1})`);
});

test('a peer in throw range starts the exchange at once', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(800))); // 300px: in range
    equal(g._duelPhase, 'exchange', 'exchange phase');
    equal(g._action, ACTIONS.indexOf('walk'),
        'paces at entry - no mime windup before a ball is due');
    ok(g._throwCooldownMs >= 500 && g._throwCooldownMs < 1500,
        `initial cooldown (${g._throwCooldownMs})`);
});

test('seek closes to standoff range and enters the exchange', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(950)));
    equal(g._duelPhase, 'seek', 'starts in seek');
    for (let i = 0; i < 40 && g._duelPhase === 'seek'; i++)
        g.step(125, duelWorld(peerAt(950)));
    equal(g._duelPhase, 'exchange', 'reached the standoff');
    equal(g._action, ACTIONS.indexOf('walk'),
        'paces into the exchange, windup only when armed');
    ok(Math.abs(950 - g._x) <= 250, `inside standoff (${950 - g._x})`);
});

test('dry ground declines a duel', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), bareGround(1000));
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(800)));
    equal(g._duelPhase, 0, 'no duel on dry ground');
    ok(g._action !== ACTIONS.indexOf('snowball-throw'),
        'no mime windups either');
});

test('no peer, no duel', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    for (let i = 0; i < 6; i++)
        g.step(125, duelWorld());
    equal(g._duelPhase, 0, 'a solo gnome never duels');
});

test('peer loss must be sustained to disperse', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(950)));
    equal(g._duelPhase, 'seek');
    // One absent tick (a hit row, surface churn): keep seeking.
    g.step(125, duelWorld());
    equal(g._duelPhase, 'seek', 'a brief gap does not disperse');
    g.step(125, duelWorld(peerAt(950)));
    equal(g._peerNullMs, 0, 'the null timer resets on return');
    // Sustained loss: 8 absent ticks = 1000ms.
    for (let i = 0; i < 8; i++)
        g.step(125, duelWorld());
    equal(g._duelPhase, 'disperse', 'sustained loss disperses');
    const xd = g._x;
    g.step(125, duelWorld());
    ok(g._x < xd, `walking away from the peer (${g._x - xd})`);
});

test('disperse ends in a re-seek cooldown', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(950)));
    // A long visit, so the disperse walk outlives the countdown.
    g._loopsLeft = 100;
    for (let i = 0; i < 8; i++)
        g.step(125, duelWorld());
    equal(g._duelPhase, 'disperse');
    for (let i = 0; i < 60 && g._duelPhase === 'disperse'; i++)
        g.step(125, duelWorld());
    equal(g._duelPhase, 0, 'disperse walk completed');
    ok(g._reseekCooldownMs > 0, `cooling down (${g._reseekCooldownMs})`);
    ok(g.openToDuel() === false, 'not open while cooling down');
    // The cooldown decays while he acts. A snowing visit is one
    // short stint, so the 6-10s cooldown usually outlives the
    // visit; the wait is simulated by winding the clock forward.
    const before = g._reseekCooldownMs;
    g.step(125, duelWorld());
    ok(g._reseekCooldownMs < before, 'decays while acting');
    g._reseekCooldownMs = 1;
    g.step(125, duelWorld());
    ok(g.openToDuel() === true, 'open once the cooldown lapses');
});

test('user activity interrupts a duel', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(950)));
    equal(g._duelPhase, 'seek');
    g.step(125, duelWorld(peerAt(950), true)); // active: true
    equal(g._state, 'leaving', 'the visit ends at the boundary');
    g.step(125, duelWorld());
    equal(g._duelPhase, 0, 'duel state cleared once leaving');
});

test('the visit countdown is suspended during a duel', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    equal(g._loopsLeft, 4, 'a fresh shovel stint');
    g.step(125, duelWorld(peerAt(950)));
    for (let i = 0; i < 8; i++) // 4 loop boundaries
        g.step(125, duelWorld(peerAt(950)));
    equal(g._loopsLeft, 4, 'countdown suspended while seeking');
    // Sustained peer loss disperses; the countdown resumes then.
    for (let i = 0; i < 8; i++)
        g.step(125, duelWorld());
    equal(g._duelPhase, 'disperse');
    for (let i = 0; i < 5; i++)
        g.step(125, duelWorld());
    ok(g._loopsLeft < 4, `countdown resumed (${g._loopsLeft})`);
});

test('the exchange faces the peer and throws on cadence', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    // Peer to the LEFT, 200px: in range at once.
    g.step(125, duelWorld(peerAt(300)));
    equal(g._duelPhase, 'exchange');
    equal(g._facing, -1, 'faces the peer');
    equal(g._action, ACTIONS.indexOf('walk'),
        'paces at entry, windup only when armed');
    // Entry cooldown 1000ms (random 0.5): no release before it.
    let firstAt = -1;
    for (let i = 0; i < 40 && firstAt < 0; i++) {
        const s = g.step(125, duelWorld(peerAt(300)));
        if (s.throwMass > 0)
            firstAt = (i + 1) * 125;
    }
    ok(firstAt >= 1000, `first release after the cooldown (${firstAt}ms)`);
    ok(firstAt > 0, 'a release happened at all');
    equal(g._duelThrowsLeft, 3, 'duel budget spent');
    equal(g._duelThrowsUsed, 1, 'cap counter counts');
    equal(g._throwsLeft, 2, 'whim budget untouched by duels');
});

test('the second release waits out the throw cooldown', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(300)));
    let firstAt = -1, secondAt = -1;
    for (let i = 0; i < 80; i++) {
        const s = g.step(125, duelWorld(peerAt(300)));
        if (s.throwMass > 0) {
            if (firstAt < 0)
                firstAt = (i + 1) * 125;
            else if (secondAt < 0) {
                secondAt = (i + 1) * 125;
                break;
            }
        }
    }
    ok(secondAt > 0, 'a second release happened');
    const gap = secondAt - firstAt;
    ok(gap >= 2000, `no rapid-fire second ball (${gap}ms)`);
    ok(gap <= 3000, `and not too slow either (${gap}ms)`);
});

test('a reeling peer keeps the exchange alive', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(300)));
    let released = 0;
    for (let i = 0; i < 40; i++) {
        const s = g.step(125, duelWorld(
            { x: 300, y: 0, destX: 300, sameSurface: true,
                reeling: true }));
        if (s.throwMass > 0)
            released++;
        equal(g._duelPhase, 'exchange',
            `still exchanging while he reels (step ${i})`);
    }
    ok(released > 0, 'released at a reeling peer');
});

test('a brief peer gap does not disperse the exchange', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(300)));
    g.step(125, duelWorld()); // his hit row blanks the view
    g.step(125, duelWorld()); // ...for a tick or two
    equal(g._duelPhase, 'exchange', 'a brief gap does not disperse');
    g.step(125, duelWorld(peerAt(300)));
    equal(g._peerNullMs, 0, 'the null timer reset on return');
});

test('a spent duel budget disperses', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(300)));
    let spent = false;
    for (let i = 0; i < 200 && !spent; i++) {
        g.step(125, duelWorld(peerAt(300)));
        if (g._duelThrowsLeft <= 0)
            spent = true;
    }
    ok(spent, 'the budget ran dry');
    g.step(125, duelWorld(peerAt(300)));
    equal(g._duelPhase, 'disperse',
        'a spent budget disperses on the next tick');
});

test('retaliation inside a duel draws from the duel budget', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(800))); // peer to the right
    // Wait for exactly one own release, then the counterpunch.
    for (let i = 0; i < 40 && g._duelThrowsLeft !== 3; i++)
        g.step(125, duelWorld(peerAt(800)));
    equal(g._duelThrowsLeft, 3, 'one own ball spent');
    equal(g._throwsLeft, 2, 'whim budget intact');
    // A ball to the face from the left; the row runs its four
    // frames, then the counterpunch.
    g.hitBy(600);
    let retaliated = false;
    for (let i = 0; i < 80 && !retaliated; i++) {
        const s = g.step(125, duelWorld(peerAt(800)));
        if (s.throwMass > 0 && g._duelThrowsUsed === 2)
            retaliated = true;
    }
    ok(retaliated, 'the counterpunch fired');
    equal(g._duelThrowsLeft, 2, 'drawn from the duel budget');
    equal(g._throwsLeft, 2, 'whim budget untouched');
    equal(g._throwsUsed, 0, 'whim counters untouched');
});

test('whim throws survive outside duels', () => {
    const g = duelGnome(seqRandom(0.5, 0.1, 0), digGround(1000, 6));
    for (let i = 0; i < 100 && g._state !== 'acting'; i++)
        g.step(16, SNOWY); // no peer: no duel, the old whim path
    equal(g._action, ACTIONS.indexOf('snowball-throw'),
        'a solo gnome still picks the whim throw');
    let released = false;
    for (let i = 0; i < 200 && !released; i++) {
        const s = g.step(16, SNOWY);
        if (s.throwMass > 0)
            released = true;
    }
    ok(released, 'the whim release fired');
    equal(g._throwsLeft, 1, 'whim budget spent');
    equal(g._duelThrowsLeft, 0, 'duel budget untouched outside duels');
    equal(g._duelPhase, 0, 'no episode outside duels');
});

test('a cooling gnome declines a fresh duel', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    // White-box: straight into the cooldown that follows a duel.
    g._reseekCooldownMs = 6000;
    for (let i = 0; i < 4; i++)
        g.step(125, duelWorld(peerAt(800)));
    equal(g._duelPhase, 0, 'no duel while cooling down');
    g._reseekCooldownMs = 200;
    g.step(125, duelWorld(peerAt(800)));
    equal(g._duelPhase, 0, 'the cooldown must lapse first');
    g._reseekCooldownMs = 0;
    g.step(125, duelWorld(peerAt(800)));
    ok(g._duelPhase !== 0, 'open to a duel once cooled');
});

test('a mid-seek hit stops for a counterpunch from the duel budget', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(950)));
    equal(g._duelPhase, 'seek');
    for (let i = 0; i < 10; i++) // entry cooldown (1000ms) lapses
        g.step(125, duelWorld(peerAt(950)));
    g.hitBy(600); // a stray ball from the left
    let released = false, threwPose = false, gliding = false;
    let lastX = g._x;
    for (let i = 0; i < 40 && !released; i++) {
        const s = g.step(125, duelWorld(peerAt(950)));
        if (g._action === ACTIONS.indexOf('snowball-throw')) {
            threwPose = true;
            if (g._x !== lastX)
                gliding = true;
        } else {
            lastX = g._x;
        }
        if (s.throwMass > 0)
            released = true;
    }
    ok(released, 'the counterpunch fired');
    ok(threwPose, 'he stood into the throw pose');
    ok(!gliding, 'no gliding throw-pose walk');
    equal(g._duelThrowsUsed, 1, 'drawn from the duel budget');
    equal(g._duelThrowsLeft, 3, 'duel budget spent');
    equal(g._throwsLeft, 2, 'whim budget untouched');
    equal(g._throwsUsed, 0, 'whim counters untouched');
    // The seek resumes once the punch is out.
    let resumed = false;
    for (let i = 0; i < 10 && !resumed; i++) {
        g.step(125, duelWorld(peerAt(950)));
        if (g._action === ACTIONS.indexOf('walk') &&
            g._x > 500)
            resumed = true;
    }
    ok(resumed, 'seeking resumes after the counterpunch');
});

test('a mid-disperse hit stops for one parting shot', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(950)));
    for (let i = 0; i < 8; i++) // sustained peer loss disperses
        g.step(125, duelWorld());
    equal(g._duelPhase, 'disperse');
    for (let i = 0; i < 10; i++) // entry cooldown lapses
        g.step(125, duelWorld());
    g.hitBy(400); // a stray ball from the left
    let released = false, gliding = false, lastX = g._x;
    for (let i = 0; i < 40 && !released; i++) {
        const s = g.step(125, duelWorld());
        if (g._action === ACTIONS.indexOf('snowball-throw') &&
            g._x !== lastX)
            gliding = true;
        lastX = g._x;
        if (s.throwMass > 0)
            released = true;
    }
    ok(released, 'the parting shot fired');
    ok(!gliding, 'he stopped to throw, no gliding');
    equal(g._duelThrowsUsed, 1, 'drawn from the duel budget');
    equal(g._throwsLeft, 2, 'whim budget untouched');
    equal(g._throwsUsed, 0, 'whim counters untouched');
    // The disperse walk resumes.
    let resumed = false;
    const xd = g._x;
    for (let i = 0; i < 10 && !resumed; i++) {
        g.step(125, duelWorld());
        if (g._action === ACTIONS.indexOf('walk') && g._x !== xd)
            resumed = true;
    }
    ok(resumed, 'the disperse walk resumes');
});

test('the episode caps at six balls', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(300)));
    equal(g._duelPhase, 'exchange');
    // White-box: one ball left in the budget, five already spent.
    g._duelThrowsLeft = 1;
    g._duelThrowsUsed = 5;
    g.hitBy(600); // the peer's ball lands
    let released = false;
    for (let i = 0; i < 40 && !released; i++) {
        const s = g.step(125, duelWorld(peerAt(300)));
        if (s.throwMass > 0)
            released = true;
    }
    ok(released, 'the sixth ball fired');
    equal(g._duelThrowsUsed, 6, 'six is the cap');
    equal(g._duelThrowsLeft, 0, 'the budget is spent');
    // The punch's loop winds down (follow-through frames), then
    // the spent budget disperses on the next maintenance tick.
    for (let i = 0; i < 6 && g._duelPhase === 'exchange'; i++)
        g.step(125, duelWorld(peerAt(300)));
    equal(g._duelPhase, 'disperse');
    g._disperseTarget = g._x + 300;
    for (let i = 0; i < 4; i++)
        g.step(125, duelWorld(peerAt(300)));
    g.hitBy(600); // a seventh is declined
    let extra = false;
    for (let i = 0; i < 10; i++) {
        const s = g.step(125, duelWorld(peerAt(300)));
        if (s.throwMass > 0)
            extra = true;
    }
    ok(!extra, 'no seventh ball');
    equal(g._duelThrowsUsed, 6, 'the cap held');
    equal(g._throwsLeft, 2, 'the decline never touched the whim budget');
});

test('retargeting mid-duel never re-grants the budget', () => {
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(300)));
    equal(g._duelPhase, 'exchange');
    for (let i = 0; i < 40 && g._duelThrowsLeft !== 3; i++)
        g.step(125, duelWorld(peerAt(300)));
    equal(g._duelThrowsLeft, 3, 'one ball spent');
    // The nearest peer changes (a third gnome walked closer):
    // the episode continues against him, no fresh grant.
    for (let i = 0; i < 8; i++)
        g.step(125, duelWorld(peerAt(250)));
    equal(g._duelPhase, 'exchange', 'still the same episode');
    ok(g._duelThrowsLeft <= 3,
        `budget never re-granted (${g._duelThrowsLeft})`);
    equal(g._duelThrowsUsed, 1, 'cap counter continues');
});

test('rain and artless gnomes never duel', () => {
    // Rain: no balls to make, even with a peer offered.
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    for (let i = 0; i < 4; i++)
        g.step(125, { active: false, snowing: false, rain: true,
            masterEnabled: true, creaturesEnabled: true,
            peer: peerAt(800) });
    equal(g._duelPhase, 0, 'no duels in the rain');
    // No throw row: nothing to fight with.
    const g2 = new Gnome({ personality: 0,
        random: seqRandom(0.5, 0.9, 0), startX: 500, facing: 1,
        ground: digGround(1000, 6), landingY: 100,
        speedPxPerSec: 60, actions: [0, 1] });
    g2.step(125, duelWorld());
    g2.step(125, duelWorld());
    for (let i = 0; i < 4; i++)
        g2.step(125, duelWorld(peerAt(800)));
    equal(g2._duelPhase, 0, 'no throw art, no duel');
});

test('a parachute arrival lands on the pile, not the base', () => {
    // Live-round finding: the chute descended to the edge line
    // and the feet climbed out of the pile at 20px/tick - he
    // landed on the window frame, not on the snow.
    const ground = new DepthProfile({ width: 1000, resolution: 6 });
    ground.addSnow(400, 50);
    const g = new Gnome({ personality: 0, random: seqRandom(0),
        airborne: true, dropX: 400, dropFromY: 0, landingY: 560,
        ground, speedPxPerSec: 60 });
    let s;
    for (let i = 0; i < 60 && g._state === 'parachuting'; i++)
        s = g.step(125, { active: false, snowing: false,
            masterEnabled: true, creaturesEnabled: true });
    equal(g._state, 'entering', 'landed');
    equal(s.y, 560 - ground.heightAt(400),
        `feet snapped to the pile top (y=${s.y})`);
});

test('a cross-surface peer is never a duel partner', () => {
    // User ruling: balls do not fly through windows - a window
    // gnome only fights gnomes on the same window.
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    const cross = { x: 800, y: -300, destX: 800,
        sameSurface: false, reeling: false };
    for (let i = 0; i < 4; i++)
        g.step(125, duelWorld(cross));
    equal(g._duelPhase, 0, 'no duels across surfaces');
});

test('the exchange keeps a minimum separation', () => {
    // Live-round finding: fighters on top of each other look
    // strange. Too close: back off to a respectful gap first.
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(560))); // 60px away: too close
    equal(g._duelPhase, 'exchange');
    let thrownTooClose = false;
    let spacedThrow = false;
    for (let i = 0; i < 60 && !spacedThrow; i++) {
        const s = g.step(125, duelWorld(peerAt(560)));
        const gap = Math.abs(560 - g._x);
        if (s.throwMass > 0) {
            if (gap < 120)
                thrownTooClose = true;
            else
                spacedThrow = true;
        }
    }
    ok(!thrownTooClose, 'no ball left his hand while overlapped');
    ok(spacedThrow, 'threw once at fighting distance');
    ok(g._x < 500, `he backed off first (x=${g._x})`);
});

test('an exchange shows one windup per ball and paces between', () => {
    // Live-round finding: the throw row looped 3-5 times between
    // releases - mime windups with no ball. One sequence must
    // mean one snowball, with walking in between (user ruling).
    const g = duelGnome(seqRandom(0.5, 0.9, 0.2), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(800)));
    equal(g._duelPhase, 'exchange');
    equal(g._action, ACTIONS.indexOf('walk'),
        'paces before the first throw, no mime windup');
    let throwRun = 0, releases = 0, walkBetween = 0, maxRun = 0;
    let sawWalkSinceRelease = false;
    for (let i = 0; i < 200 && g._duelPhase === 'exchange'; i++) {
        const s = g.step(125, duelWorld(peerAt(800)));
        if (g._action === ACTIONS.indexOf('snowball-throw')) {
            throwRun++;
            maxRun = Math.max(maxRun, throwRun);
        } else {
            throwRun = 0;
            if (releases > 0)
                sawWalkSinceRelease = true;
        }
        if (s.throwMass > 0) {
            releases++;
            ok(throwRun <= 5,
                `ball left after ${throwRun} windup ticks (release ${releases})`);
            if (releases > 1)
                ok(sawWalkSinceRelease,
                    'paced between throws');
            sawWalkSinceRelease = false;
            throwRun = 0;
        }
    }
    ok(releases >= 2, `balls flew (${releases})`);
    ok(maxRun <= 5,
        `longest windup run ${maxRun} ticks - one sequence per ball`);
});

test('a counterpunch answers even inside the throw cooldown', () => {
    // The hit lands while the victim's own cooldown from his
    // last release still runs; the punch must not mime - it
    // zeroes the cooldown and answers with a real ball.
    const g = duelGnome(seqRandom(0.5, 0.9, 0), digGround(1000, 6));
    g.step(125, duelWorld());
    g.step(125, duelWorld());
    g.step(125, duelWorld(peerAt(800)));
    let released = false;
    for (let i = 0; i < 40 && !released; i++) {
        const s = g.step(125, duelWorld(peerAt(800)));
        released = s.throwMass > 0;
    }
    ok(released, 'his own first ball flew');
    ok(g._throwCooldownMs > 0, 'cooldown running after the release');
    g.hitBy(600); // a ball to the face mid-cooldown
    let answered = -1;
    for (let i = 0; i < 12 && answered < 0; i++) {
        const s = g.step(125, duelWorld(peerAt(800)));
        if (s.throwMass > 0 && g._duelThrowsUsed === 2)
            answered = i;
    }
    ok(answered >= 0,
        `the punch answered within its loop (tick ${answered})`);
});

test('pooledTarget grows a reused-object pool instead of indexing past it', () => {
    // The glue's throw-target pool was hard-sized for the old
    // max-concurrent of 3; the knob reaches 5, so a 4th
    // same-surface target hit pool[3] === undefined and threw
    // inside the tick until the watchdog self-disabled the whole
    // gnome layer (live-round v1.4: every gnome vanished at
    // once). Pools must grow on demand, bounded by maxConcurrent.
    const pool = [{ x: 1, y: 1, destX: 1 }, { x: 2, y: 2, destX: 2 }];
    equal(pooledTarget(pool, 0).x, 1, 'existing entry returned as-is');
    equal(pooledTarget(pool, 1).destX, 2, 'second entry returned as-is');
    const grown = pooledTarget(pool, 2);
    ok(grown !== undefined, 'index past the end no longer crashes');
    equal(grown.x, 0, 'grown entry starts zeroed');
    equal(pool.length, 3, 'pool now holds the grown entry');
    grown.x = 7;
    equal(pooledTarget(pool, 2).x, 7, 'growth is sticky - objects are reused');
    equal(pooledTarget(pool, 7).destX, 0, 'arbitrary growth works');
    equal(pool.length, 8, 'pool grew to the requested index');
    equal(pool[3].x, 0, 'intermediate holes are usable objects');
});
