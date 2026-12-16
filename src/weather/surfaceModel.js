// Pure module: no gi:// imports, runs under plain gjs.

/**
 * Turns ordered owner rects (bottom-to-top stacking; the caller is
 * responsible for the order) into accumulation surfaces. Only exposed
 * top edges accumulate; a maximized window is never a surface itself but
 * still occludes windows below it. Coarse v1 rule: a surface is exposed
 * when any part of its top edge is visible.
 */
export function buildSurfaces(rects) {
    const surfaces = [];
    for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (r.maximized)
            continue;

        // Collect the top-edge segments covered by rects stacked above.
        const covered = [];
        for (let j = i + 1; j < rects.length; j++) {
            const o = rects[j];
            if (r.y < o.y || r.y >= o.y + o.h)
                continue; // o's band does not include r's top edge
            const lo = Math.max(r.x, o.x);
            const hi = Math.min(r.x + r.w, o.x + o.w);
            if (lo < hi)
                covered.push([lo, hi]);
        }

        let exposed = true;
        if (covered.length > 0) {
            covered.sort((a, b) => a[0] - b[0]);
            let reach = r.x;
            for (const [lo, hi] of covered) {
                if (lo > reach)
                    break; // gap found: part of the edge is visible
                if (hi > reach)
                    reach = hi;
            }
            exposed = reach < r.x + r.w;
        }

        surfaces.push({
            id: r.id,
            kind: r.kind,
            x: r.x,
            y: r.y,
            w: r.w,
            h: r.h,
            exposed,
            monitor: r.monitor,
        });
    }
    return surfaces;
}

/**
 * Keeps the current surface set and diffs it against new input so the
 * controller can create/destroy per-surface profiles without touching
 * unchanged ones.
 */
export class SurfaceRegistry {
    constructor() {
        this._byId = new Map();
    }

    update(rects) {
        const next = new Map();
        for (const s of buildSurfaces(rects))
            next.set(s.id, s);

        const added = [];
        const removed = [];
        for (const [id, s] of next) {
            if (!this._byId.has(id))
                added.push(s);
        }
        for (const id of this._byId.keys()) {
            if (!next.has(id))
                removed.push(this._byId.get(id));
        }

        this._byId = next;
        return { added, removed, all: [...next.values()] };
    }

    get(id) {
        return this._byId.get(id);
    }
}
