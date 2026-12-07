const test = require('node:test');
const assert = require('node:assert/strict');
const { usageMeter: U } = require('../js/domain/usage-meter');
const { createTokenUsage } = require('../server/use-cases/token-usage');

test('token estimate is ceil(chars / 4) of the typed text', () => {
    assert.equal(U.estimateTokens(''), 0);
    assert.equal(U.estimateTokens('a'), 1);
    assert.equal(U.estimateTokens('abcd'), 1);
    assert.equal(U.estimateTokens('abcde'), 2);
    assert.equal(U.estimateTokens('x'.repeat(2000)), 500);
});

test('meter turns amber only past 1,800 of 2,000 and only with warning on', () => {
    assert.equal(U.nearLimit(1800, 2000, true), false);
    assert.equal(U.nearLimit(1801, 2000, true), true);
    assert.equal(U.nearLimit(1999, 2000, false), false);
    assert.equal(U.nearLimit(50, 0, true), false);
});

test('usage switches default on, persist, and ignore junk', () => {
    const mem = new Map();
    const storage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
    assert.deepEqual(U.loadUsageUi(storage), { meter: true, gauge: true, warn: true });
    U.saveUsageUi(storage, { meter: false, gauge: true, warn: false, extra: 1 });
    assert.deepEqual(JSON.parse(mem.get('marqueuette.usageUi')), { meter: false, gauge: true, warn: false });
    assert.deepEqual(U.loadUsageUi(storage), { meter: false, gauge: true, warn: false });
    mem.set('marqueuette.usageUi', '{bad json');
    assert.deepEqual(U.loadUsageUi(storage), { meter: true, gauge: true, warn: true });
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    assert.deepEqual(U.loadUsageUi(broken), { meter: true, gauge: true, warn: true });
    assert.deepEqual(U.saveUsageUi(broken, { warn: false }), { meter: true, gauge: true, warn: false });
});

test('hourly token and call buckets reset at UTC midnight', async () => {
    let clock = new Date('2026-12-07T23:59:00Z');
    const usage = createTokenUsage({ now: () => clock });
    await usage.track('a1', async () => {
        usage.record({ status: 200, tokens: { totalTokens: 100 } });
        usage.record({ status: 500, tokens: {} });
    });
    let day = usage.today('a1');
    assert.equal(day.callHours[23], 2);
    assert.equal(day.hours[23], 100);
    assert.equal(day.calls, 2);

    clock = new Date('2026-12-08T00:00:00Z');
    day = usage.today('a1');
    assert.deepEqual([day.calls, day.callHours.reduce((a, b) => a + b, 0), day.hours.reduce((a, b) => a + b, 0)], [0, 0, 0]);
    await usage.track('a1', async () => usage.record({ status: 200, tokens: { totalTokens: 7 } }));
    day = usage.today('a1');
    assert.deepEqual([day.callHours[0], day.callHours[23], day.hours[0]], [1, 0, 7]);
});

test('heat level is 0 for no calls and 1-4 scaled to the busiest hour', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 8].map(v => U.heatLevel(v, 8)), [0, 1, 1, 2, 2, 3, 4]);
    assert.equal(U.heatLevel(3, 0), 0);
    assert.equal(U.heatLevel(1, 100), 1);
});
