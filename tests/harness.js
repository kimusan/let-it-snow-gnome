const tests = [];
let failures = 0;

export function test(name, fn) {
    tests.push({ name, fn });
}

export function equal(a, b, msg) {
    if (a !== b)
        throw new Error(`${msg}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

export function ok(cond, msg) {
    if (!cond)
        throw new Error(msg);
}

export function throws(fn, msg) {
    try {
        fn();
    } catch (e) {
        return e;
    }
    throw new Error(`${msg}: expected an exception, none was thrown`);
}

export function runAll() {
    let passed = 0;
    for (const t of tests) {
        try {
            t.fn();
            console.log(`ok - ${t.name}`);
            passed++;
        } catch (e) {
            failures++;
            console.log(`FAIL - ${t.name}`);
            console.log(`     ${e.message}`);
        }
    }
    return { passed, total: tests.length, failures };
}

export function exitCode() {
    return failures > 0 ? 1 : 0;
}
