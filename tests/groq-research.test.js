const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createGroq } = require('../server/adapters/groq');
const { createQuestionAnswer } = require('../server/use-cases/answer-question');

const PLAN = {
    queries: ['Jollibee', 'KFC'], aspect: 'food', newsEntities: [], discussionEntities: [],
    pageviewTitles: [], pageviewDays: 30
};

/* The two passages the test inspects itself, so a surviving claim can be
   checked against the words that are really there. */
const PASSAGES = {
    Jollibee: 'Jollibee is a Philippine multinational chain of fast food restaurants known for Chickenjoy fried chicken.',
    KFC: 'KFC is an American fast food restaurant chain that specializes in fried chicken.'
};

/* A controlled Groq: real adapter, scripted replies, no network. The reply is
   chosen by the schema the adapter asked for, which is how production tells
   the planner, writer and verifier calls apart. */
function groqResearch({ answer, quotaOn = null, plan = PLAN, retrieval = {} } = {}) {
    const calls = [];
    const generate = createGroq({
        apiKey: 'test-key-not-real',
        onCall(record) { calls.push(record); },
        async fetchImpl(url, init) {
            const body = JSON.parse(init.body);
            const schema = body.response_format.json_schema?.name || 'json_object';
            const context = JSON.parse(body.messages[1].content);
            const refused = typeof quotaOn === 'function'
                ? quotaOn(schema, calls.filter(call => call.schema === schema).length)
                : schema === quotaOn;
            if (refused) {
                return { ok: false, status: 429, headers: { get: name => (name === 'retry-after' ? '60' : null) }, json: async () => ({}) };
            }
            const reply = schema === 'research_plan' ? plan
                : schema === 'cited_answer' ? answer
                    /* A permissive verifier: it accepts every claim handed to it,
                       so anything dropped was dropped by the app's own checks. */
                    : { accepted: context.claims.map(claim => claim.id) };
            return {
                ok: true, status: 200, headers: { get: () => null },
                json: async () => ({
                    usage: { prompt_tokens: 900, completion_tokens: 120, total_tokens: 1020 },
                    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reply) } }]
                })
            };
        }
    });
    const answerQuestion = createQuestionAnswer({
        generate,
        async search(term) {
            const name = term.split(' ')[0];
            return PASSAGES[name] ? [{ id: 'wiki-' + name, provider: 'Wikipedia', title: name, url: 'https://en.wikipedia.org/wiki/' + name, excerpt: PASSAGES[name] }] : [];
        },
        ...retrieval
    });
    return { answerQuestion, calls };
}

/* What the edge needs to answer 429: the refusal reaches the route intact,
   with its status and retry delay, instead of being turned into an answer. */
async function assertQuotaError(pending) {
    await assert.rejects(pending, error => {
        assert.equal(error.quota, true);
        assert.equal(error.status, 429);
        assert.equal(error.retryAfter, 60);
        return true;
    });
}

const QUESTION = 'How do Jollibee and KFC differ in their food?';

test('a Groq answer keeps the claim whose quote is really in the source and drops the invented one', async () => {
    const { answerQuestion, calls } = groqResearch({
        answer: {
            findings: [
                { text: 'Jollibee is known for its Chickenjoy fried chicken.', evidence: [{ id: 'wiki-Jollibee', quote: 'known for Chickenjoy fried chicken' }] },
                { text: 'KFC sells more chicken than Jollibee in the Philippines.', evidence: [{ id: 'wiki-KFC', quote: 'sells more chicken than Jollibee' }] }
            ],
            recommendations: []
        }
    });
    const result = await answerQuestion(QUESTION);

    assert.deepEqual(result.findings.map(finding => finding.text), ['Jollibee is known for its Chickenjoy fried chicken.']);
    const [quote] = result.findings[0].quotes;
    assert.equal(quote.id, 'wiki-Jollibee');
    /* The quote is a verbatim span of the passage this test wrote itself. */
    assert.ok(PASSAGES.Jollibee.includes(quote.quote));
    assert.deepEqual(result.findings[0].citations, ['wiki-Jollibee']);
    assert.equal(result.sources.find(source => source.id === 'wiki-Jollibee').url, 'https://en.wikipedia.org/wiki/Jollibee');

    /* Planner, writer and verifier: three calls, each with its tokens and
       its own latency recorded. */
    assert.deepEqual(calls.map(call => call.schema), ['research_plan', 'cited_answer', 'claim_review']);
    assert.ok(calls.every(call => call.status === 200 && call.tokens.totalTokens === 1020 && typeof call.ms === 'number'));
});

test('a quote that no source contains leaves no finding at all, whatever the model claims', async () => {
    const { answerQuestion } = groqResearch({
        answer: {
            findings: [{ text: 'Jollibee operates more branches than KFC worldwide.', evidence: [{ id: 'wiki-Jollibee', quote: 'operates more branches than KFC' }] }],
            recommendations: [{ text: 'If you want more branches, consider Jollibee.', evidence: [{ id: 'wiki-Jollibee', quote: 'operates more branches than KFC' }] }]
        }
    });
    const result = await answerQuestion(QUESTION);
    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.recommendations, []);
    assert.equal(result.status, 'insufficient');
});

test('a quota refusal on the planner surfaces as a quota error the edge can translate', async () => {
    const { answerQuestion } = groqResearch({ answer: { findings: [], recommendations: [] }, quotaOn: 'research_plan' });
    await assertQuotaError(answerQuestion(QUESTION));
});

test('a quota refusal on the claim verifier is a limit, not an answer with every claim dropped', async () => {
    const { answerQuestion } = groqResearch({
        answer: {
            findings: [{ text: 'Jollibee is known for its Chickenjoy fried chicken.', evidence: [{ id: 'wiki-Jollibee', quote: 'known for Chickenjoy fried chicken' }] }],
            recommendations: []
        },
        quotaOn: 'claim_review'
    });
    await assertQuotaError(answerQuestion(QUESTION));
});

test('a quota refusal while writing the answer is a limit even when discussion comments were retrieved', async () => {
    const { answerQuestion } = groqResearch({
        answer: { findings: [], recommendations: [] },
        quotaOn: 'cited_answer',
        retrieval: {
            async searchDiscussions(term) {
                return [{
                    id: 'hn-' + term, provider: 'Hacker News', searchTerm: term, title: term,
                    url: 'https://news.ycombinator.com/item?id=1', excerpt: 'The fried chicken there is consistently good.'
                }];
            }
        }
    });
    await assertQuotaError(answerQuestion('What do people on Hacker News say about Jollibee and KFC food?'));
});

test('a quota refusal while re-extracting pageview titles is a limit, not a silent fall back to the first plan', async () => {
    const { answerQuestion } = groqResearch({
        answer: { findings: [], recommendations: [] },
        plan: { ...PLAN, queries: ['Fast food chains'], aspect: 'views' },
        /* The refinement asks for the plan schema again, so only the second
           planner call is refused; the first one must still succeed. */
        quotaOn: (schema, earlier) => schema === 'research_plan' && earlier === 1,
        retrieval: { async compareAttention() { throw new Error('not reached'); } }
    });
    await assertQuotaError(answerQuestion('Which had more Wikipedia page views, Jollibee or KFC?'));
});
