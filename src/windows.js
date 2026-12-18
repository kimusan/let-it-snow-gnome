import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { isDesktopLayer, isEligibleWindow } from './weather/surfaceModel.js';

/**
 * Tracks real window and dock geometry and turns it into plain surface
 * rects for the pure modules. Re-reads geometry every sample() call
 * (Wayland move events are bursty and position-changed signals do not
 * fire per-frame during interactive moves, so polling is the reliable
 * source); stacking order comes from sort_windows_by_stacking.
 *
 * The top panel is deliberately never emitted, and maximized/fullscreen
 * windows are skipped as surfaces but still occlude.
 *
 * Velocity: computed from consecutive samples; a window that moved
 * farther than its monitor's width in one sample is treated as a
 * teleport (velocity zero) rather than a supersonic fling.
 */
export class WindowTracker {
    constructor({ onSurfacesChanged, onSurfaceRemoved } = {}) {
        this._onSurfacesChanged = onSurfacesChanged || (() => {});
        this._onSurfaceRemoved = onSurfaceRemoved || (() => {});
        this._lastPositions = new Map(); // id -> {x, y, t}
        this._velocities = new Map(); // id -> {vx, vy, speed}
        this._started = false;
        this._lastOverviewVisible = false;
        this._loggedWindowIds = new Set();
        this._loggedRejectedIds = new Set();
        this._loggedInvalidIds = new Set();
    }

    start() {
        this._started = true;
    }

    stop() {
        this._started = false;
        this._lastPositions.clear();
        this._velocities.clear();
    }

    _dockRect() {
        // Ubuntu Dock (dash-to-dock): Main.overview.dash is the dock
        // actor; it stays visible outside the overview on Ubuntu.
        try {
            const dash = Main.overview.dash;
            if (dash && dash.get_stage() && dash.visible) {
                const [x, y] = dash.get_transformed_position();
                const [w, h] = dash.get_transformed_size();
                if (w > 0 && h > 0 && y > 0)
                    return {
                        id: 'dock',
                        kind: 'dock',
                        x: Math.round(x),
                        y: Math.round(y),
                        w: Math.round(w),
                        h: Math.round(h),
                        maximized: false,
                        monitor: this._monitorIndexAt(x + w / 2, y + h / 2),
                    };
            }
        } catch (e) {
            // dash not reachable (different dock or no dock) - no fallback
            // rect; a wrong rectangle would hold snow in mid-air.
        }
        return null;
    }

    _monitorIndexAt(x, y) {
        const monitors = Main.layoutManager.monitors;
        for (let i = 0; i < monitors.length; i++) {
            const m = monitors[i];
            if (x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height)
                return i;
        }
        return 0;
    }

    _windowRect(win) {
        let x, y, w, h;
        if (Main.overview.visible) {
            // In the overview the shell reparents the real window actor
            // into the preview; transformed geometry is the on-screen
            // thumbnail rect (see docs/superpowers/notes/overview-geometry.md).
            const actor = win.get_compositor_private();
            if (actor) {
                [x, y] = actor.get_transformed_position();
                [w, h] = actor.get_transformed_size();
            } else {
                ({ x, y, width: w, height: h } = win.get_frame_rect());
            }
        } else {
            ({ x, y, width: w, height: h } = win.get_frame_rect());
        }
        // Wayland windows report NaN (DING at login) or 0x0 (mid-map)
        // frame rects for a few samples; such geometry must never
        // become a surface.
        if (!Number.isFinite(x) || !Number.isFinite(y) ||
            !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
            if (!this._loggedInvalidIds.has(win.get_id())) {
                this._loggedInvalidIds.add(win.get_id());
                console.log(`[let-it-snow] window skipped, invalid geometry: ${this._describe(win)}`);
            }
            return null;
        }
        const rect = { x, y, width: w, height: h };
        const monitor = this._monitorIndexAt(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2
        );
        const maximized = win.get_maximized() !== 0;
        const appId = win.get_gtk_application_id() || win.get_wm_class() || '';
        return {
            id: `win-${win.get_id()}`,
            kind: 'window',
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            w: Math.round(rect.width),
            h: Math.round(rect.height),
            // State, not geometry: the workarea excludes the top panel,
            // so a maximized window's frame never reaches the monitor's
            // top edge and a geometric full-monitor test misses it.
            maximized,
            // Desktop-layer client (DING): a NORMAL window forced to
            // maximize. On X11 it is also stuck to all workspaces, but
            // on Wayland DING only maximizes, so the app id is the
            // reliable marker (see isDesktopLayer).
            desktop: isDesktopLayer({
                maximized,
                onAllWorkspaces: win.is_on_all_workspaces(),
                appId,
            }),
            fullscreen: win.is_fullscreen(),
            monitor,
            appId,
            title: win.get_title() || '',
        };
    }

