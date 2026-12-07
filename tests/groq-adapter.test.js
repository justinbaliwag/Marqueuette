const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createGroq, strictSchema } = require('../server/adapters/groq');
const { planFormat, answerFormat } = require('../server/use-cases/answer-question');
const { format: verifierFormat } = require('../server/use-cases/verify-research-claims');

/* A controlled provider: it records what was asked for and replies with
   whatever this test decided, so nothing here reaches the network. */
function stubGroq({ reply = { ok: true }, status = 200, headers = {}, usage, finishReason = 'stop', options = {} } = {}) {
    const calls = [];
    const generate = createGroq({
        apiKey: 'test-key-not-real',
        onCall(record) { calls.push({ ...record, kind: 'log' }); },
        ...options,
        fetchImpl: async (url, init) => {
            calls.push({ kind: 'request', url, headers: init.headers, body: JSON.parse(init.body) });
            return {
                ok: status >= 200 && status < 300,
                status,
                headers: { get: name => headers[name] ?? null },
                json: async () => ({
                    usage,
                    choices: [{ finish_reason: finishReason, message: { content: JSON.stringify(reply) } }]
                })
            };
        }
    });
    const requests = () => calls.filter(call => call.kind === 'request');
    const logs = () => calls.filter(call => call.kind === 'log');
    return { generate, requests, logs };
}

test('an unconfigured key leaves research off', () => {
    assert.equal(createGroq({}), undefined);
    assert.equal(createGroq({ apiKey: '' }), undefined);
});

test('the generate contract takes context, instructions and format', async () => {
    const { generate, requests } = stubGroq({ reply: { findings: [], actions: [] } });
    assert.equal(generate.length, 2);
    assert.equal(generate.name, 'generate');

    assert.deepEqual(await generate({ entities: ['Jollibee'] }, 'Answer.'), { findings: [], actions: [] });
    const [request] = requests();
    assert.equal(request.body.messages[0].content, 'Answer.');
    assert.equal(request.body.messages[1].content, JSON.stringify({ entities: ['Jollibee'] }));
    assert.deepEqual(request.body.response_format, { type: 'json_object' });
});

test('a plain JSON request carries the key in the header, the model and the instructions', async () => {
    const { generate, requests } = stubGroq({ reply: { accepted: [1] }, options: { model: 'openai/gpt-oss-20b' } });
    await generate({ question: 'q' }, 'Follow these instructions.', 'json');
    const [request] = requests();
    assert.equal(request.url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(request.headers.authorization, 'Bearer test-key-not-real');
    assert.equal(request.body.model, 'openai/gpt-oss-20b');
    assert.equal(request.body.stream, false);
    assert.equal(request.body.reasoning_effort, 'low');
    assert.equal(request.body.messages[0].content, 'Follow these instructions.');
    assert.deepEqual(request.body.response_format, { type: 'json_object' });
});

test('the production planner, writer and verifier schemas become strict schema requests', async () => {
    const cases = [
        [planFormat, 'research_plan', { queries: ['Jollibee'] }],
        [answerFormat, 'cited_answer', { findings: [], recommendations: [] }],
        [verifierFormat, 'claim_review', { accepted: [] }]
    ];
    for (const [format, name, reply] of cases) {
        const { generate, requests } = stubGroq({ reply });
        assert.deepEqual(await generate({ question: 'q' }, 'instructions', format), reply);
        const sent = requests()[0].body.response_format;
        assert.equal(sent.type, 'json_schema');
        assert.equal(sent.json_schema.name, name);
        assert.equal(sent.json_schema.strict, true);
        assert.deepEqual(Object.keys(sent.json_schema.schema.properties), Object.keys(format.properties));
        /* Every property is required and no extras are allowed, or a strict
           request is refused outright. */
        assert.deepEqual(sent.json_schema.schema.required, Object.keys(format.properties));
        assert.equal(sent.json_schema.schema.additionalProperties, false);
        assert.equal(JSON.stringify(sent.json_schema.schema).includes('maxItems'), false);
        assert.equal(JSON.stringify(sent.json_schema.schema).includes('minItems'), false);
    }
});

test('nested objects and bare enums are completed, and the original schema is untouched', () => {
    const original = {
        type: 'object',
        properties: {
            findings: {
                type: 'array', minItems: 1, maxItems: 6,
                items: { type: 'object', properties: { text: { type: 'string' }, quote: { type: 'string' } }, required: ['text'] }
            },
            direction: { enum: ['', 'lower', 'higher'] }
        },
        required: ['findings']
    };
    const copy = JSON.parse(JSON.stringify(original));
    const strict = strictSchema(original);
    assert.deepEqual(original, copy);
    assert.deepEqual(strict.properties.findings.items.required, ['text', 'quote']);
    assert.equal(strict.properties.findings.items.additionalProperties, false);
    assert.equal(strict.properties.direction.type, 'string');
    assert.deepEqual(strict.properties.direction.enum, ['', 'lower', 'higher']);
    assert.deepEqual(strict.required, ['findings', 'direction']);
});

test('the inline planner correction schema is accepted even though it omits additionalProperties', async () => {
    const corrected = {
        type: 'object',
        properties: { pageviewTitles: planFormat.properties.pageviewTitles, pageviewDays: planFormat.properties.pageviewDays },
        required: ['pageviewTitles', 'pageviewDays']
    };
    const { generate, requests } = stubGroq({ reply: { pageviewTitles: ['Jollibee'], pageviewDays: 30 } });
    await generate({ question: 'q' }, 'instructions', corrected);
    const schema = requests()[0].body.response_format.json_schema.schema;
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, ['pageviewTitles', 'pageviewDays']);
});

