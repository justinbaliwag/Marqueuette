/* Daily research limit: mocked store, mocked model, no network. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');

const { createRoutes } = require('../server/edge/routes');
const { createResearchLimit, manilaDayStart } = require('../server/use-cases/research-limit');
const { limitNotice, questionsUsedText } = require('../js/domain/limit-notice').limitNotice;

/* Attempts kept in memory, the same two calls the account store offers. */
function memoryAttempts(clock) {
    const rows = [];
    return {
        rows,
        async count(accountId, since) { return rows.filter(r => r.accountId === accountId && r.at >= since).length; },
        async add(accountId) { rows.push({ accountId, at: clock.now }); }
    };
}

async function serve({ limit, answerQuestion, clock = { now: Date.parse('2026-12-07T04:00:00Z') } }) {
    const attempts = memoryAttempts(clock);
    const researchLimit = createResearchLimit({ limit, count: attempts.count, add: attempts.add, now: () => clock.now });
    const auth = {
        router: express.Router(),
        async currentUser(req) { const user = req.get('x-test-user'); return user ? { user } : null; },
        async accountId(session) { return 'id-' + session.user; },
        async getResearchRun() { return null; },
        async saveResearchRun(session, entry) { return { ...entry }; }
    };
    const app = express();
    app.use(express.json());
    app.use('/api', createRoutes(auth, { answerQuestion, researchLimit }));
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    return {
        attempts, clock,
        async ask(user, question = 'What is Jollibee known for?') {
            const response = await fetch(base + '/api/questions', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
                body: JSON.stringify({ question })
            });
            return { status: response.status, data: await response.json() };
        },
        async usage(user) {
            const response = await fetch(base + '/api/usage', { headers: user ? { 'x-test-user': user } : {} });
            return (await response.json()).research;
        },
        stop: () => new Promise(resolve => server.close(resolve))
    };
}

const answered = async () => ({ status: 'answered', sources: [], findings: [{ text: 'x', citations: [], quotes: [] }], recommendations: [] });

test('under the limit a question is answered and counted', async () => {
    let calls = 0;
    const app = await serve({ limit: 2, answerQuestion: async () => { calls++; return answered(); } });
    try {
        const first = await app.ask('ana');
        assert.equal(first.status, 200);
        assert.equal(calls, 1);
        assert.deepEqual(await app.usage('ana'), { used: 1, limit: 2, resetsAt: '2026-12-07T16:00:00.000Z' });
    } finally { await app.stop(); }
});

test('at the limit the answer is 429 with the count, and the model is not called', async () => {
    let calls = 0;
    const app = await serve({ limit: 2, answerQuestion: async () => { calls++; return answered(); } });
    try {
        await app.ask('ana');
        await app.ask('ana');
        const third = await app.ask('ana');
        assert.equal(third.status, 429);
        assert.equal(calls, 2);
        assert.equal(third.data.dailyLimit, true);
        assert.equal(third.data.used, 2);
        assert.equal(third.data.limit, 2);
        assert.equal(third.data.resetsAt, '2026-12-07T16:00:00.000Z');
        assert.equal(app.attempts.rows.length, 2, 'a refused question is not counted');
        // Another account keeps its own allowance.
        assert.equal((await app.ask('ben')).status, 200);
    } finally { await app.stop(); }
});

test('an attempt with no findings, or a failed one, still counts', async () => {
    let fail = false;
    const app = await serve({
        limit: 2,
        answerQuestion: async () => {
            if (fail) throw new Error('down');
            return { status: 'insufficient', sources: [], findings: [], recommendations: [] };
        }
    });
    try {
        assert.equal((await app.ask('ana')).data.status, 'insufficient');
        fail = true;
        assert.equal((await app.ask('ana')).status, 503);
        assert.equal((await app.ask('ana')).data.dailyLimit, true);
    } finally { await app.stop(); }
});

test('the count resets at midnight Manila time, not UTC midnight', async () => {
    // 23:30 Manila on Dec 7 is 15:30 UTC.
    const clock = { now: Date.parse('2026-12-07T15:30:00Z') };
    const app = await serve({ limit: 1, clock, answerQuestion: answered });
    try {
        assert.equal((await app.ask('ana')).status, 200);
        assert.equal((await app.ask('ana')).status, 429);
        clock.now = Date.parse('2026-12-07T16:00:00Z'); // 00:00 Manila, Dec 8
        assert.equal((await app.ask('ana')).status, 200);
        assert.equal((await app.usage('ana')).resetsAt, '2026-12-08T16:00:00.000Z');
    } finally { await app.stop(); }
    assert.equal(manilaDayStart(Date.parse('2026-12-07T15:59:59Z')), Date.parse('2026-12-06T16:00:00Z'));
});

test('a guest still gets 401, is never counted, and sees no question count', async () => {
    let calls = 0;
    const app = await serve({ limit: 1, answerQuestion: async () => { calls++; return answered(); } });
    try {
        const guest = await app.ask(null);
        assert.equal(guest.status, 401);
        assert.equal(guest.data.signInRequired, true);
        assert.equal(calls, 0);
        assert.equal(app.attempts.rows.length, 0);
        assert.equal(await app.usage(null), null);
    } finally { await app.stop(); }
});

test('no limit set means no cap and no count shown', async () => {
    const app = await serve({ limit: 0, answerQuestion: answered });
    try {
        for (let i = 0; i < 3; i++) assert.equal((await app.ask('ana')).status, 200);
        assert.equal(await app.usage('ana'), null);
        assert.equal(app.attempts.rows.length, 0);
    } finally { await app.stop(); }
});

test('pop-up data: daily limit, model quota with and without Retry-After', () => {
    const daily = limitNotice({ dailyLimit: true, used: 5, limit: 5, resetsAt: '2026-12-07T16:00:00.000Z' });
    assert.equal(daily.heading, 'Daily research limit reached');
    assert.match(daily.text, /5 of 5/);
    assert.match(daily.text, /Dec 8, 12:00\sAM \(Manila time\)/);

    const now = Date.parse('2026-12-07T04:00:00Z');
    const quota = limitNotice({ quota: true }, '120', now);
    assert.equal(quota.heading, 'Research model limit reached');
    assert.match(quota.text, /Try again after Dec 7, 12:02\sPM \(Manila time\)/);
    assert.match(limitNotice({ quota: true }, 'Mon, 07 Dec 2026 05:00:00 GMT', now).text, /1:00\sPM/);
    assert.match(limitNotice({ quota: true }, null, now).text, /Try again later/);
    assert.equal(limitNotice({ reason: 'busy' }), null);

    assert.equal(questionsUsedText({ used: 3, limit: 5 }), '3 of 5 questions used today');
    assert.match(questionsUsedText({ used: 5, limit: 5 }), /resets at midnight/);
    assert.equal(questionsUsedText(null), '');
});
