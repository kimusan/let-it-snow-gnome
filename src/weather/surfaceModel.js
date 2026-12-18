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
            // Top-edge segments hidden behind windows stacked above,
            // in surface-local x coordinates: pile snow there must be
            // scraped off, since the overlay draws above all windows.
            covered: covered.map(([lo, hi]) => [lo - r.x, hi - r.x]),
            monitor: r.monitor,
        });
    }
    return surfaces;
}

/**
 * Window eligibility for snow surfaces. Accepts NORMAL toplevels and
 * MODAL_DIALOG windows that are genuine toplevels (no transient
 * parent, not minimized) - mutter classifies e.g. the extension-prefs
 * Adw.PreferencesWindow as MODAL_DIALOG even though it is a real
 * desktop window. Type numbers are Meta.WindowType values; the pure
 * module cannot import gi.
 */
export function isEligibleWindow({ type, transient, minimized }) {
    if (minimized)
        return false;
    if (transient)
        return false;
    return type === 0 || type === 4;
}

/**
 * Desktop-layer client discriminator. DING's desktop-icons window is a
 * NORMAL window forced to maximize; on X11 it is also stuck to all
 * workspaces, but on Wayland DING only maximizes it, so the app id
 * (com.rastersoft.ding / com.rastersoft.dingtest) is the reliable
 * marker there. Such windows never pause the weather and never become
 * snow surfaces: the desktop is the stage, not a window.
 */
export function isDesktopLayer({ maximized, onAllWorkspaces, appId }) {
    if (!maximized)
        return false;
    return !!onAllWorkspaces ||
        (typeof appId === 'string' && appId.startsWith('com.rastersoft.ding'));
}

/**
 * Pure pause decision: which monitors' weather pauses given the window
 * rects and the fullscreen-pause mode. Fullscreen and maximized windows
 * pause; desktop-layer clients (maximized AND stuck to all workspaces,
 * like DING's desktop-icons window) never do - the desktop is the
 * stage, not a window.
 */
export function pausedMonitors(rects, mode, monitorCount) {
    const paused = new Array(monitorCount).fill(false);
    if (mode === 'never')
        return paused;
    const blocking = new Set();
    let any = false;
    for (const r of rects) {
        if (r.kind !== 'window' || r.desktop)
            continue;
        if (!r.fullscreen && !r.maximized)
            continue;
        any = true;
        blocking.add(r.monitor);
    }
    for (let i = 0; i < monitorCount; i++)
        paused[i] = mode === 'global' ? any : blocking.has(i);
    return paused;
}

/**
 * One full-bleed spawn rect per monitor. The monitor list comes from
 * Main.layoutManager at enable time and again on every hotplug
 * (monitors-changed); indices are positions in that list, matching
 * the pause logic in pausedMonitors.
 */
export function spawnRectsForMonitors(monitors) {
    return monitors.map((m, i) => ({
        x: m.x,
        y: m.y,
        w: m.width,
        h: m.height,
        monitor: i,
    }));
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
