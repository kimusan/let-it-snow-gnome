// Pure-module tests for the snowball: throw solving (v1.4 task 5)
// and the pooled flight simulation (task 7).
import { test, equal, ok } from './harness.js';
import { solveThrow, BallSim, hitHead } from '../src/creatures/snowball.js';

test('solveThrow lands the arc exactly on the target', () => {
    // x(T) = fromX + vx*T; y(T) = fromY + vy*T + g*T^2/2 with +y
    // down. From (0,0) to (300,-100) over 0.8s at g=900:
    const { vx, vy } = solveThrow(0, 0, 300, -100, 0.8);
    equal(vx, 375); // 300 / 0.8
    const yT = 0 + vy * 0.8 + 900 * 0.8 * 0.8 / 2;
    ok(Math.abs(yT - -100) < 1e-9, `y(T)=${yT}`);
});

test('solveThrow handles targets above and below', () => {
    const up = solveThrow(100, -50, 400, -200, 0.6);
    const yUp = -50 + up.vy * 0.6 + 900 * 0.36 / 2;
    ok(Math.abs(yUp - -200) < 1e-9);
    const down = solveThrow(0, -200, 200, 0, 1.0);
    const yDown = -200 + down.vy * 1.0 + 900 * 0.5;
    ok(Math.abs(yDown - 0) < 1e-9);
    // Throwing "down" still arcs up first (a lob, not a laser).
    ok(down.vy < 0, `vy should be negative, got ${down.vy}`);
});

test('BallSim pools its balls and refuses when full', () => {
    const sim = new BallSim({ max: 2 });
    const a = sim.launch(0, 0, 10, -10, 6, 'A');
    const b = sim.launch(10, 0, -10, -10, 6, 'B');
    ok(a && b, 'two launches succeed');
    equal(sim.balls.length, 2);
    const c = sim.launch(20, 0, 5, -5, 6, 'C');
    equal(c, null, 'the pool is full');
    sim.retire(a);
    const d = sim.launch(20, 0, 5, -5, 6, 'C');
    ok(d, 'a retired slot relaunches');
    equal(sim.balls.length, 2);
    // The relaunched slot carries fresh values, not ghosts.
    equal(d.x, 20);
    equal(d.mass, 6);
    equal(d.thrownBy, 'C');
});

test('a solved arc lands on target under BallSim stepping', () => {
    const sim = new BallSim({ max: 1 });
    const T = 0.8;
    const v = solveThrow(0, 0, 300, -100, T);
    const ball = sim.launch(0, 0, v.vx, v.vy, 6, 'A');
    // 64 steps of 12.5ms = the brain's 8fps cadence over the
    // flight time.
    for (let i = 0; i < 64; i++)
        sim.step(12.5);
    ok(Math.abs(ball.x - 300) < 2, `x=${ball.x}`);
    ok(Math.abs(ball.y - -100) < 2, `y=${ball.y}`);
    ok(ball.active, 'still in flight until retired');
    sim.retire(ball);
    equal(sim.balls.length, 0);
});

test('retired balls do not ghost-update', () => {
    const sim = new BallSim({ max: 1 });
    const ball = sim.launch(0, 0, 100, 0, 6, 'A');
    sim.retire(ball);
    const x = ball.x;
    sim.step(125);
    equal(ball.x, x, 'a retired ball stays put');
    equal(ball.active, false);
});

test('hitHead does the head-radius geometry', () => {
    ok(hitHead({ x: 100, y: 50 }, 100, 50));
    ok(hitHead({ x: 124, y: 50 }, 100, 50));
    ok(!hitHead({ x: 126, y: 50 }, 100, 50));
    // Diagonal distance still respects the radius.
    ok(hitHead({ x: 117, y: 67 }, 100, 50)); // dist ~24
    ok(!hitHead({ x: 119, y: 69 }, 100, 50)); // dist ~28
});

test('hitHead catches a crossing between samples', () => {
    // The gnome tick samples the flight at 8fps: up to ~80px of
    // travel per sample. The head sat dead on the flight path but
    // between the sampled positions - the segment travelled this
    // tick must count (review: point-only checks let a perfect
    // aim slip through).
    const ball = { x: 200, y: 50, px: 137, py: 50 };
    ok(hitHead(ball, 169, 50), 'crossed the head mid-tick');
    ok(hitHead(ball, 200, 30), 'the current position still counts');
    ok(!hitHead(ball, 165, 20), '30px off the path: a miss');
});

test('BallSim tracks the pre-step position for path hits', () => {
    const sim = new BallSim({ max: 1 });
    const ball = sim.launch(0, 0, 400, 0, 6, 'A');
    equal(ball.px, 0);
    equal(ball.py, 0);
    sim.step(125);
    equal(ball.x, 50); // 400 px/s * 0.125 s
    equal(ball.px, 0, 'px/py hold the pre-step position');
    equal(ball.py, 0);
    sim.retire(ball);
    const b2 = sim.launch(10, 5, 0, 0, 6, 'B');
    equal(b2.px, 10, 'a fresh launch resets the path origin');
    equal(b2.py, 5);
});
