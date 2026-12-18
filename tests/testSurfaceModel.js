import { test, equal, ok } from './harness.js';
import { buildSurfaces, SurfaceRegistry, pausedMonitors, isDesktopLayer, isEligibleWindow, spawnRectsForMonitors } from '../src/weather/surfaceModel.js';

test('isEligibleWindow accepts normal and non-transient modal windows', () => {
    // Meta.WindowType numbers (pure module, no gi import): NORMAL=0,
    // MODAL_DIALOG=4.
    equal(isEligibleWindow({ type: 0, transient: false, minimized: false }), true,
        'normal toplevel accepted');
    equal(isEligibleWindow({ type: 4, transient: false, minimized: false }), true,
        'non-transient modal toplevel accepted (prefs dialog case)');
    equal(isEligibleWindow({ type: 4, transient: true, minimized: false }), false,
        'transient modal dialog rejected');
    equal(isEligibleWindow({ type: 3, transient: false, minimized: false }), false,
        'plain dialog rejected');
    equal(isEligibleWindow({ type: 0, transient: true, minimized: false }), false,
        'transient normal window rejected');
    equal(isEligibleWindow({ type: 0, transient: false, minimized: true }), false,
        'minimized window rejected');
});

test('isDesktopLayer detects DING windows on Wayland and X11', () => {
    // X11: DING sticks its maximized desktop window to all workspaces.
    ok(isDesktopLayer({ maximized: true, onAllWorkspaces: true, appId: '' }),
        'maximized sticky window is desktop-layer');
    // Wayland: stick() is X11-only; DING only maximizes, but its
    // application id (com.rastersoft.ding / dingtest) gives it away.
    ok(isDesktopLayer({ maximized: true, onAllWorkspaces: false, appId: 'com.rastersoft.ding' }),
        'DING app id marks the desktop window on Wayland');
    ok(isDesktopLayer({ maximized: true, onAllWorkspaces: false, appId: 'com.rastersoft.dingtest' }),
        'DING test-mode app id also detected');
    // Negative cases: real windows must never match.
    ok(!isDesktopLayer({ maximized: true, onAllWorkspaces: false, appId: 'org.gnome.Nautilus' }),
        'an ordinary maximized app is not desktop-layer');
    ok(!isDesktopLayer({ maximized: false, onAllWorkspaces: true, appId: 'com.rastersoft.ding' }),
        'a non-maximized sticky window is not desktop-layer');
    ok(!isDesktopLayer({ maximized: false, onAllWorkspaces: false, appId: '' }),
        'plain window is not desktop-layer');
});

test('covered segments are reported in local coordinates', () => {
    const rects = [
        { id: 'a', kind: 'window', x: 100, y: 100, w: 500, h: 400, maximized: false, monitor: 0 },
        { id: 'b', kind: 'window', x: 200, y: 50, w: 200, h: 300, maximized: false, monitor: 0 },
    ];
    const a = buildSurfaces(rects).find(s => s.id === 'a');
    equal(a.exposed, true, 'partially covered edge still exposed');
    equal(a.covered.length, 1, 'one covered segment');
    equal(a.covered[0][0], 100, 'segment starts at local 100 (200 - 100)');
    equal(a.covered[0][1], 300, 'segment ends at local 300 (400 - 100)');
});

test('fully covered surfaces report the whole width covered', () => {
    const rects = [
        { id: 'a', kind: 'window', x: 100, y: 100, w: 500, h: 400, maximized: false, monitor: 0 },
        { id: 'm', kind: 'window', x: 0, y: 0, w: 1920, h: 1080, maximized: true, monitor: 0 },
    ];
    const a = buildSurfaces(rects).find(s => s.id === 'a');
    equal(a.exposed, false, 'fully covered');
    equal(a.covered.length, 1, 'one segment');
    equal(a.covered[0][0], 0, 'covers from the left edge');
    equal(a.covered[0][1], 500, 'covers to the right edge');
});

test('maximized windows are not surfaces', () => {
    const rects = [
        { id: 'a', kind: 'window', x: 0, y: 0, w: 500, h: 500, maximized: true, monitor: 0 },
    ];
    equal(buildSurfaces(rects).length, 0, 'no surface for maximized window');
});

test('maximized windows still occlude others', () => {
    const rects = [
        { id: 'a', kind: 'window', x: 100, y: 100, w: 400, h: 400, maximized: false, monitor: 0 },
        { id: 'm', kind: 'window', x: 0, y: 0, w: 800, h: 600, maximized: true, monitor: 0 },
    ];
    const surfaces = buildSurfaces(rects);
    equal(surfaces.length, 1, 'only the normal window became a surface');
    equal(surfaces[0].id, 'a', 'surface is window a');
    equal(surfaces[0].exposed, false, 'a is fully hidden behind the maximized window');
});

test('fully hidden top edges are not exposed', () => {
    const rects = [
        { id: 'a', kind: 'window', x: 0, y: 0, w: 500, h: 500, maximized: false, monitor: 0 },
        { id: 'b', kind: 'window', x: -10, y: -10, w: 520, h: 300, maximized: false, monitor: 0 },
        { id: 'c', kind: 'window', x: 600, y: 100, w: 200, h: 200, maximized: false, monitor: 0 },
    ];
    const surfaces = buildSurfaces(rects);
    const a = surfaces.find(s => s.id === 'a');
    const c = surfaces.find(s => s.id === 'c');
    equal(a.exposed, false, 'a is fully covered by b');
    equal(c.exposed, true, 'non-overlapping c is exposed');
});