    _eligibleWindows() {
        // sort_windows_by_stacking returns bottom-to-top.
        const windows = global.display.sort_windows_by_stacking(
            global.display.get_workspace_manager().get_active_workspace().list_windows()
        );
        const eligible = [];
        const rejected = [];
        for (const win of windows) {
            let reason = null;
            if (win.minimized)
                reason = 'minimized';
            else if (win.get_transient_for() !== null)
                reason = 'transient';
            else if (!isEligibleWindow({
                type: win.get_window_type(),
                transient: false,
                minimized: false,
            }))
                reason = `type=${win.get_window_type()}`;
            if (reason)
                rejected.push({ win, reason });
            else
                eligible.push(win);
        }
        return { eligible, rejected };
    }

    _describe(win) {
        let title = '';
        try {
            title = win.get_title() || '';
        } catch (e) {
            // titles are purely informational here
        }
        return `"${title}" (${win.get_wm_class() || '?'})`;
    }

    _logRejected(rejected) {
        for (const { win, reason } of rejected) {
            const key = `${win.get_id()}:${reason}`;
            if (this._loggedRejectedIds.has(key))
                continue;
            this._loggedRejectedIds.add(key);
            console.log(`[let-it-snow] window rejected: ${this._describe(win)} reason=${reason}`);
        }
    }

    _logNewRects(rects) {
        for (const r of rects) {
            if (r.kind !== 'window' || this._loggedWindowIds.has(r.id))
                continue;
            this._loggedWindowIds.add(r.id);
            console.log(`[let-it-snow] window: ${r.id} "${r.title}" (${r.appId}) ` +
                `${r.w}x${r.h}@${r.x},${r.y} maximized=${r.maximized ? 1 : 0}` +
                ` fullscreen=${r.fullscreen ? 1 : 0} desktop=${r.desktop ? 1 : 0}` +
                ` monitor=${r.monitor}`);
        }
    }

    /**
     * Re-read geometry; call from the tick. Returns { rects, velocities }.
     */
    sample() {
        if (!this._started)
            return { rects: [], velocities: this._velocities };

        // Overview transitions move windows to thumbnails at high speed;
        // treating that as user motion would shake every pile off during
        // overview open/close (pile continuity is a hard requirement).
        // So: no velocities while the overview is up, and a clean
        // baseline on the first sample after it closes.
        const overviewVisible = Main.overview.visible;
        if (overviewVisible !== this._lastOverviewVisible) {
            this._lastPositions.clear();
            this._velocities.clear();
            this._lastOverviewVisible = overviewVisible;
        }

        const rects = [];
        const { eligible, rejected } = this._eligibleWindows();
        this._logRejected(rejected);
        for (const win of eligible) {
            const r = this._windowRect(win);
            if (r)
                rects.push(r);
        }

        const dock = this._dockRect();
        if (dock)
            rects.push(dock);
        this._logNewRects(rects);

        // Velocities from position deltas (window ids only).
        const now = Date.now();
        const seen = new Set();
        for (const r of rects) {
            if (r.kind !== 'window' || overviewVisible)
                continue;
            seen.add(r.id);
            const last = this._lastPositions.get(r.id);
            if (last) {
                const dt = (now - last.t) / 1000;
                if (dt > 0.001) {
                    const m = Main.layoutManager.monitors[r.monitor];
                    const dx = r.x - last.x;
                    const dy = r.y - last.y;
                    // Teleport guard: a jump larger than the monitor in
                    // one sample is a workspace/monitor switch, not motion.
                    if (Math.abs(dx) > m.width || Math.abs(dy) > m.height) {
                        this._velocities.set(r.id, { vx: 0, vy: 0, speed: 0 });
                    } else {
                        const vx = dx / dt;
                        const vy = dy / dt;
                        this._velocities.set(r.id, {
                            vx,
                            vy,
                            speed: Math.hypot(vx, vy),
                        });
                    }
                }
            }
            this._lastPositions.set(r.id, { x: r.x, y: r.y, t: now });
        }
        for (const id of [...this._lastPositions.keys()]) {
            if (!seen.has(id)) {
                this._lastPositions.delete(id);
                this._velocities.delete(id);
            }
        }

        return { rects, velocities: this._velocities };
    }
}
