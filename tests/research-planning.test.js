const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createQuestionAnswer } = require('../server/use-cases/answer-question');

const rows = titles => ({ start: '2026-11-01', end: '2026-11-30', complete: true, leader: titles[0],
    rows: titles.map((title, i) => ({ requestedTitle: title, title, views: 100 - i, status: 'complete' })) });

function build(overrides = {}) {
    const calls = { search: 0, news: 0, attention: [] };
    const answer = createQuestionAnswer({
        async generate(ctx, ins) {
            if (ctx.claims) return { accepted: [] };
            if (ctx.sources) throw new Error('model answer must not run');
            return overrides.plan;
        },
        async search(term) { calls.search++; return [{ id: 'wiki-' + term, provider: 'Wikipedia', title: term, excerpt: term + ' text' }]; },
        async searchNews(terms) { calls.news++; if (overrides.newsError) throw new Error('429'); return overrides.news || []; },
        async compareAttention(titles, days) { calls.attention.push([titles, days]); return rows(titles); },
        ...overrides.deps
    });
    return { answer, calls };
}
const plan = extra => ({ queries: [], aspect: '', newsEntities: [], discussionEntities: [],
    pageviewTitles: [], pageviewDays: 30, ...extra });

test('"attention" on Wikipedia for three named entities charts measured views without background claims', async () => {
    const { answer, calls } = build({ plan: plan({ queries: ['Jollibee', 'KFC', 'Burger King'], aspect: 'overview', pageviewTitles: ['Jollibee', 'KFC', 'Burger King'] }) });
    const result = await answer('Over the last 30 days, how much attention did the English Wikipedia articles for Jollibee, KFC, and Burger King get?');
    assert.deepEqual(calls.attention, [[['Jollibee', 'KFC', 'Burger King'], 30]]);
    assert.equal(calls.search, 0);
    assert.equal(result.attention.contextual, undefined);
    assert.equal(result.status, 'answered');
});

test('a paraphrase without "vs" and a stated day count overrides the model day count', async () => {
    const { answer, calls } = build({ plan: plan({ queries: ['Jollibee', 'Chowking'], aspect: 'Wikipedia', pageviewDays: 30 }) });
    const result = await answer('Is Jollibee more popular than Chowking on English Wikipedia over the past 14 days?');
    assert.equal(calls.attention[0][1], 14);
    assert.equal(result.attention.rows.length, 2);
});

test('a multiline question over 500 characters keeps entity names and the requested window', async () => {
    const filler = 'Context for the team: we are preparing a quarterly briefing.\n'.repeat(10);
    const { answer, calls } = build({ plan: plan({ queries: ['Jollibee', 'KFC'], aspect: 'Wikipedia views', pageviewTitles: ['Jollibee', 'KFC'] }) });
    const question = filler + 'Compare Wikipedia pageviews for Jollibee and KFC over the last 7 days.';
    assert.ok(question.length > 500);
    await answer(question);
    assert.deepEqual(calls.attention, [[['Jollibee', 'KFC'], 7]]);
});

test('an unsupported metric returns a notice, no retrieval and no substituted chart', async () => {
    const { answer, calls } = build({ plan: plan({ queries: ['Jollibee', "McDonald's"], aspect: 'revenue' }) });
    const result = await answer("Which earned more revenue last year, Jollibee or McDonald's?");
    assert.equal(result.status, 'insufficient');
    assert.match(result.notice, /No connected source measures revenue/);
    assert.equal(result.attention, undefined);
    assert.equal(calls.search + calls.news, 0);
});

test('an unavailable news source gives a clear account and never an absence claim', async () => {
    const { answer } = build({ newsError: true, plan: plan({ queries: ['Jollibee'], newsEntities: ['Jollibee'], aspect: 'announcements' }) });
    const result = await answer('What did Jollibee announce in the past 24 hours?');
    assert.equal(result.status, 'partial');
    assert.match(result.notice, /could not be reached/);
    assert.deepEqual(result.findings, []);
});

test('empty or unrelated news says no indexed coverage was found', async () => {
    const unrelated = [{ id: 'news-1', provider: 'GDELT', title: 'Space Jam', url: 'https://x.test/', excerpt: 'Hoops history' }];
    const { answer } = build({ news: unrelated, plan: plan({ queries: ['Jollibee'], aspect: 'announcements' }) });
    const result = await answer('What did Jollibee announce in the past 24 hours?');
    assert.equal(result.status, 'insufficient');
    assert.match(result.notice, /no indexed coverage was found, not that nothing happened/);
    assert.deepEqual(result.sources, []);
});

