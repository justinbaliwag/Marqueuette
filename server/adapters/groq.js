/* ====================================================================
   GROQ (driven adapter)
   --------------------------------------------------------------------
   One generate(context, instructions, format) contract for every use
   case, spoken to Groq's OpenAI-compatible chat endpoint.
   The use cases never learn which model answered, and every evidence
   check still happens there: this file only translates a request, reads
   one reply, and reports a spent quota as a quota error.

   The key is passed in from settings, which is the one place that reads
   the environment. It only ever leaves here in an Authorization header.
   ==================================================================== */


const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const DEFAULT_MODEL = 'openai/gpt-oss-20b';

/* Structured outputs understand a small schema vocabulary. Anything else
   (minItems, maxItems and friends) is refused outright by a strict schema
   request, so it is dropped here instead of failing every call. The use
   cases already cap and validate what comes back, so nothing is lost. */
const SCHEMA_KEYWORDS = ['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'description', 'anyOf'];

/* A strict schema has to spell out every object: no extra properties, and
   every declared property required. The app's schemas are written for the
   local model, which is laxer, so they are completed here. */
function strictSchema(node) {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(strictSchema);

    const schema = {};
    for (const keyword of SCHEMA_KEYWORDS) if (keyword in node) schema[keyword] = node[keyword];
    if (!schema.type && Array.isArray(schema.enum) && schema.enum.every(value => typeof value === 'string')) {
        schema.type = 'string';
    }
    if (schema.items) schema.items = strictSchema(schema.items);
    if (Array.isArray(schema.anyOf)) schema.anyOf = schema.anyOf.map(strictSchema);
    if (schema.properties && typeof schema.properties === 'object') {
        schema.properties = Object.fromEntries(Object.entries(schema.properties)
            .map(([name, value]) => [name, strictSchema(value)]));
        schema.type = schema.type || 'object';
        schema.required = Object.keys(schema.properties);
        schema.additionalProperties = false;
    }
    return schema;
}

/* A readable label for the log line, so a recorded run shows which of the
   three production schemas was asked for. */
function schemaName(schema) {
    const properties = Object.keys(schema?.properties || {});
    if (properties.includes('accepted')) return 'claim_review';
    if (properties.includes('findings') && properties.includes('recommendations')) return 'cited_answer';
    if (properties.includes('queries') || properties.includes('pageviewTitles')) return 'research_plan';
    if (properties.includes('metric')) return 'usage_share_plan';
    return 'structured_output';
}

function responseFormat(format) {
    if (!format || typeof format !== 'object') return { format: { type: 'json_object' }, name: 'json_object' };
    const name = schemaName(format);
    return { format: { type: 'json_schema', json_schema: { name, strict: true, schema: strictSchema(format) } }, name };
}

/* A spent free-plan allowance is not a broken model: it is marked so the
   HTTP edge can say so plainly instead of reporting an outage. */
function quotaError(response) {
    const error = new Error('Groq declined the request: the plan limit is reached');
    error.status = 429;
    error.quota = true;
    const retryAfter = Number(response.headers?.get?.('retry-after'));
    if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = Math.ceil(retryAfter);
    return error;
}

/* One line per call: enough to record calls, tokens and latency for a pilot
   run, and never any part of the prompt, the reply or the key. */
function logCall({ model, schema, status, tokens, ms }) {
    console.info('groq call', JSON.stringify({ model, schema, status, ...tokens, ms }));
}

function createGroq({
    apiKey,
    model = DEFAULT_MODEL,
    baseUrl = DEFAULT_BASE_URL,
    reasoningEffort = 'low',
    maxTokens = 2048,
    fetchImpl,
    onCall = logCall
} = {}) {
    /* No key, no provider: research stays off. */
    if (!apiKey) return undefined;
    const endpoint = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '') + '/chat/completions';
    const request = fetchImpl || ((...args) => fetch(...args));

    return async function generate(context, instructions, format = 'json') {
        const { format: responseShape, name: schema } = responseFormat(format);
        const body = {
            model,
            stream: false,
            temperature: 0.2,
            max_completion_tokens: maxTokens,
            response_format: responseShape,
            messages: [
                { role: 'system', content: instructions },
                { role: 'user', content: JSON.stringify(context) }
            ]
        };
        if (reasoningEffort) body.reasoning_effort = reasoningEffort;

        const started = Date.now();
        let response;
        try {
            response = await request(endpoint, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
                redirect: 'error',
                signal: AbortSignal.timeout(75_000),
                body: JSON.stringify(body)
            });
        } catch {
            onCall?.({ model, schema, status: 'unreachable', tokens: {}, ms: Date.now() - started });
            throw new Error('Groq request failed');
        }

        if (response.status === 429) {
            onCall?.({ model, schema, status: 429, tokens: {}, ms: Date.now() - started });
            throw quotaError(response);
        }
        if (!response.ok) {
            onCall?.({ model, schema, status: response.status, tokens: {}, ms: Date.now() - started });
            const error = new Error('Groq request failed with status ' + response.status);
            error.status = response.status;
            throw error;
        }

        const result = await response.json();
        const usage = result?.usage || {};
        const tokens = {
            promptTokens: usage.prompt_tokens,
            completionTokens: usage.completion_tokens,
            totalTokens: usage.total_tokens
        };
        onCall?.({ model, schema, status: response.status, tokens, ms: Date.now() - started });

        const choice = result?.choices?.[0];
        /* A reply cut off by the token limit is not valid JSON, so it is
           reported as a failure rather than parsed into a half answer. */
        if (choice?.finish_reason === 'length') throw new Error('Groq reply was cut off before it was complete');
        const content = choice?.message?.content;
        if (typeof content !== 'string' || !content.trim()) throw new Error('Groq returned no answer content');
        return JSON.parse(content);
    };
}

module.exports = { createGroq, logCall, strictSchema, schemaName, DEFAULT_MODEL, DEFAULT_BASE_URL };
