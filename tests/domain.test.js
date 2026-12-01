/* =====================================================================
   TESTS — the rules on their own, with no browser and no server
   Run with: npm test
   Every check here reads the same files the page loads.
   ===================================================================== */
const test = require('node:test');
const assert = require('node:assert');

const D = {};
Object.assign(D, require('../js/domain/matchup.js'));
Object.assign(D, require('../js/domain/verdict.js'));
D.buildAnswer = require('../js/domain/explainer.js').buildAnswer;
D.chooseChart = require('../js/domain/explainer.js').chooseChart;
Object.assign(D, require('../js/domain/country-stats.js').countryStats);

const { createSampleSource } = require('../js/adapters/sample-source.js');
const { createCompare } = require('../js/application/compare.js');
globalThis.WSTDomain = D;

/* Two made-up brands, so the test never depends on the sample data file. */
const demo = {
    entities: {
        alpha: { name: 'Alpha', type: 'brand', mentions: 600, sentiment: 12, velocity: 140, commentRatio: 30, peer: 'Beta' },
        beta: { name: 'Beta', type: 'brand', mentions: 400, sentiment: 4, velocity: 80, commentRatio: 20 }
    },
    matchups: { brand: ['Alpha', 'Beta'], product: [] },
    posts: []
};

test('splitting a query finds the names', () => {
    assert.deepStrictEqual(D.parsePromptEntities('Alpha vs Beta'), ['Alpha', 'Beta']);
});

test('an unknown name is marked unknown', () => {
    const entity = D.resolveEntity('Zeta', demo.entities, 'brand');
    assert.strictEqual(entity.unknown, true);
});

test('ask for one name and it suggests a rival', () => {
    const source = createSampleSource(demo, D);
    const compare = createCompare(source, D);
    const result = compare.run('Alpha', 'brand');
    assert.strictEqual(result.kind, 'needTwo');
    assert.strictEqual(result.rival, 'Beta');
});

test('two known names compare cleanly', () => {
    const source = createSampleSource(demo, D);
    const compare = createCompare(source, D);
    const result = compare.run('Alpha vs Beta', 'brand');
    assert.strictEqual(result.kind, 'ok');
    assert.strictEqual(result.profiles.length, 2);
});

test('shares add up and the leader is first', () => {
    const profiles = [demo.entities.alpha, demo.entities.beta];
    const { ranked, total } = D.rankShares(profiles);
    assert.strictEqual(total, 1000);
    assert.strictEqual(ranked[0].e.name, 'Alpha');
    assert.strictEqual(ranked[0].pct, 60);
});

test('two names get the donut chart, three get bars', () => {
    assert.strictEqual(D.chooseChart(2), 'donut');
    assert.strictEqual(D.chooseChart(3), 'bars');
    assert.strictEqual(D.chooseChart(0), 'none');
});

test('the written answer uses the numbers it was given', () => {
    const answer = D.buildAnswer([demo.entities.alpha, demo.entities.beta], 7);
    assert.strictEqual(answer.chart, 'donut');
    assert.match(answer.answer, /Alpha 60%/);
    assert.match(answer.answer, /7 saved posts/);
});

test('map counts are the same every run', () => {
    const regions = { isSample: true, counts: { PH: 96200 } };
    assert.strictEqual(D.usersFor(regions, 'PH'), 96200);
    assert.strictEqual(D.formatCount(96200), '96,200');
    assert.strictEqual(D.labelFor(regions, 'Philippines', 'PH'), 'Philippines \u2014 96,200 users');
    assert.strictEqual(D.usersFor(regions, 'ZZ'), D.usersFor(regions, 'ZZ'));
});
