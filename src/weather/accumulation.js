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
    constructor({ width, resolution = 6, edgeLimit = 40, slopeThreshold = 1.0, waterLimit = 6 } = {}) {
        this.width = width;
        this.resolution = resolution;
        this.edgeLimit = edgeLimit;
        this.slopeThreshold = slopeThreshold;
        this.waterLimit = waterLimit;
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
        this.isDirty = false;
    }

    _index(x) {
        const i = Math.round(x / this.resolution);
        return Math.max(0, Math.min(this._n - 1, i));
    }

    addSnow(x, amount) {
        if (!Number.isFinite(amount) || amount <= 0)
            return;
        this._columns[this._index(x)] += amount;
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
        for (const i of [0, n - 1]) {
            if (cols[i] > this.edgeLimit) {
                const amount = cols[i] - this.edgeLimit;
                cols[i] = this.edgeLimit;
                events.push({
                    type: 'fall-off',
                    x: this.columnX(i),
                    amount,
                    vx: Math.max(-MAX_FLAKE_SPEED, Math.min(MAX_FLAKE_SPEED, (windVx || 0) + (i === 0 ? -30 : 30))),
                    vy: FALL_OFF_SPEED,
                });
                this.isDirty = true;
            }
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
