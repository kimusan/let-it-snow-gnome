// Structural validation of the packed art files (plan task 4):
// the loader trusts the packer, so the suite pins every packed
// JSON's shape — wrong or stale packs fail here, not on a user's
// desktop. Reads files, so it may import gi://GLib (allowed for
// file-reading tests; everything else stays pure).
import GLib from 'gi://GLib';
import { test, equal, ok } from './harness.js';

function readPack(n) {
    const path = `gnomes/packed/gnome${n}.json`;
    const [okRead, bytes] = GLib.file_get_contents(path);
    ok(okRead, `${path} exists and reads`);
    if (!okRead)
        return null;
    return JSON.parse(new TextDecoder().decode(bytes));
}

function pngSize(n) {
    // PNG IHDR: 8-byte signature, then length/type, then width
    // and height as big-endian u32 at bytes 16..23.
    const [, bytes] = GLib.file_get_contents(`gnomes/packed/gnome${n}.png`);
    const w = (bytes[16] << 24) | (bytes[17] << 16) |
        (bytes[18] << 8) | bytes[19];
    const h = (bytes[20] << 24) | (bytes[21] << 16) |
        (bytes[22] << 8) | bytes[23];
    return { w, h };
}

test('every packed gnome file is structurally valid', () => {
    for (let n = 1; n <= 6; n++) {
        const pk = readPack(n);
        if (!pk)
            continue;
        const rows = pk.rows;
        const frames = pk.frames;
        equal(frames.length, 4 * rows.length, `gnome${n} frame count`);
        // Ascending, sane range, mandatory rows always there.
        ok(rows[0] === 0, `gnome${n} row 0 is the walk row`);
        ok(rows.includes(4), `gnome${n} has the parachute row`);
        ok(rows.includes(5), `gnome${n} has the hang-on row`);
        for (let i = 1; i < rows.length; i++)
            ok(rows[i] > rows[i - 1], `gnome${n} rows ascend`);
        ok(rows.length <= 14, `gnome${n} at most 14 rows`);
        // The delivered art is complete: all v1.4 rows present.
        // A re-delivery that omits a sheet must rerun the packer
        // and land fewer rows deliberately - not silently.
        for (let a = 6; a <= 13; a++)
            ok(rows.includes(a), `gnome${n} has row ${a}`);
        for (const fr of frames) {
            ok(fr.w > 0 && fr.h > 0, `gnome${n} frame ${fr.x},${fr.y}`);
            ok(fr.x + fr.w <= pk.canvas.w, `gnome${n} frame inside canvas`);
            ok(fr.y + fr.h <= pk.canvas.h, `gnome${n} frame inside canvas`);
        }
        // The PNG must match the JSON's canvas: a stale file from
        // an out-of-date pack run must fail here, not crop
        // garbage at runtime.
        const png = pngSize(n);
        equal(png.w, pk.canvas.w, `gnome${n} PNG width matches canvas`);
        equal(png.h, pk.canvas.h, `gnome${n} PNG height matches canvas`);

        // The walk row defines the runtime scale reference; it
        // must have real content, not degenerate 1px frames.
        for (let f = 0; f < 4; f++)
            ok(frames[f].h > 10, `gnome${n} walk frame ${f} has content`);
    }
});

test('hang-on frames are packed at walk scale', () => {
    // The hang-on row of sheet -2 is drawn oversized (measured
    // 1.15x for gnome1); the packer must divide it out. Pinned to
    // the delivered Dec 2026 art - re-measure on re-delivery.
    const pk = readPack(1);
    if (!pk)
        return;
    const row = pk.rows.indexOf(5);
    ok(row >= 0, 'gnome1 has the hang-on row');
    const expect = [[204, 259], [273, 245], [296, 225], [339, 214]];
    for (let f = 0; f < 4; f++) {
        const fr = pk.frames[row * 4 + f];
        equal(fr.w, expect[f][0], `hang-on frame ${f} width`);
        equal(fr.h, expect[f][1], `hang-on frame ${f} height`);
    }
});
