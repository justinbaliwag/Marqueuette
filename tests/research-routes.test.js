const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');

const { createRoutes } = require('../server/edge/routes');
const { captureResearch } = require('../server/use-cases/research-snapshot');
const { createCompare } = require('../js/application/compare');
const { createSampleSource } = require('../js/adapters/sample-source');
const matchup = require('../js/domain/matchup');
const demoData = require('../js/data/demo-data');

const RUN_ID = '0f7d5b2e-9c3a-4a2b-8d41-6b1e2c3d4e5f';

/* A stand-in for the real auth module: the same four things the edge uses,
   with saved research kept per account so ownership can be checked. */
function stubAuth() {
    const runs = new Map();
    const key = (session, runId) => session.user + '/' + runId;
    return {
        router: express.Router(),
        async currentUser(req) {
            const user = req.get('x-test-user');
            return user ? { user } : null;
        },
        async getResearchRun(session, runId) {
            return runs.get(key(session, runId)) || null;
        },
        async saveResearchRun(session, entry) {
            const existing = runs.get(key(session, entry.runId));
            if (existing) return existing;
            const row = { ...entry, at: '2026-12-04T00:00:00.000Z' };
            runs.set(key(session, entry.runId), row);
            return row;
        },
        runs
    };
}

const FINDING = {
    text: 'Jollibee is known for its Chickenjoy fried chicken.',
    citations: ['wiki-Jollibee'],
    quotes: [{ id: 'wiki-Jollibee', quote: 'known for Chickenjoy fried chicken' }]
};

function answeredFor(user) {
    return {
        status: 'answered',
        sources: [{ id: 'wiki-Jollibee', provider: 'Wikipedia', title: 'Jollibee', url: 'https://en.wikipedia.org/wiki/Jollibee' }],
        findings: [{ ...FINDING, text: FINDING.text + ' (for ' + user + ')' }],
        recommendations: []
    };
}

/* Starts the edge on a free port with controlled use cases, and hands back a
   small request helper. */
async function serve({ answerQuestion } = {}) {
    const auth = stubAuth();
    const app = express();
    app.use(express.json());
    app.use('/api', createRoutes(auth, { answerQuestion }));
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    return {
        auth,
        async request(path, { user, body, method } = {}) {
            const response = await fetch(base + path, {
                method: method || (body ? 'POST' : 'GET'),
                headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
                body: body ? JSON.stringify(body) : undefined
            });
            return { status: response.status, headers: response.headers, data: await response.json() };
        },
        stop: () => new Promise(resolve => server.close(resolve))
    };
}

test('a signed-in question is answered once, saved, and reopened with no further generation', async () => {
    let generations = 0;
    const app = await serve({
        async answerQuestion() { generations++; return answeredFor('ana'); }
    });
    try {
        const first = await app.request('/api/questions', { user: 'ana', body: { question: 'How do Jollibee and KFC differ in their food?', requestId: RUN_ID } });
        assert.equal(first.status, 200);
        assert.equal(first.data.runId, RUN_ID);
        assert.equal(first.data.findings[0].quotes[0].quote, 'known for Chickenjoy fried chicken');
        assert.equal(generations, 1);

        const reopened = await app.request('/api/questions', { user: 'ana', body: { question: 'How do Jollibee and KFC differ in their food?', requestId: RUN_ID } });
        assert.equal(reopened.status, 200);
        /* Zero generation calls on the way back. */
        assert.equal(generations, 1);
        assert.equal(reopened.data.runId, RUN_ID);
        assert.deepEqual(reopened.data.findings, captureResearch(answeredFor('ana')).result.findings);
        assert.equal(reopened.data.savedAt, '2026-12-04T00:00:00.000Z');
    } finally {
        await app.stop();
    }
});

