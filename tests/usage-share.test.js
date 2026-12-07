const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadUsageShare } = require('../server/adapters/statcounter');
const { answerUsageShare } = require('../server/use-cases/answer-usage-share');

test('a usage chart preserves the published denominator and flags an absent browser', async t => {
    t.mock.method(globalThis, 'fetch', async url => {
        assert.equal(url.origin, 'https://gs.statcounter.com');
        assert.equal(url.searchParams.get('region_hidden'), 'PH');
        assert.equal(url.searchParams.get('fromInt'), '202510');
        return new Response('"Browser","Market Share Perc. (Oct 2025)"\n"Chrome",84.58\n"Safari",7.85\n', {
            headers: { 'content-disposition': 'attachment; filename=browser-PH-monthly-202510-202510-bar.csv' }
        });
    });
    const result = await answerUsageShare('How do Google Chrome, Safari and Arc split browser usage in the Philippines?',
        async () => ({ metric: 'browsers', region: 'PH', month: '2025-10', platform: 'all', entities: ['Google Chrome', 'Safari', 'Arc'] }),
        loadUsageShare);
    assert.equal(result.status, 'partial');
    assert.equal(result.marketShare.regionLabel, 'Philippines');
    assert.deepEqual(result.marketShare.rows, [
        { name: 'Chrome', share: 84.58 }, { name: 'Safari', share: 7.85 }, { name: 'Arc', share: null }
    ]);
});

test('phone shipment market share does not route to web usage', async () => {
    const result = await answerUsageShare('Who has more market share by phone shipments, Apple or Samsung?',
        async () => ({ metric: 'deviceVendors', region: 'ww', platform: 'mobile', entities: ['Apple', 'Samsung'] }),
        () => assert.fail('A shipment question must not fetch web usage'));
    assert.equal(result.status, 'insufficient');
    assert.match(result.marketNotice, /No measured share source/);
});
