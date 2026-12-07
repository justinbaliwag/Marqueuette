/* Domain matrix: the same research pipeline over many kinds of question.
   Mocked: no network, no model. A rule that only works for one domain or one
   example (a hardcoded word list, a brand name in code) fails here. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createQuestionAnswer } = require('../server/use-cases/answer-question');
const { selectSections } = require('../server/adapters/wikipedia');
const { factLines } = require('../server/adapters/wikidata');

/* Each row: two entities, a fact Wikidata would hold for each, and a section
   only the full article (not its lead) contains. Made-up text, real shapes. */
const DOMAINS = [
    { domain: 'PH fast food', entities: ['Jollibee', 'Mang Inasal'], fact: 'Inception: 1978.', section: 'Menu: grilled chicken and rice.', question: 'Compare Jollibee and Mang Inasal' },
    { domain: 'beauty', entities: ['Rhode', 'Rare Beauty'], fact: 'Founded by: Hailey Bieber.', section: 'Products: peptide lip treatments.', question: 'Rhode vs Rare Beauty' },
    { domain: 'sports', entities: ['Barangay Ginebra', 'San Miguel Beermen'], fact: 'Head coach: Tim Cone.', section: 'History: twelve league championships.', question: 'Which is better, Barangay Ginebra or San Miguel Beermen?' },
    { domain: 'cities', entities: ['Cebu City', 'Davao City'], fact: 'Population: 964,169 (2020).', section: 'Economy: business process outsourcing hub.', question: 'Should I move to Cebu City or Davao City?' },
    { domain: 'finance apps', entities: ['GCash', 'Maya'], fact: 'Owned by: Mynt.', section: 'Services: bills payment and savings.', question: 'GCash or Maya for daily payments?' },
    { domain: 'software', entities: ['Figma', 'Sketch'], fact: 'Developer: Figma, Inc..', section: 'Features: real-time collaboration in the browser.', question: 'Figma vs Sketch for design teams' }
];

const slug = name => name.toLowerCase().replace(/\W+/g, '-');

/* Builds a pipeline whose sources come only from the fixture row. */
function pipeline(row, seen = {}) {
    return createQuestionAnswer({
        async search(term) {
            const name = row.entities.find(entity => term.startsWith(entity));
            if (!name) return [];
            return [{ id: 'wiki-' + slug(name), provider: 'Wikipedia', title: name, url: 'https://example.org/' + slug(name),
                excerpt: name + ' is an organization.', searchTerm: name }];
        },
        async loadExtracts(sources, terms) {
            seen.terms = terms;
            return sources.map(source => ({ ...source, introduction: source.title + ' lead.\n\n' + row.section, wikibaseItem: 'Q1' }));
        },
        async loadFacts(sources) {
            return sources.map(source => ({ id: 'wd-' + slug(source.title), provider: 'Wikidata', title: source.title,
                url: 'https://example.org/wd', excerpt: row.fact, searchTerm: source.searchTerm }));
        },
        async generate(input) {
            if (input.claims) return { accepted: input.claims.map(claim => claim.id) };
            if (!input.sources) {
                return { queries: row.entities, aspect: '', newsEntities: [], discussionEntities: [], pageviewTitles: [], pageviewDays: 30 };
            }
            seen.context = input.sources;
            const sectionText = row.section.split(': ')[1].replace(/\.$/, '');
            return {
                findings: row.entities.flatMap(name => [
                    { text: `${name} entry lists ${row.fact.replace(/\.$/, '')}`, evidence: [{ id: 'wd-' + slug(name), quote: row.fact }] },
                    { text: `${name} article describes ${sectionText}`, evidence: [{ id: 'wiki-' + slug(name), quote: sectionText }] }
                ]),
                recommendations: []
            };
        }
    });
}

for (const row of DOMAINS) {
    test(`[${row.domain}] full-article sections and Wikidata facts reach the model and survive grounding`, async () => {
        const seen = {};
        const result = await pipeline(row, seen)(row.question);
        assert.ok(seen.context.some(source => source.provider === 'Wikidata'), 'Wikidata facts are in the model context');
        assert.ok(seen.context.some(source => source.introduction?.includes(row.section)), 'a non-lead section is in the model context');
        assert.match(seen.terms, new RegExp(row.question.slice(0, 10)), 'the question steers section choice');
        assert.ok(result.findings.length >= 4, `expected 4 findings, got ${result.findings.length}`);
        assert.ok(result.sources.some(source => source.provider === 'Wikidata'), 'a cited Wikidata source is listed');
        assert.doesNotMatch(result.notice || '', /No relevant evidence was found for/, 'both entities are covered');
        assert.notEqual(result.status, 'insufficient');
    });

    test(`[${row.domain}] renaming the entities to nonsense names changes nothing`, async () => {
        const original = await pipeline(row)(row.question);
        const renamed = { ...row, entities: ['Zorblax', 'Quenta Vell'] };
        renamed.question = row.question.replace(row.entities[0], 'Zorblax').replace(row.entities[1], 'Quenta Vell');
        const result = await pipeline(renamed)(renamed.question);
        assert.equal(result.status, original.status);
        assert.equal(result.findings.length, original.findings.length);
        assert.equal(result.sources.length, original.sources.length);
    });
}

