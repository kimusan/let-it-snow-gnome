// Pure module: no gi:// imports, runs under plain gjs.

// Impulse clamp for detached flakes (px/s) - a fast window flick must
// not launch snow across the room.
const MAX_FLAKE_SPEED = 1500;
// Fraction of the excess slope transferred per second while slumping.
const SLUMP_RATE = 0.5;
// Speed at which shed snow falls when it leaves a profile edge.
const FALL_OFF_SPEED = 100;
// Side flow: drip emission rate (carry units per second per flow unit)
// and how much water one drip event carries.
const DRIP_RATE = 0.3;
const DRIP_AMOUNT = 1.5;
// Exponential decay of side flow per second (evaporation/soak-in).
const FLOW_DECAY = 0.05;
// Interior depth cap (px). The pile canvas draws at most this
// height; snow piled deeper would be invisible while gnomes'
// feet still climb it (live-round finding).
export const SNOW_MAX_DEPTH = 63;

/**
 * A 1-D snow depth field along one surface's top edge, sampled every
 * `resolution` px. addSnow deposits, step() slumps steep slopes toward
 * neighbors and sheds edge overflow as fall-off events, detach() turns
 * a fraction of the profile into loose flakes (shake-off, close drop).
 *
 * Coordinates are profile-local: x in [0, width], heights grow upward
 * (heightAt is the pile height above the edge line).
 */
export class DepthProfile {
    constructor({ width, resolution = 6, edgeLimit = 40, slopeThreshold = 1.0, waterLimit = 6, depthLimit = SNOW_MAX_DEPTH } = {}) {
        this.width = width;
        this.resolution = resolution;
        this.edgeLimit = edgeLimit;
        this.slopeThreshold = slopeThreshold;
        this.waterLimit = waterLimit;
        this.depthLimit = depthLimit;
        this._n = Math.max(2, Math.ceil(width / resolution) + 1);
        this._columns = new Float64Array(this._n);
        this._water = new Float64Array(this._n);
        // Reused scratch buffers: step() runs per tick per surface, so it
        // must not allocate (global constraint: no hot-loop allocations).
        this._transfers = new Float64Array(this._n);
        this._events = [];
        this._leftFlow = 0;
        this._rightFlow = 0;
        this._dripCarry = [0, 0]; // [left, right]
        // Snow that fit nowhere: a fully capped profile keeps
        // receiving, and the surplus waits here for the next
        // step() to tumble it off the edges. _overCap marks
        // columns stacked past the cap by the rare concentration
        // paths (resize pour, plow banking) for the step sweep.
        this._spill = 0;
        this._overCap = false;
        this.isDirty = false;
    }

    _index(x) {
        const i = Math.round(x / this.resolution);
        return Math.max(0, Math.min(this._n - 1, i));
    }

    addSnow(x, amount) {
        if (!Number.isFinite(amount) || amount <= 0)
            return;
        const cols = this._columns;
        const i = this._index(x);
        const room = this.depthLimit - cols[i];
        if (room >= amount) {
            cols[i] += amount;
        } else {
            // The pile never grows past the drawn cap: deposit
            // what fits, spread the rest outward to the nearest
            // columns with room (mass stays on the pile), and
            // hold anything that fit nowhere as spill.
            cols[i] = this.depthLimit;
            let left = amount - Math.max(0, room);
            let lo = i - 1;
            let hi = i + 1;
            while (left > 0 && (lo >= 0 || hi < this._n)) {
                if (lo >= 0) {
                    const r = this.depthLimit - cols[lo];
                    if (r > 0) {
                        const t = Math.min(r, left);
                        cols[lo] += t;
                        left -= t;
                    }
                    lo--;
                }
                if (hi < this._n && left > 0) {
                    const r = this.depthLimit - cols[hi];
                    if (r > 0) {
                        const t = Math.min(r, left);
                        cols[hi] += t;
                        left -= t;
                    }
                    hi++;
                }
            }
            if (left > 0)
                this._spill += left;
        }
        this.isDirty = true;
    }

    heightAt(x) {
        return this._columns[this._index(x)];
    }

    /**
     * Rain collection: fills the water column up to waterLimit; the
     * overflow becomes side flow, routed proportionally toward the
     * nearer edge.
     */
    addWater(x, amount) {
        if (!Number.isFinite(amount) || amount <= 0)
            return;
        const i = this._index(x);
        const room = this.waterLimit - this._water[i];
        if (room >= amount) {
            this._water[i] += amount;
        } else {
            this._water[i] = this.waterLimit;
            const overflow = amount - Math.max(0, room);
            const leftShare = overflow * (this.width - x) / this.width;
            this._leftFlow += leftShare;
            this._rightFlow += overflow - leftShare;
        }
        this.isDirty = true;
    }

