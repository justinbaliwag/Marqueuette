const test = require('node:test');
const assert = require('node:assert/strict');

const D = Object.assign({}, require('../js/domain/matchup.js'));
const data = require('../js/data/demo-data.js');
const { createSampleSource } = require('../js/adapters/sample-source.js');
const source = createSampleSource(data.DemoData || data, D);

test('known names are found in natural wording, in the order typed', () => {
    assert.deepEqual(source.findKnownNames('Which is better for a family dinner, Jollibee or Mang Inasal?'), ['Jollibee', 'Mang Inasal']);
    assert.deepEqual(source.findKnownNames("How do McDonald's, KFC and Burger King stack up?"), ['McDo', 'KFC', 'Burger King']);
    assert.deepEqual(source.findKnownNames('galaxy s24 ultra or iphone 16 pro for photos'), ['Galaxy S24 Ultra', 'iPhone 16 Pro']);
    assert.deepEqual(source.findKnownNames('What did Jollibee announce today?'), ['Jollibee']);
});

test('unknown names get stable, labeled sample profiles and known names keep their records', () => {
    const [wendys, kfc] = source.sampleProfiles(["Wendy's", 'KFC'], 'brand');
    assert.equal(wendys.generated, true);
    assert.equal(kfc.generated, undefined);
    assert.equal(kfc.mentions, 6281);
    assert.deepEqual(source.sampleProfiles(["wendy's"], 'brand')[0].mentions, wendys.mentions);
    assert.equal(wendys.platforms.tiktok + wendys.platforms.instagram + wendys.platforms.facebook, 100);
});
