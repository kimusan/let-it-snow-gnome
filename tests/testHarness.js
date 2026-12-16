import { test, equal } from './harness.js';

test('harness sanity: equal works', () => {
    equal(1 + 1, 2, 'arithmetic');
});
