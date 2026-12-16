import { test, equal, ok } from './harness.js';
import { buildSurfaces, SurfaceRegistry } from '../src/weather/surfaceModel.js';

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