test('partial exposure marks surface exposed', () => {
    const rects = [
        { id: 'a', kind: 'window', x: 0, y: 0, w: 500, h: 500, maximized: false, monitor: 0 },
        { id: 'b', kind: 'window', x: 100, y: -10, w: 300, h: 300, maximized: false, monitor: 0 },
    ];
    const surfaces = buildSurfaces(rects);
    const a = surfaces.find(s => s.id === 'a');
    equal(a.exposed, true, 'half-covered edge still counts as exposed (coarse v1)');
});

test('registry diff', () => {
    const registry = new SurfaceRegistry();
    const a = { id: 'a', kind: 'window', x: 0, y: 0, w: 500, h: 500, maximized: false, monitor: 0 };
    const c = { id: 'c', kind: 'window', x: 600, y: 100, w: 200, h: 200, maximized: false, monitor: 0 };

    const diff1 = registry.update([a, c]);
    equal(diff1.added.map(s => s.id).sort().join(','), 'a,c', 'first update adds both');
    equal(diff1.removed.length, 0, 'nothing removed on first update');

    const b = { id: 'b', kind: 'window', x: 0, y: 0, w: 300, h: 300, maximized: false, monitor: 0 };
    const diff2 = registry.update([b, c]);
    equal(diff2.added.map(s => s.id).join(','), 'b', 'second update adds b');
    equal(diff2.removed.map(s => s.id).join(','), 'a', 'second update removes a');
    equal(diff2.all.map(s => s.id).sort().join(','), 'b,c', 'registry holds b and c');
});

test('kind passes through', () => {
    const rects = [
        { id: 'd', kind: 'dock', x: 0, y: 1010, w: 1920, h: 70, maximized: false, monitor: 0 },
        { id: 'i', kind: 'icon', x: 40, y: 900, w: 64, h: 64, maximized: false, monitor: 0 },
        { id: 'w', kind: 'window', x: 100, y: 100, w: 400, h: 400, maximized: false, monitor: 0 },
    ];
    const surfaces = buildSurfaces(rects);
    equal(surfaces.find(s => s.id === 'd').kind, 'dock', 'dock kind preserved');
    equal(surfaces.find(s => s.id === 'i').kind, 'icon', 'icon kind preserved');
    equal(surfaces.find(s => s.id === 'w').kind, 'window', 'window kind preserved');
});

test('desktop-layer windows do not trigger pause', () => {
    // DING-style desktop clients are NORMAL windows forced to maximize
    // and stuck to all workspaces; they must never pause the weather.
    const rects = [
        { id: 'desktop', kind: 'window', x: 0, y: 0, w: 1920, h: 1080, maximized: true, desktop: true, monitor: 0 },
        { id: 'app', kind: 'window', x: 0, y: 27, w: 1920, h: 1053, maximized: true, desktop: false, monitor: 0 },
    ];
    const paused = pausedMonitors(rects, 'per-monitor', 1);
    equal(paused[0], true, 'the real maximized window still pauses');
    const onlyDesktop = [rects[0]];
    const paused2 = pausedMonitors(onlyDesktop, 'per-monitor', 1);
    equal(paused2[0], false, 'a lone desktop window does not pause');
});

test('pausedMonitors covers global and never modes', () => {
    const rects = [
        { id: 'desktop', kind: 'window', x: 0, y: 0, w: 1920, h: 1080, maximized: true, desktop: true, monitor: 0 },
        { id: 'app', kind: 'window', x: 0, y: 0, w: 800, h: 600, fullscreen: true, monitor: 0 },
    ];
    equal(pausedMonitors(rects, 'never', 2).every(p => !p), true, 'never mode pauses nothing');
    equal(pausedMonitors(rects, 'global', 2).every(p => p), true, 'global mode pauses everything');
    const perMonitor = pausedMonitors(rects, 'per-monitor', 2);
    equal(perMonitor[0], true, 'per-monitor pauses monitor 0');
    equal(perMonitor[1], false, 'per-monitor leaves monitor 1 running');
});

test('spawnRectsForMonitors maps each monitor to a full-bleed rect', () => {
    const rects = spawnRectsForMonitors([
        { x: 0, y: 0, width: 1920, height: 1080 },
        { x: 1920, y: 0, width: 1280, height: 1024 },
    ]);
    equal(rects.length, 2, 'one rect per monitor');
    equal(rects[0].monitor, 0, 'first rect is monitor 0');
    equal(rects[1].monitor, 1, 'second rect is monitor 1');
    equal(rects[1].x, 1920, 'x follows the monitor');
    equal(rects[1].w, 1280, 'w follows the monitor');
    equal(rects[1].h, 1024, 'h follows the monitor');
    equal(rects[0].y, 0, 'y follows the monitor');
    equal(spawnRectsForMonitors([]).length, 0, 'no monitors, no rects');
});
