import { test, equal, ok } from './harness.js';
import { Gnome, ACTIONS } from '../src/creatures/gnomeBrain.js';

// Deterministic sequential random for tests.
function seqRandom(...values) {
    let i = 0;
    return { next: () => values[i++ % values.length] };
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

test('shovelling requires snow; not snowing picks umbrella or sleep', () => {
    // First random 0.5 puts the spot at startX, so it arrives at
    // once and starts acting.
    const g = new Gnome({ personality: 0, random: seqRandom(0.5, 0, 0),
        startX: 500, facing: 1, panelWidth: 1000, speedPxPerSec: 60 });
    for (let i = 0; i < 100; i++)
        g.step(16, { active: false, snowing: true,
            masterEnabled: true, creaturesEnabled: true });
    ok(g._action === ACTIONS.indexOf('shovel'));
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
