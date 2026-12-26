// Pure-module tests for the snowball: throw solving (v1.4 task 5)
// and the pooled flight simulation (task 7).
import { test, equal, ok } from './harness.js';
import { solveThrow, BallSim, hitHead } from '../src/creatures/snowball.js';

test('solveThrow lands the arc exactly on the target', () => {
    // x(T) = fromX + velocityX*T; y(T) = fromY + velocityY*T +
    // g*T^2/2 with +y down. From (0,0) to (300,-100) over 0.8s at
    // g=900:
    const { velocityX, velocityY } = solveThrow(0, 0, 300, -100, 0.8);
    equal(velocityX, 375); // 300 / 0.8
    const yT = 0 + velocityY * 0.8 + 900 * 0.8 * 0.8 / 2;
    ok(Math.abs(yT - -100) < 1e-9, `y(T)=${yT}`);
});

test('solveThrow handles targets above and below', () => {
    const up = solveThrow(100, -50, 400, -200, 0.6);
    const yUp = -50 + up.velocityY * 0.6 + 900 * 0.36 / 2;
    ok(Math.abs(yUp - -200) < 1e-9);
    const down = solveThrow(0, -200, 200, 0, 1.0);
    const yDown = -200 + down.velocityY * 1.0 + 900 * 0.5;
    ok(Math.abs(yDown - 0) < 1e-9);
    // Throwing "down" still arcs up first (a lob, not a laser).
    ok(down.velocityY < 0,
        `velocityY should be negative, got ${down.velocityY}`);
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
    equal(d.positionX, 20);
    equal(d.mass, 6);
    equal(d.thrownBy, 'C');
});

test('a solved arc lands on target under BallSim stepping', () => {
    const sim = new BallSim({ max: 1 });
    const flightSeconds = 0.8;
    const launch = solveThrow(0, 0, 300, -100, flightSeconds);
    const ball = sim.launch(0, 0, launch.velocityX, launch.velocityY, 6, 'A');
    // 64 steps of 12.5ms = the brain's 8fps cadence over the
    // flight time.
    for (let step = 0; step < 64; step++)
        sim.step(12.5);
    ok(Math.abs(ball.positionX - 300) < 2, `x=${ball.positionX}`);
    ok(Math.abs(ball.positionY - -100) < 2, `y=${ball.positionY}`);
    ok(ball.active, 'still in flight until retired');
    sim.retire(ball);
    equal(sim.balls.length, 0);
});

test('retired balls do not ghost-update', () => {
    const sim = new BallSim({ max: 1 });
    const ball = sim.launch(0, 0, 100, 0, 6, 'A');
    sim.retire(ball);
    const xAtRetire = ball.positionX;
    sim.step(125);
    equal(ball.positionX, xAtRetire, 'a retired ball stays put');
    equal(ball.active, false);
});

test('hitHead does the head-radius geometry', () => {
    ok(hitHead({ positionX: 100, positionY: 50 }, 100, 50));
    ok(hitHead({ positionX: 124, positionY: 50 }, 100, 50));
    ok(!hitHead({ positionX: 126, positionY: 50 }, 100, 50));
    // Diagonal distance still respects the radius.
    ok(hitHead({ positionX: 117, positionY: 67 }, 100, 50)); // dist ~24
    ok(!hitHead({ positionX: 119, positionY: 69 }, 100, 50)); // dist ~28
});

test('hitHead catches a crossing between samples', () => {
    // The gnome tick samples the flight at 8fps: up to ~80px of
    // travel per sample. The head sat dead on the flight path but
    // between the sampled positions - the segment travelled this
    // tick must count (review: point-only checks let a perfect
    // aim slip through).
    const ball = { positionX: 200, positionY: 50,
        segmentFromX: 137, segmentFromY: 50 };
    ok(hitHead(ball, 169, 50), 'crossed the head mid-tick');
    ok(hitHead(ball, 200, 30), 'the current position still counts');
    ok(!hitHead(ball, 165, 20), '30px off the path: a miss');
});

test('BallSim tracks the pre-step position for path hits', () => {
    const sim = new BallSim({ max: 1 });
    const ball = sim.launch(0, 0, 400, 0, 6, 'A');
    equal(ball.segmentFromX, 0);
    equal(ball.segmentFromY, 0);
    sim.step(125);
    equal(ball.positionX, 50); // 400 px/s * 0.125 s
    equal(ball.segmentFromX, 0, 'the origin holds the pre-step position');
    equal(ball.segmentFromY, 0);
    sim.retire(ball);
    const second = sim.launch(10, 5, 0, 0, 6, 'B');
    equal(second.segmentFromX, 10, 'a fresh launch resets the path origin');
    equal(second.segmentFromY, 5);
});
