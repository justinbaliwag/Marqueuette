const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createQuestionAnswer } = require('../server/use-cases/answer-question');

const now = () => Date.parse('2026-12-05T12:00:00Z');
const plan = {
    queries: ['Jollibee'], aspect: 'announcements', newsEntities: ['Jollibee'],
    discussionEntities: [], pageviewTitles: []
};
const news = {
    id: 'news-1', provider: 'GDELT', title: 'A history of Filipino food',
    excerpt: 'Jollibee is a Filipino chain that opened its first store on January 2, 1978.',
    indexedAt: '2026-12-05T10:00:00Z'
};

test('a current index hit about the right brand but wrong event is withheld after verification', async () => {
    const question = 'What expansion did Jollibee announce in the past 24 hours?';
    let calls = 0;
    const answer = createQuestionAnswer({
        now, search: async () => [], searchNews: async () => [news],
        async generate(input, instructions) {
            calls += 1;
            if (input.claims) {
                assert.equal(input.question, question);
                assert.equal(input.asOf, new Date(now()).toISOString());
                assert.match(instructions, /directly answer the original question/);
                assert.match(instructions, /never proof of when an announcement/);
                return { accepted: [] };
            }
            if (!input.sources) return plan;
            return { findings: [{
                text: 'The chain opened a first store decades ago.',
                evidence: [{ id: news.id, quote: 'opened its first store on January 2, 1978' }]
            }] };
        }
    });
    const result = await answer(question);
    assert.equal(calls, 3);
    assert.equal(result.status, 'insufficient');
    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.sources, []);
    assert.match(result.notice, /No relevant evidence/);
});

test('a name match cannot rescue a dated discussion outside the requested window', async () => {
    const question = 'What did Hacker News commenters say about Ollama privacy in the last seven days?';
    const answer = createQuestionAnswer({
        now, search: async () => [],
        async searchDiscussions(term, constraints) {
            assert.equal(term, 'Ollama');
            assert.deepEqual(constraints, { aspect: 'privacy', sinceDays: 7 });
            return [
                { id: 'hn-1', provider: 'Hacker News', publishedAt: '2024-04-01T00:00:00Z' },
                { id: 'hn-2', provider: 'Hacker News', publishedAt: 'unknown' }
            ];
        },
        async generate(input) {
            assert.equal(input.sources, undefined);
            return { ...plan, aspect: 'privacy', queries: ['Ollama'], newsEntities: [], discussionEntities: ['Ollama'] };
        }
    });
    const result = await answer(question);
    assert.equal(result.status, 'insufficient');
    assert.deepEqual(result.findings, []);
    assert.match(result.notice, /requested time window/);
});

test('a mention of the rival elsewhere in a cited article does not complete a one-sided comparison', async () => {
    const answer = createQuestionAnswer({
        now,
        async search() {
            return [{
                id: 'wiki-alpha', provider: 'Wikipedia', title: 'Alpha',
                excerpt: 'Alpha runs inference locally without sending prompts to a server. Beta offers a desktop theme.'
            }];
        },
        async generate(input) {
            if (input.claims) return { accepted: [0] };
            if (!input.sources) return { ...plan, aspect: 'privacy', queries: ['Alpha', 'Beta'], newsEntities: [] };
            return { findings: [{
                text: 'Alpha can process prompts without a remote server.',
                evidence: [{ id: 'wiki-alpha', quote: 'runs inference locally without sending prompts to a server' }]
            }] };
        }
    });
    const result = await answer('How do Alpha and Beta differ in privacy?');
    assert.equal(result.status, 'partial');
    assert.equal(result.findings.length, 1);
    assert.match(result.notice, /No relevant evidence was found for Beta/);
});

test('rejecting an attributed Hacker News quote leaves no link or finding', async () => {
    const quote = 'Ollama has a nice looking icon on my taskbar.';
    const answer = createQuestionAnswer({
        now, search: async () => [],
        searchDiscussions: async () => [{
            id: 'hn-1', provider: 'Hacker News', excerpt: quote, searchTerm: 'Ollama'
        }],
        async generate(input) {
            if (input.claims) {
                assert.match(input.claims[0].text, /Hacker News commenter/);
                return { accepted: [] };
            }
            if (!input.sources) return { ...plan, aspect: 'privacy', queries: ['Ollama'], newsEntities: [], discussionEntities: ['Ollama'] };
            return { findings: [{ text: 'The commenter liked the Ollama icon.', evidence: [{ id: 'hn-1', quote }] }] };
        }
    });
    const result = await answer('What did Hacker News say about Ollama privacy?');
    assert.equal(result.status, 'insufficient');
    assert.deepEqual(result.sources, []);
    assert.deepEqual(result.findings, []);
});

test('unrequested metrics in a model plan cannot turn a question into an unrelated measured answer', async () => {
    const answer = createQuestionAnswer({
        now, search: async () => [],
        compareAttention() { throw new Error('Page views were not requested'); },
        async generate(input) {
            assert.equal(input.sources, undefined);
            return {
                ...plan, queries: ['Jollibee'], aspect: 'brand history', newsEntities: [],
                pageviewTitles: ['Jollibee']
            };
        }
    });
    const result = await answer('What is Jollibee known for?');
    assert.equal(result.status, 'insufficient');
    assert.equal(result.attention, null);
    assert.deepEqual(result.findings, []);
});

test('an index timestamp alone cannot date a reported announcement', async () => {
    const snippet = 'Jollibee signed a local athlete as its new brand ambassador.';
    const answer = createQuestionAnswer({
        now, search: async () => [],
        searchNews: async () => [{ ...news, excerpt: snippet }],
        async generate(input) {
            assert.equal(input.claims, undefined, 'The undated claim must not reach the verifier');
            if (!input.sources) return plan;
            return { findings: [{
                text: 'Jollibee announced a new brand ambassador.',
                evidence: [{ id: news.id, quote: snippet }]
            }] };
        }
    });
    const result = await answer('What did Jollibee announce in the past 24 hours?');
    assert.equal(result.status, 'insufficient');
    assert.deepEqual(result.sources, []);
    assert.deepEqual(result.findings, []);
});

test('an upstream outage remains distinguishable from no relevant results', async () => {
    const answer = createQuestionAnswer({
        now, search: async () => [],
        async searchNews() { throw new Error('provider failure'); },
        async generate() { return plan; }
    });
    const result = await answer('What did Jollibee announce in the past 7 days?');
    assert.equal(result.status, 'partial');
    assert.match(result.notice, /could not be reached/);
    assert.doesNotMatch(result.notice, /No relevant evidence was found/);
    assert.deepEqual(result.sources, []);
});

test('an on-topic announcement can answer part of a window that the index cannot fully cover', async () => {
    const quote = 'On December 5, Jollibee announced a new Davao location.';
    const answer = createQuestionAnswer({
        now, search: async () => [],
        searchNews: async () => [{ ...news, excerpt: quote }],
        async generate(input) {
            if (input.claims) return { accepted: [0] };
            if (!input.sources) return plan;
            return { findings: [{ text: 'Jollibee announced a new Davao location.', evidence: [{ id: news.id, quote }] }] };
        }
    });
    const result = await answer('What did Jollibee announce in the past 7 days?');
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.findings.map(item => item.citations), [[news.id]]);
    assert.match(result.notice, /past 24 hours only/);
});