    waterHeightAt(x) {
        return this._water[this._index(x)];
    }

    get leftFlow() {
        return this._leftFlow;
    }

    get rightFlow() {
        return this._rightFlow;
    }

    /** Empties the water field and side flows (weather-type switch). */
    drainWater() {
        this._water.fill(0);
        this._leftFlow = 0;
        this._rightFlow = 0;
        this._dripCarry[0] = 0;
        this._dripCarry[1] = 0;
        this.isDirty = true;
    }

    /**
     * Turn a fraction (0..1) of the water sheen into loose drops
     * (fast window motion flinging the water off). Mass-conserving:
     * the returned amounts sum to exactly what was removed. Drop x is
     * profile-local; the caller spawns particles at the surface edge.
     */
    shedWater(fraction) {
        const f = Math.max(0, Math.min(1, fraction));
        const drops = [];
        if (f <= 0)
            return drops;
        for (let i = 0; i < this._n; i++) {
            const w = this._water[i];
            if (w <= 0)
                continue;
            const amount = w * f;
            this._water[i] -= amount;
            drops.push({ x: this.columnX(i), amount });
        }
        if (drops.length > 0)
            this.isDirty = true;
        return drops;
    }

    totalSnow() {
        let sum = 0;
        for (let i = 0; i < this._n; i++)
            sum += this._columns[i];
        return sum;
    }

    get columnCount() {
        return this._n;
    }

    columnX(i) {
        return i * this.resolution;
    }

    clearDirty() {
        this.isDirty = false;
    }

    /**
     * Resample the depth field for a new surface width (window resize).
     * Mass-preserving: each old column is a bar of width `resolution`
     * whose span is scaled to the new width and poured into the new
     * columns by overlap fraction, so total snow and water survive the
     * resize exactly. Out-of-range mass clamps into the edge columns.
     */
    resizeTo(newWidth) {
        const w = Math.max(this.resolution, Math.round(newWidth));
        if (w === this.width)
            return;
        const f = w / this.width;
        const n2 = Math.max(2, Math.ceil(w / this.resolution) + 1);
        const cols = new Float64Array(n2);
        const water = new Float64Array(n2);
        const half = this.resolution / 2;
        for (let i = 0; i < this._n; i++) {
            const lo = f * (i * this.resolution - half);
            const hi = f * (i * this.resolution + half);
            this._pour(this._columns[i], lo, hi, cols);
            this._pour(this._water[i], lo, hi, water);
        }
        this.width = w;
        this._n = n2;
        this._columns = cols;
        this._water = water;
        this._transfers = new Float64Array(n2);
        // A narrowing pour clamps out-of-range mass into the edge
        // columns and can stack them past the cap; flag it for
        // the step() sweep instead of scanning here per column.
        for (let i = 0; i < n2; i++) {
            if (cols[i] > this.depthLimit) {
                this._overCap = true;
                break;
            }
        }
        this.isDirty = true;
    }

    /** Spread one old column's contents into new columns by overlap. */
    _pour(amount, lo, hi, target) {
        if (amount <= 0 || hi <= lo)
            return;
        const res = this.resolution;
        const half = res / 2;
        const span = hi - lo;
        let j = Math.max(0, Math.floor((lo + half) / res));
        const jMax = Math.min(target.length - 1, Math.floor((hi + half - 1e-9) / res));
        let poured = 0;
        for (; j <= jMax; j++) {
            const cellLo = j * res - half;
            const cellHi = cellLo + res;
            const overlap = Math.min(hi, cellHi) - Math.max(lo, cellLo);
            if (overlap > 0) {
                const part = amount * (overlap / span);
                target[j] += part;
                poured += part;
            }
        }
        // Mass beyond the last column's bucket clamps into it, so the
        // resize conserves mass exactly instead of leaking off the end.
        const remainder = amount - poured;
        if (remainder > 0)
            target[lo < 0 ? 0 : target.length - 1] += remainder;
    }

