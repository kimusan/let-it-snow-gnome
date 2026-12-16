import { test, equal, ok } from './harness.js';
import { SHAKE_THRESHOLD_PX_S, shakeIntensity } from '../src/weather/shakeoff.js';

test('shake threshold constant', () => {
    equal(SHAKE_THRESHOLD_PX_S, 800, 'threshold is 800 px/s');
});

test('slow motion sheds nothing', () => {
    equal(shakeIntensity(0), 0, 'still window: no shake');
    equal(shakeIntensity(800), 0, 'at threshold: no shake');
});

test('violent motion sheds everything', () => {
    equal(shakeIntensity(3000), 1, '3000 px/s sheds all');
});

test('between threshold and max is proportional', () => {
    const v = shakeIntensity(1500);
    ok(v > 0 && v < 1, `intensity strictly between 0 and 1, got ${v}`);
});
