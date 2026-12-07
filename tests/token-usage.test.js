const test = require('node:test');
const assert = require('node:assert/strict');
const { createTokenUsage } = require('../server/use-cases/token-usage');

test('tokens are counted per account, per UTC hour, and reset on a new day', async () => {
    let clock = new Date('2026-12-07T03:15:00Z');
    const usage = createTokenUsage({ now: () => clock });
    await usage.track('a1', async () => {
        usage.record({ status: 200, tokens: { totalTokens: 900 } });
        await Promise.resolve();
        usage.record({ status: 429, tokens: {} });
    });
    await usage.track('a2', async () => usage.record({ status: 200, tokens: { totalTokens: 50 } }));
    usage.record({ status: 200, tokens: { totalTokens: 999 } }); // outside any request: not counted

    const a1 = usage.today('a1');
    assert.deepEqual([a1.total, a1.calls, a1.failed, a1.hours[3]], [900, 2, 1, 900]);
    assert.equal(usage.today('a2').total, 50);

    clock = new Date('2026-12-08T00:01:00Z');
    await usage.track('a1', async () => usage.record({ status: 200, tokens: { totalTokens: 10 } }));
    assert.deepEqual([usage.today('a1').total, usage.today('a1').date], [10, '2026-12-08']);
    assert.equal(usage.today('a2').total, 0);
});

test('remaining is measured against the whole key, across accounts', async () => {
    const usage = createTokenUsage({ now: () => new Date('2026-12-07T05:00:00Z'), dailyLimit: 1000 });
    await usage.track('a1', async () => usage.record({ status: 200, tokens: { totalTokens: 300 } }));
    await usage.track('a2', async () => usage.record({ status: 200, tokens: { totalTokens: 900 } }));
    const a1 = usage.today('a1');
    assert.deepEqual([a1.total, a1.keyTotal, a1.remaining], [300, 1200, 0]);
    assert.equal(createTokenUsage().today('a1').remaining, null);
});
