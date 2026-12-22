// BudgetController and SafeTicker are pure (no gi:// imports, plain gjs).
// Watchdog is the shell-side timing wrapper.

// Frame-cost budget (ms) - sustained cost above this shrinks the budget.
const COST_LIMIT_MS = 3;
// Recovery bar: EMA below this grows the budget. Sits inside the
// normal-use band (journal: ~2.0-3.0ms) with hysteresis below the
// shrink limit, so the budget recovers whenever the desktop is merely
// busy - not only when the machine is near-idle.
const RECOVER_MS = 2.5;
// Consecutive breach/recovery reports needed to act.
const SHRINK_AFTER = 2;
const RECOVER_AFTER = 10;
// Budget change per action.
const SHRINK_FACTOR = 0.8;
const RECOVER_STEP = 50;

/**
 * Self-tuning particle budget from reported per-tick costs. Shrinks by
 * 20% after 2 consecutive breaches of the cost limit, grows by 50
 * after 10 consecutive cheap reports, and never crosses min/max. The
 * EMA smooths single-frame spikes (GC, suspend resume) into noise.
 */
export class BudgetController {
    constructor({ initial = 400, min = 50, max = 2000 } = {}) {
        this._budget = Math.max(min, Math.min(max, initial));
        this._min = min;
        this._max = max;
        this._initial = this._budget;
        this._default = initial; // schema default: the auto-mode anchor
        this._ema = 0;
        this._breaches = 0;
        this._cheap = 0;
        // Who owns the budget: the watchdog (auto) or the user
        // (manual - reportCost becomes a no-op pass-through).
        this._auto = true;
    }

    get budget() {
        return this._budget;
    }

    set budget(v) {
        this._budget = Math.max(this._min, Math.min(this._max, v | 0));
    }

    setAuto(auto) {
        this._auto = auto;
        if (auto) {
            // Returning to auto mode never inherits the stale
            // manual value as a ratchet: re-anchor at the schema
            // default and let the EMA judge cost from scratch.
            this._initial = this._default;
            this._budget = this._default;
            this._ema = 0;
            this._breaches = 0;
            this._cheap = 0;
        }
    }

    reportCost(ms) {
        if (!this._auto)
            return this._budget; // manual: the user's word is final
        if (!Number.isFinite(ms) || ms < 0)
            return this._budget;
        // EMA with alpha 0.5: a single spike cannot breach on its own,
        // sustained overload converges in ~2-3 reports.
        this._ema = this._ema * 0.5 + ms * 0.5;

        if (this._ema > COST_LIMIT_MS) {
            this._breaches++;
            this._cheap = 0;
            if (this._breaches >= SHRINK_AFTER && this._budget > this._min) {
                this._budget = Math.max(this._min, Math.floor(this._budget * SHRINK_FACTOR));
                this._breaches = 0;
            }
        } else if (this._ema < RECOVER_MS) {
            this._cheap++;
            this._breaches = 0;
            if (this._cheap >= RECOVER_AFTER && this._budget < this._initial) {
                this._budget = Math.min(this._initial, this._budget + RECOVER_STEP);
                this._cheap = 0;
            }
        } else {
            this._breaches = 0;
            this._cheap = 0;
        }
        return this._budget;
    }
}

/**
 * Exception containment around the tick callback. Failures are counted
 * and logged; after maxFailures the ticker disables itself (onDisabled)
 * and no-ops forever. Neither onTick nor onDisabled exceptions escape.
 */
export class SafeTicker {
    constructor({ onTick, onDisabled = () => {}, maxFailures = 3 } = {}) {
        this._onTick = onTick;
        this._onDisabled = onDisabled;
        this._maxFailures = maxFailures;
        this._failures = 0;
        this.disabled = false;
    }

    tick(dtMs) {
        if (this.disabled)
            return false;
        try {
            this._onTick(dtMs);
        } catch (e) {
            this._failures++;
            console.warn(`[let-it-snow] tick failed (${this._failures}/${this._maxFailures}): ${e}`);
            if (this._failures >= this._maxFailures) {
                this.disabled = true;
                try {
                    this._onDisabled();
                } catch (e2) {
                    console.warn(`[let-it-snow] disable handler failed: ${e2}`);
                }
            }
        }
        return !this.disabled;
    }
}