test('absence claims are dropped even if the verifier would accept them', async () => {
    const news = [{ id: 'news-1', provider: 'GDELT', title: 'Jollibee opens store', url: 'https://x.test/a', excerpt: 'On December 5, Jollibee announced it opened a new store in Manila.' }];
    const answer = createQuestionAnswer({
        async generate(ctx) {
            if (ctx.claims) return { accepted: ctx.claims.map(c => c.id) };
            if (ctx.sources) return { findings: [
                { text: 'Jollibee announced no recent news.', evidence: [{ id: 'news-1', quote: 'Jollibee announced it opened a new store' }] },
                { text: 'Jollibee opened a new store in Manila.', evidence: [{ id: 'news-1', quote: 'On December 5, Jollibee announced it opened a new store in Manila.' }] }], recommendations: [] };
            return plan({ queries: ['Jollibee'], newsEntities: ['Jollibee'] });
        },
        async search() { return []; },
        async searchNews() { return news; }
    });
    const result = await answer('What did Jollibee announce in the past 24 hours?');
    assert.deepEqual(result.findings.map(f => f.text), ['Jollibee opened a new store in Manila.']);
});

test('found but unverified news is never promoted into a finding', async () => {
    const news = [{ id: 'news-1', provider: 'GDELT', title: 'Jollibee food history', url: 'https://x.test/a', excerpt: 'A feature about Jollibee and Filipino cooking.' }];
    const answer = createQuestionAnswer({
        async generate(ctx) {
            if (ctx.claims) return { accepted: [] };
            if (ctx.sources) return { findings: [], recommendations: [] };
            return plan({ queries: ['Jollibee'], newsEntities: ['Jollibee'] });
        },
        async search() { return []; },
        async searchNews() { return news; }
    });
    const result = await answer('What did Jollibee announce in the past 24 hours?');
    assert.equal(result.status, 'insufficient');
    assert.deepEqual(result.findings, []);
    assert.match(result.notice, /No relevant evidence was found/);
});

test('a planner that drops a named entity is corrected from the extracted names', async () => {
    const { answer, calls } = build({ plan: plan({ queries: ['Jollibee', 'KFC'], aspect: 'Wikipedia views', pageviewTitles: ['Jollibee'], pageviewDays: 7 }) });
    await answer('Which got more Wikipedia views this week, Jollibee or KFC?');
    assert.deepEqual(calls.attention, [[['Jollibee', 'KFC'], 7]]);
});

test('"sells more" is treated as an unmeasured sales question', async () => {
    const { answer, calls } = build({ plan: plan({ queries: ["McDonald's", 'Burger King'], aspect: 'sales' }) });
    const result = await answer("Which sells more burgers, McDonald's or Burger King?");
    assert.match(result.notice, /No connected source measures sales\./);
    assert.equal(calls.search, 0);
});

test('a bare name is not a finding, and an unanswerable question explains what can be verified', async () => {
    const answer = createQuestionAnswer({
        async generate(ctx) {
            if (ctx.claims) return { accepted: ctx.claims.map(c => c.id) };
            if (ctx.sources) return { findings: [{ text: 'KFC', evidence: [{ id: 'wiki-KFC', quote: 'KFC is a fast food chain' }] }], recommendations: [] };
            return plan({ queries: ['KFC', 'Jollibee'], aspect: 'chicken warmth' });
        },
        async search(term) { return [{ id: 'wiki-' + term, provider: 'Wikipedia', title: term, excerpt: term + ' is a fast food chain' }]; }
    });
    const result = await answer('Which brand serves the warmest chicken after 20 minutes, KFC or Jollibee?');
    assert.deepEqual(result.findings, []);
    assert.equal(result.status, 'insufficient');
    assert.match(result.notice, /No relevant evidence was found/);
});

test('brands invented for a question that names none are not researched', async () => {
    const { answer, calls } = build({ plan: plan({ queries: ["McDonald's", 'KFC', 'Jollibee'], aspect: 'warmest chicken' }) });
    const result = await answer('Which brand serves the most warmest chicken after 20 minutes?');
    assert.match(result.notice, /Name the brands or products to compare/);
    assert.equal(calls.search, 0);
});

test('a claim that restates the question without quoted support is rejected', async () => {
    const answer = createQuestionAnswer({
        async generate(ctx) {
            if (ctx.claims) return { accepted: ctx.claims.map(c => c.id) };
            if (ctx.sources) return { findings: [
                { text: 'KFC serves the warmest chicken after 20 minutes', evidence: [{ id: 'wiki-KFC', quote: 'KFC is a fast food chain' }] },
                { text: 'KFC is a fast food chain specializing in fried chicken', evidence: [{ id: 'wiki-KFC', quote: 'KFC is a fast food chain specializing in fried chicken' }] }], recommendations: [] };
            return plan({ queries: ['KFC', 'Jollibee'], aspect: 'chicken warmth' });
        },
        async search(term) { return [{ id: 'wiki-' + term, provider: 'Wikipedia', title: term, excerpt: term + ' is a fast food chain specializing in fried chicken' }]; }
    });
    const result = await answer('Does KFC or Jollibee serve the warmest chicken after 20 minutes?');
    assert.deepEqual(result.findings.map(f => f.text), ['KFC is a fast food chain specializing in fried chicken']);
});
