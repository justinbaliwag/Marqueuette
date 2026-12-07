/* Groq first, Gemini on a 429 or 503, the limit answer when both refuse.
   Mocked: no network. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createFailover } = require('../server/adapters/model-failover');
const { createGemini } = require('../server/adapters/gemini');

const refuse = (status, retryAfter) => async () => {
    throw Object.assign(new Error('refused ' + status), { status, quota: status === 429, retryAfter });
};
const answer = text => async () => ({ text });

test('Groq ok: Gemini is never called, and Groq is recorded', async () => {
    let backupCalls = 0;
    const models = createFailover({
        primary: { label: 'Groq', generate: answer('groq') },
        backup: { label: 'Gemini', generate: async () => { backupCalls++; return {}; } }
    });
    const { result, models: used } = await models.track(() => models.generate({}, 'x'));
    assert.deepEqual(result, { text: 'groq' });
    assert.deepEqual(used, ['Groq']);
    assert.equal(backupCalls, 0);
});

for (const status of [429, 503]) {
    test(`Groq ${status}: the same call is retried once on Gemini, and Gemini is recorded`, async () => {
        let backupCalls = 0;
        const models = createFailover({
            primary: { label: 'Groq', generate: refuse(status) },
            backup: { label: 'Gemini', generate: async (...args) => { backupCalls++; assert.equal(args[1], 'instructions'); return { text: 'gemini' }; } }
        });
        const { result, models: used } = await models.track(() => models.generate({ q: 1 }, 'instructions', {}));
        assert.deepEqual(result, { text: 'gemini' });
        assert.deepEqual(used, ['Gemini']);
        assert.equal(backupCalls, 1);
    });
}

test('Groq Retry-After is honoured: Groq is skipped until it passes', async () => {
    let clock = 0, groqCalls = 0;
    const models = createFailover({
        now: () => clock,
        primary: { label: 'Groq', generate: async () => { groqCalls++; throw Object.assign(new Error('q'), { status: 429, quota: true, retryAfter: 60 }); } },
        backup: { label: 'Gemini', generate: answer('gemini') }
    });
    await models.generate();
    await models.generate();
    assert.equal(groqCalls, 1);
    clock = 61_000;
    await models.generate();
    assert.equal(groqCalls, 2);
});

test('both refuse: a quota error with the shortest Retry-After, so the limit pop-up shows', async () => {
    const models = createFailover({
        primary: { label: 'Groq', generate: refuse(429, 120) },
        backup: { label: 'Gemini', generate: refuse(503, 30) }
    });
    await assert.rejects(models.generate(), error => error.quota === true && error.status === 429 && error.retryAfter === 30);
});

test('a Groq error that is not quota or overload is not hidden by the backup', async () => {
    let backupCalls = 0;
    const models = createFailover({
        primary: { label: 'Groq', generate: refuse(400) },
        backup: { label: 'Gemini', generate: async () => { backupCalls++; } }
    });
    await assert.rejects(models.generate(), /refused 400/);
    assert.equal(backupCalls, 0);
});

test('Gemini adapter: key in a header, JSON mode, tokens reported, 429 marked as quota', async () => {
    const seen = [];
    const generate = createGemini({
        apiKey: 'test-key', model: 'gemini-3.5-flash', onCall: call => seen.push(call),
        async fetchImpl(url, init) {
            seen.push({ url, init });
            return { ok: true, status: 200, async json() {
                return { candidates: [{ content: { parts: [{ text: '{"findings":[],"recommendations":[]}' }] }, finishReason: 'STOP' }],
                    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } };
            } };
        }
    });
    assert.deepEqual(await generate({ question: 'q' }, 'Answer.', { type: 'object', properties: { findings: {}, recommendations: {} } }),
        { findings: [], recommendations: [] });
    const [{ url, init }, call] = seen;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent');
    assert.doesNotMatch(url, /test-key/);
    assert.equal(init.headers['x-goog-api-key'], 'test-key');
    const config = JSON.parse(init.body).generationConfig;
    assert.equal(config.responseMimeType, 'application/json');
    assert.deepEqual(config.responseJsonSchema.required, ['findings', 'recommendations']);
    assert.equal(call.tokens.totalTokens, 15);

    const limited = createGemini({ apiKey: 'k', onCall: null, async fetchImpl() {
        return { ok: false, status: 429, headers: { get: () => '7' } };
    } });
    await assert.rejects(limited({}, 'x'), error => error.quota && error.retryAfter === 7);
    assert.equal(createGemini({ apiKey: '' }), undefined);
});

test('a broken backup (bad key) still surfaces Groq\'s quota error, so the limit pop-up shows', async () => {
    const models = createFailover({
        primary: { label: 'Groq', generate: refuse(429, 45) },
        backup: { label: 'Gemini', generate: refuse(401) }
    });
    await assert.rejects(models.generate(), error => error.quota === true && error.retryAfter === 45);
});