test('a saved result belongs to its account: another signed-in user never receives it', async () => {
    let generations = 0;
    const app = await serve({
        async answerQuestion() { generations++; return answeredFor(generations === 1 ? 'ana' : 'ben'); }
    });
    try {
        const question = 'How do Jollibee and KFC differ in their food?';
        await app.request('/api/questions', { user: 'ana', body: { question, requestId: RUN_ID } });
        const ben = await app.request('/api/questions', { user: 'ben', body: { question, requestId: RUN_ID } });
        assert.equal(ben.status, 200);
        assert.match(ben.data.findings[0].text, /for ben/);
        assert.equal(generations, 2);

        const anaAgain = await app.request('/api/questions', { user: 'ana', body: { question, requestId: RUN_ID } });
        assert.match(anaAgain.data.findings[0].text, /for ana/);
        assert.equal(generations, 2);
    } finally {
        await app.stop();
    }
});

test('a guest is asked to sign up and never reaches the model or account history', async () => {
    const question = 'How do Jollibee and KFC differ?';
    let generations = 0;
    const app = await serve({ async answerQuestion() {
        generations++;
        return answeredFor('new answer');
    } });
    try {
        await app.request('/api/questions', { user: 'ana', body: { question, requestId: RUN_ID } });
        const guest = await app.request('/api/questions', { body: { question, requestId: RUN_ID } });
        assert.equal(guest.status, 401);
        assert.equal(guest.data.signInRequired, true);
        assert.match(guest.data.reason, /free account/);
        assert.equal(generations, 1);
        assert.equal(app.auth.runs.size, 1);
    } finally {
        await app.stop();
    }
});

test('a provider quota refusal is reported as a limit, while samples and saved research keep working', async () => {
    let generations = 0;
    const app = await serve({
        async answerQuestion() {
            generations++;
            if (generations === 1) return answeredFor('ana');
            const error = new Error('Groq declined the request: the plan limit is reached');
            error.quota = true;
            error.status = 429;
            error.retryAfter = 60;
            throw error;
        }
    });
    try {
        const question = 'How do Jollibee and KFC differ in their food?';
        await app.request('/api/questions', { user: 'ana', body: { question, requestId: RUN_ID } });

        const limited = await app.request('/api/questions', { user: 'ana', body: { question: 'What did Jollibee announce today?' } });
        assert.equal(limited.status, 429);
        assert.equal(limited.data.quota, true);
        assert.match(limited.data.reason, /plan limit/);
        assert.match(limited.data.reason, /Sample comparisons and your saved research still work/);
        assert.equal(limited.headers.get('retry-after'), '60');

        /* Saved history still opens. */
        const reopened = await app.request('/api/questions', { user: 'ana', body: { question, requestId: RUN_ID } });
        assert.equal(reopened.status, 200);
        assert.match(reopened.data.findings[0].text, /Chickenjoy/);
    } finally {
        await app.stop();
    }
});

test('an ordinary provider failure is still an outage, not a quota message', async () => {
    const app = await serve({ async answerQuestion() { throw new Error('Groq request failed with status 500'); } });
    try {
        const failed = await app.request('/api/questions', { user: 'ana', body: { question: 'How do Jollibee and KFC differ?' } });
        assert.equal(failed.status, 503);
        assert.equal(failed.data.quota, undefined);
        assert.match(failed.data.reason, /unavailable/);
    } finally {
        await app.stop();
    }
});

test('with research off, neither a guest nor a signed-in user reaches a model', async () => {
    const app = await serve({ answerQuestion: undefined });
    try {
        const info = await app.request('/api/source');
        assert.equal(info.data.questionAnswering, false);
        for (const user of [undefined, 'ana']) {
            const asked = await app.request('/api/questions', { user, body: { question: 'Jollibee' } });
            assert.equal(asked.status, 404);
            assert.match(asked.data.reason, /disabled/);
        }
    } finally {
        await app.stop();
    }
});

test('with research off, one known name still offers its rival for everyone', () => {
    /* The guardrail is a pure rule with no account in it, so a guest and a
       signed-in user get the identical suggestion. */
    const compare = createCompare(createSampleSource(demoData, matchup), matchup);
    const result = compare.run('Jollibee', 'brand');
    assert.equal(result.kind, 'needTwo');
    assert.equal(result.first, 'Jollibee');
    assert.equal(result.rival, 'McDo');
});
