/* ============================================================================
   The optional research pilot allowlist (RAG_PILOT_ACCOUNT_IDS).

   Four situations are checked end to end through the HTTP edge: an account on
   the list, one that is not, a guest, and the ordinary unrestricted setup. The
   model and the history store are stubs that record every call, so "denied
   before the model or any history write" is an assertion, not a hope.
   ========================================================================== */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');

const { createRoutes } = require('../server/edge/routes');
const { createResearchAccess, parseAccountIds } = require('../server/use-cases/research-access');

const RUN_ID = '0f7d5b2e-9c3a-4a2b-8d41-6b1e2c3d4e5f';
const PILOT_ID = 'acct-11111111-2222-3333-4444-555555555555';
const OUTSIDER_ID = 'acct-99999999-8888-7777-6666-555555555555';
const QUESTION = 'How do Jollibee and KFC differ in their food?';

/* Accounts are identified the way the real auth module does it: a session
   carries the account's immutable id, and history is filed under that id. */
function stubAuth() {
    const runs = new Map();
    const sessions = { ana: PILOT_ID, ben: OUTSIDER_ID };
    const key = (session, runId) => session.id + '/' + runId;
    return {
        router: express.Router(),
        async currentUser(req) {
            const name = req.get('x-test-user');
            return name && sessions[name] ? { user: name, id: sessions[name] } : null;
        },
        async accountId(session) {
            return session?.id ?? null;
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

const ANSWER = {
    status: 'answered',
    sources: [{ id: 'wiki-Jollibee', provider: 'Wikipedia', title: 'Jollibee', url: 'https://en.wikipedia.org/wiki/Jollibee' }],
    findings: [{
        text: 'Jollibee is known for its Chickenjoy fried chicken.',
        citations: ['wiki-Jollibee'],
        quotes: [{ id: 'wiki-Jollibee', quote: 'known for Chickenjoy fried chicken' }]
    }],
    recommendations: []
};

async function serve({ accountIds = [], auth = stubAuth() } = {}) {
    const calls = { generations: 0 };
    const app = express();
    app.use(express.json());
    app.use('/api', createRoutes(auth, {
        async answerQuestion() { calls.generations++; return ANSWER; },
        researchAccess: createResearchAccess(accountIds)
    }));
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    return {
        auth,
        calls,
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

test('an account on the pilot list asks, saves and reopens its research as before', async () => {
    const app = await serve({ accountIds: [PILOT_ID] });
    try {
        const asked = await app.request('/api/questions', { user: 'ana', body: { question: QUESTION, requestId: RUN_ID } });
        assert.equal(asked.status, 200);
        assert.equal(asked.data.runId, RUN_ID);
        assert.equal(app.calls.generations, 1);
        assert.equal(app.auth.runs.size, 1);

        /* Saved result replay: the same request id comes back from history with
           no second call to the model. */
        const reopened = await app.request('/api/questions', { user: 'ana', body: { question: QUESTION, requestId: RUN_ID } });
        assert.equal(reopened.status, 200);
        assert.equal(reopened.data.savedAt, '2026-12-04T00:00:00.000Z');
        assert.equal(app.calls.generations, 1);

        const info = await app.request('/api/source', { user: 'ana' });
        assert.equal(info.status, 200);
        assert.equal(info.data.questionAnswering, true);
        assert.equal(info.data.researchRestricted, true);
        assert.equal(info.data.researchEligible, true);
    } finally {
        await app.stop();
    }
});

test('an account outside the pilot list is refused before the model and before any history write', async () => {
    const app = await serve({ accountIds: [PILOT_ID] });
    try {
        const refused = await app.request('/api/questions', { user: 'ben', body: { question: QUESTION, requestId: RUN_ID } });
        assert.equal(refused.status, 403);
        assert.match(refused.data.reason, /pilot accounts/);
        assert.equal(app.calls.generations, 0);
        assert.equal(app.auth.runs.size, 0);

        /* The page can tell the feature apart from an outage, and is never told
           which accounts are in the pilot. */
        const info = await app.request('/api/source', { user: 'ben' });
        assert.equal(info.status, 200);
        assert.equal(info.data.questionAnswering, true);
        assert.equal(info.data.researchRestricted, true);
        assert.equal(info.data.researchEligible, false);
        assert.equal(JSON.stringify(info.data).includes(PILOT_ID), false);
        assert.equal(JSON.stringify(refused.data).includes(PILOT_ID), false);
    } finally {
        await app.stop();
    }
});

test('one account leaving the pilot list does not touch another account\'s saved research', async () => {
    const app = await serve({ accountIds: [PILOT_ID] });
    try {
        await app.request('/api/questions', { user: 'ana', body: { question: QUESTION, requestId: RUN_ID } });
        await app.request('/api/questions', { user: 'ben', body: { question: QUESTION, requestId: RUN_ID } });

        const reopened = await app.request('/api/questions', { user: 'ana', body: { question: QUESTION, requestId: RUN_ID } });
        assert.equal(reopened.status, 200);
        assert.match(reopened.data.findings[0].text, /Chickenjoy/);
        assert.equal(app.calls.generations, 1);
    } finally {
        await app.stop();
    }
});

test('an explicit account allowlist also blocks guests', async () => {
    const app = await serve({ accountIds: [PILOT_ID] });
    try {
        const guest = await app.request('/api/questions', { body: { question: QUESTION } });
        /* Guests are asked to sign up before any pilot check. */
        assert.equal(guest.status, 401);
        assert.equal(guest.data.signInRequired, true);
        assert.equal(app.calls.generations, 0);

        const info = await app.request('/api/source');
        assert.equal(info.status, 200);
        assert.equal(info.data.researchRestricted, true);
        assert.equal(info.data.researchEligible, false);
    } finally {
        await app.stop();
    }
});

test('with no list set, every signed-in account keeps the established research flow', async () => {
    const app = await serve({ accountIds: parseAccountIds('') });
    try {
        for (const user of ['ana', 'ben']) {
            const asked = await app.request('/api/questions', { user, body: { question: QUESTION } });
            assert.equal(asked.status, 200);
            assert.match(asked.data.findings[0].text, /Chickenjoy/);

            const info = await app.request('/api/source', { user });
            assert.equal(info.data.researchRestricted, false);
            assert.equal(info.data.researchEligible, true);
        }
        assert.equal(app.calls.generations, 2);
    } finally {
        await app.stop();
    }
});

test('an unreadable account store leaves /api/source healthy and research closed, not broken', async () => {
    const auth = stubAuth();
    auth.accountId = async () => { throw new Error('the account store is down'); };
    const app = await serve({ accountIds: [PILOT_ID], auth });
    try {
        const info = await app.request('/api/source', { user: 'ana' });
        assert.equal(info.status, 200);
        assert.equal(info.data.success, true);
        assert.equal(info.data.sample, true);
        assert.equal(info.data.researchEligible, false);

        const asked = await app.request('/api/questions', { user: 'ana', body: { question: QUESTION } });
        assert.equal(asked.status, 403);
        assert.equal(app.calls.generations, 0);
    } finally {
        await app.stop();
    }
});

test('the list is read as exact account ids, with blanks and repeats dropped', () => {
    assert.deepEqual(parseAccountIds(' a1 , b2,, b2 ,\nc3 '), ['a1', 'b2', 'c3']);
    assert.deepEqual(parseAccountIds(''), []);
    assert.deepEqual(parseAccountIds(undefined), []);

    const access = createResearchAccess([PILOT_ID]);
    assert.equal(access.restricted, true);
    assert.equal(access.allows(PILOT_ID), true);
    /* No prefix, no case folding, no guessing from an email. */
    assert.equal(access.allows(PILOT_ID.slice(0, 10)), false);
    assert.equal(access.allows(PILOT_ID.toUpperCase()), false);
    assert.equal(access.allows(OUTSIDER_ID), false);
    assert.equal(access.allows(null), false);
    assert.equal(access.allows(undefined), false);

    const open = createResearchAccess([]);
    assert.equal(open.restricted, false);
    assert.equal(open.allows(OUTSIDER_ID), true);
    assert.equal(open.allows(null), true);
});