test('a subjective superlative in any domain gets the "no source can name a winner" notice', { todo: 'Phase 3: replace the food-only subjectivePattern with the planner question type' }, async () => {
    for (const question of ['Which smells best, Rhode or Rare Beauty?', 'Is Cebu City or Davao City more livable?', 'Is Figma or Sketch more intuitive?']) {
        const row = DOMAINS.find(d => question.includes(d.entities[0]));
        const result = await pipeline(row)(question);
        assert.match(result.notice || '', /cannot name a winner/, question);
    }
});

test('section picker keeps the lead and the sections that match the question, in any domain', () => {
    const article = [
        'Lead paragraph about the subject.',
        '== History ==', 'Started in 1990.',
        '== Economy ==', 'Tourism and outsourcing drive growth.',
        '== Squad ==', 'Twelve players and a coach.',
        '== See also ==', 'Other things.',
        '== References ==', 'Citations.'
    ].join('\n');
    const city = selectSections(article, 'Which city has the stronger economy?');
    assert.match(city, /^Lead paragraph/);
    assert.match(city, /Economy: Tourism/);
    assert.doesNotMatch(city, /See also|References|Citations/);
    const team = selectSections(article, 'How big is the squad?');
    assert.match(team, /Squad: Twelve players/);
    // With no matching words, common sections still come through.
    assert.match(selectSections(article, ''), /History: Started in 1990/);
    assert.equal(selectSections('', 'anything'), '');
});

test('Wikidata facts read the same properties for a company, a city and a team; unreferenced numbers are dropped', () => {
    const labels = new Map([['Q10', 'Pasig'], ['Q11', 'Philippines'], ['Q12', 'Tim Cone']]);
    const ref = [{ snaks: {} }];
    const company = factLines({ claims: {
        P571: [{ mainsnak: { datavalue: { value: { time: '+1978-01-28T00:00:00Z' } } } }],
        P159: [{ mainsnak: { datavalue: { value: { id: 'Q10' } } } }],
        P1128: [{ mainsnak: { datavalue: { value: { amount: '+34000' } } } }]
    } }, labels);
    assert.deepEqual(company, ['Inception: 1978-01-28.', 'Headquarters location: Pasig.']);
    const city = factLines({ claims: {
        P17: [{ mainsnak: { datavalue: { value: { id: 'Q11' } } } }],
        P1082: [{ mainsnak: { datavalue: { value: { amount: '+964169' } } }, references: ref,
            qualifiers: { P585: [{ datavalue: { value: { time: '+2020-00-00T00:00:00Z' } } }] } }]
    } }, labels);
    assert.deepEqual(city, ['Country: Philippines.', 'Population: 964,169 (2020).']);
    const team = factLines({ claims: { P286: [{ mainsnak: { datavalue: { value: { id: 'Q12' } } } }] } }, labels);
    assert.deepEqual(team, ['Head coach: Tim Cone.']);
});

/* Chart choice: the planner only labels intent; code picks the chart from the
   label and the data that came back. Two different entity pairs, three intents. */
const { createAttentionComparison } = require('../server/use-cases/compare-attention');

function chartPipeline(pair, intent, metric = '') {
    const views = { [pair[0]]: 40, [pair[1]]: 10 };
    const compareAttention = createAttentionComparison({
        now: () => Date.parse('2026-12-07T00:00:00Z'),
        async resolveArticles(titles) { return titles.map((title, i) => ({ title, pageid: i + 1 })); },
        async loadPageviews(title, start) {
            const base = Date.parse(start.slice(0, 4) + '-' + start.slice(4, 6) + '-' + start.slice(6, 8) + 'T00:00:00Z');
            const items = Array.from({ length: 30 }, (_, d) => ({
                timestamp: new Date(base + d * 86_400_000).toISOString().slice(0, 10).replaceAll('-', '') + '00',
                views: views[title] + d
            }));
            return { url: 'https://example.org/views/' + slug(title), items };
        }
    });
    return createQuestionAnswer({
        compareAttention,
        async search(term) {
            const name = pair.find(entity => term.startsWith(entity));
            return name ? [{ id: 'wiki-' + slug(name), provider: 'Wikipedia', title: name, url: 'https://example.org/' + slug(name),
                excerpt: name + ' is a well known organization.', searchTerm: term }] : [];
        },
        async generate(input) {
            if (input.claims) return { accepted: input.claims.map(claim => claim.id) };
            if (!input.sources) return { queries: pair, aspect: metric, intent, metric, newsEntities: [], discussionEntities: [], pageviewTitles: [], pageviewDays: 30 };
            const views = input.sources.find(source => source.id === 'wikimedia-views');
            return {
                findings: views ? [{ text: `${pair[0]} drew the most article views`, evidence: [{ id: 'wikimedia-views', quote: views.excerpt.split('. ')[1] }] }] : [],
                recommendations: []
            };
        }
    });
}

