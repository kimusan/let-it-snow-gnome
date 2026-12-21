// Pure-module tests for the snowball: throw solving (v1.4 task 5)
// and the pooled flight simulation (task 7).
import { test, equal, ok } from './harness.js';
import { solveThrow } from '../src/creatures/snowball.js';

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