test('a spent plan allowance is reported as a quota error with its retry delay', async () => {
    const { generate } = stubGroq({ status: 429, headers: { 'retry-after': '37' } });
    await assert.rejects(generate({ question: 'q' }, 'instructions', planFormat), error => {
        assert.equal(error.quota, true);
        assert.equal(error.status, 429);
        assert.equal(error.retryAfter, 37);
        assert.equal(error.message.includes('test-key-not-real'), false);
        return true;
    });
});

test('other provider failures are plain errors, never quota errors, and never quote the key', async () => {
    for (const status of [400, 401, 500, 503]) {
        const { generate } = stubGroq({ status });
        await assert.rejects(generate({ question: 'q' }), error => {
            assert.equal(error.quota, undefined);
            assert.equal(error.status, status);
            assert.equal(error.message.includes('test-key-not-real'), false);
            return true;
        });
    }
});

test('an unreachable provider fails without leaking the request', async () => {
    const generate = createGroq({
        apiKey: 'test-key-not-real',
        onCall() {},
        fetchImpl: async () => { throw new Error('ECONNREFUSED 127.0.0.1'); }
    });
    await assert.rejects(generate({ question: 'q' }), /Groq request failed/);
});

test('a reply cut off by the token limit is refused instead of half parsed', async () => {
    const { generate } = stubGroq({ finishReason: 'length', reply: { queries: [] } });
    await assert.rejects(generate({ question: 'q' }, 'instructions', planFormat), /cut off/);
});

test('calls, tokens and latency are recorded for every outcome', async () => {
    const ok = stubGroq({ reply: { accepted: [] }, usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 } });
    await ok.generate({ question: 'q' }, 'instructions', verifierFormat);
    const [record] = ok.logs();
    assert.equal(record.schema, 'claim_review');
    assert.equal(record.status, 200);
    assert.equal(record.tokens.promptTokens, 1200);
    assert.equal(record.tokens.completionTokens, 80);
    assert.equal(record.tokens.totalTokens, 1280);
    assert.equal(typeof record.ms, 'number');

    const limited = stubGroq({ status: 429 });
    await limited.generate({ question: 'q' }).catch(() => {});
    assert.equal(limited.logs()[0].status, 429);
});

test('the model, base address and token ceiling stay configurable', async () => {
    const { generate, requests } = stubGroq({
        reply: { ok: true },
        options: { model: 'openai/gpt-oss-120b', baseUrl: 'https://proxy.test/v1/', maxTokens: 512, reasoningEffort: '' }
    });
    await generate({ question: 'q' });
    const [request] = requests();
    assert.equal(request.url, 'https://proxy.test/v1/chat/completions');
    assert.equal(request.body.model, 'openai/gpt-oss-120b');
    assert.equal(request.body.max_completion_tokens, 512);
    assert.equal('reasoning_effort' in request.body, false);
});