for (const pair of [['Jollibee', 'Mang Inasal'], ['Figma', 'Sketch']]) {
    test(`[chart ${pair.join(' vs ')}] a totals question gets bars, with code-computed ranking the writer can cite`, async () => {
        const result = await chartPipeline(pair, 'total', 'popularity')(`Which is more popular, ${pair[0]} or ${pair[1]}?`);
        assert.equal(result.chart.type, 'bars');
        assert.equal(result.chart.unit, 'article views');
        assert.deepEqual(result.attention.ranking.map(row => row.title), pair);
        assert.equal(result.attention.ranking[1].behindLeader, 900);
        assert.ok(result.findings.some(f => f.citations.includes('wikimedia-views')), 'writer cites the chart numbers');
    });

    test(`[chart ${pair.join(' vs ')}] a trend question gets a line from the daily series`, async () => {
        const result = await chartPipeline(pair, 'trend', 'interest')(`How has interest in ${pair[0]} and ${pair[1]} changed over the last 30 days?`);
        assert.equal(result.chart.type, 'line');
        assert.equal(result.attention.rows[0].daily.length, 30);
        assert.equal(result.chart.start, result.attention.start);
        // Mock views rise by 1 a day: first 7 days vs last 7 days is computed by code.
        const row = result.attention.rows[0];
        assert.equal(row.firstWeek, 7 * 40 + 21);
        assert.equal(row.lastWeek, 7 * 40 + 7 * 23 + 21);
        assert.equal(row.changePct, Math.round((row.lastWeek - row.firstWeek) / row.firstWeek * 100));
    });

    test(`[chart ${pair.join(' vs ')}] "sold more" gets the gap note, never a chart of a proxy`, async () => {
        const result = await chartPipeline(pair, 'gap', 'sales')(`Which sold more, ${pair[0]} or ${pair[1]}?`);
        assert.equal(result.chart.type, 'gap');
        assert.match(result.chart.note, /No connected source publishes sales/);
        assert.equal(result.attention, undefined);
    });
}

test('a page found by an alias search covers the typed name (no false "No relevant evidence")', async () => {
    const answer = createQuestionAnswer({
        async search(term) {
            return term.startsWith('MacBook M5')
                ? [{ id: 'wiki-m5', provider: 'Wikipedia', title: 'Apple M5', url: 'https://example.org/m5', excerpt: 'The M5 chip powers the 14-inch MacBook Pro.', searchTerm: term }]
                : [{ id: 'wiki-loq', provider: 'Wikipedia', title: 'Lenovo LOQ', url: 'https://example.org/loq', excerpt: 'LOQ laptops are budget versions of the Legion series.', searchTerm: term }];
        },
        async generate(input) {
            if (input.claims) return { accepted: input.claims.map(claim => claim.id) };
            if (!input.sources) return { queries: ['Lenovo LOQ', 'MacBook M5'], aspect: 'value', intent: 'none', metric: '', newsEntities: [], discussionEntities: [], pageviewTitles: [], pageviewDays: 30 };
            return { findings: [
                { text: 'LOQ laptops are budget versions of the Legion series.', evidence: [{ id: 'wiki-loq', quote: 'LOQ laptops are budget versions of the Legion series' }] },
                { text: 'The M5 chip powers the 14-inch MacBook Pro.', evidence: [{ id: 'wiki-m5', quote: 'The M5 chip powers the 14-inch MacBook Pro' }] }
            ], recommendations: [] };
        }
    });
    const result = await answer('Should I buy Lenovo LOQ or MacBook M5 in 2026?');
    assert.equal(result.findings.length, 2);
    assert.doesNotMatch(result.notice || '', /No relevant evidence was found for/);
});

test('when the planner labels intent "none", code still picks bars for "more popular" and a line for "changed over 30 days"', async () => {
    const pair = ['Lenovo LOQ', 'MacBook M5'];
    const popular = await chartPipeline(pair, 'none')('Which is more popular, Lenovo LOQ or MacBook M5?');
    assert.equal(popular.chart.type, 'bars');
    const trend = await chartPipeline(pair, 'none')('How has interest in Lenovo LOQ and MacBook M5 changed over the last 30 days?');
    assert.equal(trend.chart.type, 'line');
});
