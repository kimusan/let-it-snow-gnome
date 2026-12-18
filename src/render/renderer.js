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
// window it runs down.
const STREAK_PX_PER_FLOW = 0.5;
const STREAK_MAX_PX = 250;

/** Streak length (px) for a side-flow amount; 0 when there is no flow. */
export function sideStreakLength(flow) {
    if (!(flow > 0))
        return 0;
    return Math.min(STREAK_MAX_PX, flow * STREAK_PX_PER_FLOW);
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