    /**
     * Advance slumping and edge shedding. windVx biases transfer
     * direction. Returns events: { type: 'fall-off', x, amount, vx, vy }.
     */
    step(dtMs, windVx) {
        const events = this._events;
        events.length = 0;
        if (!Number.isFinite(dtMs) || dtMs <= 0)
            return events;
        const dt = dtMs / 1000;
        const cols = this._columns;
        const n = this._n;
        const res = this.resolution;
        const limitDiff = this.slopeThreshold * res;
        const windBias = Math.max(-1, Math.min(1, (windVx || 0) / 300));

        // Edge shedding first: a column at either end dumps its excess
        // over the edge limit before slumping can drain it back.
        // The tumble impulse is a small sideways nudge only - the
        // wind never alters the fall (live-round finding).
        for (const i of [0, n - 1]) {
            if (cols[i] > this.edgeLimit) {
                const amount = cols[i] - this.edgeLimit;
                cols[i] = this.edgeLimit;
                events.push({
                    type: 'fall-off',
                    x: this.columnX(i),
                    amount,
                    vx: i === 0 ? -30 : 30,
                    vy: FALL_OFF_SPEED,
                });
                this.isDirty = true;
            }
        }

        // Interior cap sweep: the concentration paths (resize
        // pour, plow banking) can stack columns past the depth
        // cap, which the canvas cannot draw and gnomes' feet
        // would float on. The excess becomes spill.
        if (this._overCap) {
            this._overCap = false;
            for (let i = 0; i < n; i++) {
                const over = cols[i] - this.depthLimit;
                if (over > 0) {
                    cols[i] = this.depthLimit;
                    this._spill += over;
                    this.isDirty = true;
                }
            }
        }
        // Spill: snow that fit nowhere (a fully capped profile
        // keeps receiving) tumbles off both edges, exactly like
        // edge-limit shedding - real, mass-carrying flakes.
        if (this._spill > 0) {
            const half = this._spill / 2;
            this._spill = 0;
            events.push({
                type: 'fall-off',
                x: this.columnX(0),
                amount: half,
                vx: -30,
                vy: FALL_OFF_SPEED,
            });
            events.push({
                type: 'fall-off',
                x: this.columnX(n - 1),
                amount: half,
                vx: 30,
                vy: FALL_OFF_SPEED,
            });
            this.isDirty = true;
        }

        // Slump: compute transfers from a snapshot so ordering does not
        // bias direction, then apply. The transfer buffer is reused.
        const transfers = this._transfers;
        transfers.fill(0);
        let anyTransfer = false;
        for (let i = 0; i < n - 1; i++) {
            const a = cols[i];
            const b = cols[i + 1];
            const diff = a - b;
            if (Math.abs(diff) <= limitDiff)
                continue;
            const excess = Math.abs(diff) - limitDiff;
            // Downwind transfer is eased, upwind transfer is damped.
            const downwind = (windBias >= 0) === (diff > 0);
            const k = SLUMP_RATE * (downwind ? 1 + Math.abs(windBias) : 1 - Math.abs(windBias) * 0.5);
            let t = k * excess * dt;
            const cap = excess / 2; // never invert the slope
            if (t > cap)
                t = cap;
            if (t > 0) {
                anyTransfer = true;
                if (diff > 0) {
                    transfers[i] -= t;
                    transfers[i + 1] += t;
                } else {
                    transfers[i] += t;
                    transfers[i + 1] -= t;
                }
            }
        }
        if (anyTransfer) {
            for (let i = 0; i < n; i++)
                cols[i] += transfers[i];
            this.isDirty = true;
        }

        // Water side flow: decays over time and emits drip events. A
        // fractional carry makes the emission rate deterministic.
        for (let s = 0; s < 2; s++) {
            const isLeft = s === 0;
            let flow = isLeft ? this._leftFlow : this._rightFlow;
            const x = isLeft ? 0 : this.width;
            const sign = isLeft ? -1 : 1;
            if (flow <= 0) {
                this._dripCarry[s] = 0;
                continue;
            }
            this._dripCarry[s] += flow * DRIP_RATE * dt;
            while (this._dripCarry[s] >= 1 && flow > 0) {
                const amount = Math.min(flow, DRIP_AMOUNT);
                flow -= amount;
                this._dripCarry[s] -= 1;
                events.push({
                    type: 'drip',
                    x,
                    amount,
                    vx: sign * 30,
                    vy: 200,
                });
                this.isDirty = true;
            }
            flow *= Math.max(0, 1 - FLOW_DECAY * dt);
            if (isLeft)
                this._leftFlow = flow;
            else
                this._rightFlow = flow;
        }

        return events;
    }

    /** Cheap early-out: any snow or water anywhere on the profile. */
    hasContent() {
        for (let i = 0; i < this._n; i++) {
            if (this._columns[i] > 0 || this._water[i] > 0)
                return true;
        }
        return false;
    }

    /**
     * Cheap allocation-free check for snow or water in [x0, x1], so
     * the per-tick occlusion scrape can skip ranges with nothing to
     * shed without building flake arrays.
     */
    hasContentInRange(x0, x1) {
        if (!(x1 > x0))
            return false;
        const res = this.resolution;
        const half = res / 2;
        for (let i = 0; i < this._n; i++) {
            const colLo = i * res - half;
            if (colLo + res <= x0)
                continue;
            if (colLo >= x1)
                break;
            if (this._columns[i] > 0 || this._water[i] > 0)
                return true;
        }
        return false;
    }

