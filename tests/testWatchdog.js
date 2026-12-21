import { test, equal, ok } from './harness.js';
import { BudgetController, SafeTicker } from '../src/watchdog.js';

test('budget shrinks after sustained breach', () => {
    const bc = new BudgetController({ initial: 400, min: 50, max: 2000 });
    for (let i = 0; i < 3; i++)
        bc.reportCost(5);
    ok(bc.budget < 400, `budget shrank after sustained breach, got ${bc.budget}`);
});

test('single spike does not shrink the budget', () => {
    const bc = new BudgetController({ initial: 400, min: 50, max: 2000 });
    bc.reportCost(10);
    bc.reportCost(0.5);
    bc.reportCost(0.5);
    equal(bc.budget, 400, 'one bad frame is not a trend');
});

test('budget recovers slowly and never overshoots', () => {
    const bc = new BudgetController({ initial: 400, min: 50, max: 2000 });
    for (let i = 0; i < 10; i++)
        bc.reportCost(8);
    const shrunk = bc.budget;
    ok(shrunk < 400, `budget did shrink, got ${shrunk}`);
    for (let i = 0; i < 60; i++)
        bc.reportCost(0.5);
    ok(bc.budget > shrunk, `budget recovered upward, got ${bc.budget}`);
    ok(bc.budget <= 400, `recovery never overshoots the pre-shrink level, got ${bc.budget}`);
});

test('manual mode freezes the budget', () => {
    const bc = new BudgetController({ initial: 400, min: 50, max: 8000 });
    bc.setAuto(false);
    for (let i = 0; i < 10; i++)
        bc.reportCost(8); // would shrink several times in auto mode
    equal(bc.budget, 400, 'sustained breach does not shrink a manual budget');
    for (let i = 0; i < 60; i++)
        bc.reportCost(0.5);
    equal(bc.budget, 400, 'cheap frames do not grow a manual budget');
    // The user owns the value: setting it through the manual
    // budget field must hold.
    bc.budget = 3000;
    bc.reportCost(8);
    equal(bc.budget, 3000, 'the user value survives expensive ticks');
});

test('auto mode resumes shrink and recover after a manual spell', () => {
    const bc = new BudgetController({ initial: 400, min: 50, max: 8000 });
    bc.setAuto(false);
    bc.budget = 3000;
    bc.setAuto(true);
    // Re-anchored at the schema default: recovery stops there,
    // and expensive frames shrink from 400, not from the stale
    // manual 3000.
    for (let i = 0; i < 3; i++)
        bc.reportCost(8);
    ok(bc.budget < 400, `shrunk from the re-anchored default, got ${bc.budget}`);
});

test('budget recovers during normal use, not only near-idle', () => {
    // Journal reality check: active desktop use runs the tick at
    // ~2.0-3.0ms - below the 3ms shrink limit. The recovery bar must
    // sit inside that band (with hysteresis below the limit), or the
    // budget parks at its floor whenever the user is doing anything.
    const bc = new BudgetController({ initial: 400, min: 50, max: 2000 });
    for (let i = 0; i < 10; i++)
        bc.reportCost(8);
    ok(bc.budget < 400, 'budget did shrink');
    for (let i = 0; i < 60; i++)
        bc.reportCost(2.2); // normal use: not breaching, not near-idle
    ok(bc.budget > 50, `budget recovers during normal use, got ${bc.budget}`);
});

test('budget respects the floor and never exceeds its initial level', () => {
    const bc = new BudgetController({ initial: 400, min: 50, max: 2000 });
    for (let i = 0; i < 200; i++)
        bc.reportCost(50);
    equal(bc.budget, 50, 'floor respected under sustained overload');
    // Recovery is capped at the initial budget (the anti-ratchet
    // ruling), so the configured max ceiling only clamps construction.
    const bc2 = new BudgetController({ initial: 400, min: 50, max: 2000 });
    for (let i = 0; i < 2000; i++)
        bc2.reportCost(0.1);
    equal(bc2.budget, 400, 'recovery caps at the initial budget');
});

test('SafeTicker swallows exceptions and self-disables', () => {
    let ticks = 0;
    let disabled = false;
    const ticker = new SafeTicker({
        onTick: () => {
            ticks++;
            throw new Error('boom');
        },
        onDisabled: () => {
            disabled = true;
        },
        maxFailures: 3,
    });
    ok(ticker.tick(33), 'first tick returns true despite failure');
    ticker.tick(33);
    ticker.tick(33);
    equal(disabled, true, 'disables after 3 failures');
    equal(ticker.tick(33), false, 'subsequent ticks no-op');
    equal(ticks, 3, 'disabled ticker never calls onTick again');
});

test('SafeTicker never throws', () => {
    const ticker = new SafeTicker({
        onTick: () => {
            throw new Error('boom');
        },
        onDisabled: () => {
            throw new Error('double boom');
        },
        maxFailures: 1,
    });
    ticker.tick(33); // must not propagate either exception
    ticker.tick(33);
    ok(true, 'no exception escaped');
});
