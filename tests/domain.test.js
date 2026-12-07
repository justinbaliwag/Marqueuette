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
    const { ranked, shares, total } = D.rankShares(profiles);
    assert.strictEqual(total, 1000);
    assert.strictEqual(ranked[0].e.name, 'Alpha');
    assert.strictEqual(ranked[0].pct, 60);
    // `shares` keeps the order given, so a caller can look one entity up.
    assert.deepStrictEqual(shares.map(s => s.e.name), ['Alpha', 'Beta']);
});

test('shares always total 100, and can read any one metric', () => {
    const three = [{ mentions: 10 }, { mentions: 10 }, { mentions: 10 }];
    const sum = list => D.rankShares(list).shares.reduce((s, r) => s + r.pct, 0);
    assert.strictEqual(sum(three), 100);
    assert.strictEqual(sum([{ mentions: 1 }, { mentions: 2 }]), 100);
    assert.deepStrictEqual(D.rankShares(three).shares.map(s => s.pct), [34, 33, 33]);
    // No volume at all: no shares to hand out, and no divide-by-zero.
    assert.deepStrictEqual(D.rankShares([{ mentions: 0 }, { mentions: 0 }]).shares.map(s => s.pct), [0, 0]);

    const engage = D.rankShares([{ mentions: 10, eng: 1 }, { mentions: 10, eng: 3 }], e => e.eng);
    assert.deepStrictEqual(engage.shares.map(s => s.pct), [25, 75]);
    assert.strictEqual(engage.total, 4);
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

test('"or" joins two names, and questions are told apart from matchups', () => {
    assert.deepStrictEqual(D.parsePromptEntities('Jollibee or McDo'), ['Jollibee', 'McDo']);
    const reported = 'Which has the crunchiest chicken mcdonals philippines or jollibee philippines?';
    assert.strictEqual(D.looksLikeQuestion(reported), true);
    assert.strictEqual(D.looksLikeQuestion('How do Jollibee and McDo compare'), true);
    assert.strictEqual(D.looksLikeQuestion('best fried chicken chain in metro manila'), true);
    assert.strictEqual(D.looksLikeQuestion('Jollibee vs McDo'), false);
    assert.strictEqual(D.looksLikeQuestion('Compare KKOPI, BigBrew and JustCoffee'), false);
    assert.strictEqual(D.looksLikeQuestion('Taco Bell vs Chipotle'), false);
    assert.strictEqual(D.looksLikeQuestion(''), false);
});

test('breadcrumb label truncates past 40 characters and keeps the full title', () => {
    const D = require('../js/domain/matchup');
    assert.deepEqual(D.crumbLabel('Jollibee vs McDo'), { text: 'Jollibee vs McDo', full: 'Jollibee vs McDo' });
    const long = 'Jollibee vs McDo vs KFC vs Mang Inasal vs X'; // 43 chars
    const c = D.crumbLabel(long);
    assert.equal(c.full, long);
    assert.ok(c.text.length <= 40);
    assert.ok(c.text.endsWith('…'));
    assert.equal(D.crumbLabel('x'.repeat(40)).text, 'x'.repeat(40));
});
