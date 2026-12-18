// Pure module: no gi:// imports, runs under plain gjs.
//
// The renderer interface everything draws through. A production
// renderer implements:
//
//   beginFrame(dtMs)                     - start of a tick's draw phase
//   drawParticles(particles)              - active particles (pool array;
//                                           filter by .active)
//   syncSurfaces(surfaceMap)              - Map<id, {rect, profile}>;
//                                           reconcile actors to this set
//   drawProfile(id, profile)              - profile changed, redraw it
//   endFrame()                            - end of the draw phase
//   setPilesVisible(visible)              - hide/show pile overlays
//                                           (overview: piles are hidden
//                                           while windows are
//                                           thumbnails, restored after)
//   clear()                               - remove everything (disable /
//                                           self-disable)
//
// NullRenderer records calls so the controller can be tested without
// the shell; it is also the reference implementation of the contract.

// Side streaks: translucent water lines running down a window's side
// edges while overflow flows toward them. Length per unit of side
// flow (px) and the hard cap (px) - a streak must never outgrow the
// window it runs down. The factor is deliberately generous: typical
// side flows sit near 10 units and a stingier draw proved invisible
// in live verification.
const STREAK_PX_PER_FLOW = 1.5;
const STREAK_MAX_PX = 250;

/** Streak length (px) for a side-flow amount; 0 when there is no flow. */
export function sideStreakLength(flow) {
    if (!(flow > 0))
        return 0;
    return Math.min(STREAK_MAX_PX, flow * STREAK_PX_PER_FLOW);
}

// Adwaita-style windows cut rounded corners (about 12px) inside the
// bounding rectangle, so a full-width pile drawn as a hard rectangle
// sticks out over the curve. Piles instead taper to nothing at the
// rect corners - which also reads as a natural drift shape.
export const CORNER_INSET = 12;

// How far snow may droop below the edge line at the corners (px),
// covering a rounded CSD corner cut. Matches the typical Adwaita
// corner radius.
export const CORNER_DROP = 12;

function smoothstep01(t) {
    return t * t * (3 - 2 * t);
}

/**
 * How far (px) the drawn pile hangs below the edge line at x on a
 * surface of drawn width w: full droop at the corners (capped at
 * CORNER_DROP and by the local snow height - thin dusting barely
 * hangs), easing to nothing CORNER_INSET inward.
 */
export function cornerDrape(x, w, snowHeight, dropPx = CORNER_DROP) {
    if (!(snowHeight > 0))
        return 0;
    const eff = Math.max(1, Math.min(CORNER_INSET, w / 2));
    const t = Math.max(0, Math.min(1, Math.min(x, w - x) / eff));
    return Math.min(snowHeight, dropPx) * (1 - smoothstep01(t));
}

/**
 * Height scale (0..1) for a pile at horizontal position x on a
 * surface of drawn width w: 1 across the middle, easing to 0 at
 * both corners over CORNER_INSET px (smoothstep). Narrow surfaces
 * shrink the inset so they never fade to nothing mid-span.
 */
export function cornerTaper(x, w, inset = CORNER_INSET) {
    const eff = Math.max(1, Math.min(inset, w / 2));
    const t = Math.max(0, Math.min(1, Math.min(x, w - x) / eff));
    return t * t * (3 - 2 * t);
}

export class NullRenderer {
    constructor() {
        this.profiles = new Map();
        this.beginCount = 0;
        this.endCount = 0;
        this.clearCount = 0;
        this.particleCount = 0;
        this.pilesVisible = true;
        this.throwInDraw = false;
    }

    setPilesVisible(visible) {
        this.pilesVisible = !!visible;
    }

    beginFrame() {
        this.beginCount++;
    }

    drawParticles(particles) {
        if (this.throwInDraw)
            throw new Error('injected draw failure');
        this.particleCount = particles.filter(p => p.active).length;
    }

    syncSurfaces(surfaceMap) {
        for (const id of surfaceMap.keys()) {
            if (!this.profiles.has(id))
                this.profiles.set(id, surfaceMap.get(id).profile);
        }
        for (const id of [...this.profiles.keys()]) {
            if (!surfaceMap.has(id))
                this.profiles.delete(id);
        }
    }

    drawProfile(id, profile) {
        this.profiles.set(id, profile);
        this.drawProfileCount = (this.drawProfileCount || 0) + 1;
    }

    endFrame() {
        this.endCount++;
    }

    clear() {
        this.clearCount++;
        this.profiles.clear();
        this.particleCount = 0;
    }
}