    /**
     * Plow covered columns' snow into a bank at the nearest exposed
     * column (a window slid over the pile, like a plow pushing snow
     * aside). No loose flakes. Water in covered columns is wiped. If
     * the whole edge is covered there is nowhere legal to show snow,
     * so the mass vanishes. Coordinates are profile-local.
     */
    plowCovered(covered) {
        if (!covered || covered.length === 0)
            return;
        const res = this.resolution;
        const half = res / 2;
        const n = this._n;
        // Column covered flags ride the reused transfers buffer; the
        // plow runs after step(), which no longer needs it this tick.
        const flags = this._transfers;
        flags.fill(0);
        for (const [lo, hi] of covered) {
            for (let i = 0; i < n; i++) {
                const colLo = i * res - half;
                if (colLo + res <= lo)
                    continue;
                if (colLo >= hi)
                    break;
                flags[i] = 1;
            }
        }
        // Columns past the surface's right edge are not real ledge:
        // they must never receive a bank, and a pile whose only
        // "exposed" columns are phantom ones has nowhere to go.
        for (let i = 0; i < n; i++) {
            if (i * res - half >= this.width)
                flags[i] = 1;
        }
        let anyExposed = false;
        for (let i = 0; i < n; i++) {
            if (!flags[i]) {
                anyExposed = true;
                break;
            }
        }
        if (!anyExposed) {
            this._columns.fill(0);
            this._water.fill(0);
            this.isDirty = true;
            return;
        }
        for (let i = 0; i < n; i++) {
            if (!flags[i])
                continue;
            this._water[i] = 0;
            const snow = this._columns[i];
            if (snow <= 0)
                continue;
            this._columns[i] = 0;
            // Nearest exposed column, left checked first on ties.
            let j = -1;
            for (let d = 1; d < n; d++) {
                const l = i - d;
                if (l >= 0 && !flags[l]) {
                    j = l;
                    break;
                }
                const r = i + d;
                if (r < n && !flags[r]) {
                    j = r;
                    break;
                }
            }
            if (j >= 0) {
                this._columns[j] += snow;
                if (this._columns[j] > this.depthLimit)
                    this._overCap = true;
            }
        }
        this.isDirty = true;
    }

    /**
     * Remove up to maxAmount of snow mass total from the columns
     * overlapping [x0, x1], proportionally to each column's mass,
     * never below zero. Returns the mass actually removed (clamped
     * by what is there); the caller re-adds it where it belongs.
     * Coordinates are profile-local, same semantics as
     * hasContentInRange. Runs on the gnome tick, never nested in
     * step().
     */
    dig(x0, x1, maxAmount) {
        if (!(x1 > x0) || !Number.isFinite(maxAmount) || maxAmount <= 0)
            return 0;
        const res = this.resolution;
        const half = res / 2;
        const cols = this._columns;
        const n = this._n;
        // First pass: total available mass in the range.
        let available = 0;
        const i0 = Math.max(0, Math.ceil((x0 + half - res) / res));
        const i1 = Math.min(n - 1, Math.floor((x1 + half - 1e-9) / res));
        for (let i = i0; i <= i1; i++) {
            if (cols[i] > 0)
                available += cols[i];
        }
        if (available <= 0)
            return 0;
        const scale = Math.min(1, maxAmount / available);
        let moved = 0;
        for (let i = i0; i <= i1; i++) {
            if (cols[i] <= 0)
                continue;
            const part = cols[i] * scale;
            cols[i] -= part;
            moved += part;
        }
        this.isDirty = true;
        return moved;
    }

    /**
     * Turn a fraction (0..1) of the profile into loose flakes carrying
     * the given impulse (window velocity), clamped to MAX_FLAKE_SPEED.
     * Flake y is profile-local: negative means above the edge line.
     */
    detach(fraction, vx, vy) {
        const f = Math.max(0, Math.min(1, fraction));
        const flakes = [];
        if (f <= 0)
            return flakes;
        const cols = this._columns;
        for (let i = 0; i < this._n; i++) {
            if (cols[i] <= 0)
                continue;
            const amount = cols[i] * f;
            cols[i] -= amount;
            const jitter = (Math.random() - 0.5) * 120;
            flakes.push({
                x: this.columnX(i),
                y: -cols[i],
                vx: Math.max(-MAX_FLAKE_SPEED, Math.min(MAX_FLAKE_SPEED, vx + jitter)),
                vy: Math.max(-MAX_FLAKE_SPEED, Math.min(MAX_FLAKE_SPEED, vy)),
                amount,
            });
        }
        if (flakes.length > 0)
            this.isDirty = true;
        return flakes;
    }
}
