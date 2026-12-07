/* ====================================================================
   GEMINI (driven adapter, backup model)
   --------------------------------------------------------------------
   The same generate(context, instructions, format) contract as groq.js,
   spoken to Google's generateContent REST endpoint. Used only when Groq
   is out of quota or overloaded. Every evidence check stays in the use
   cases; this file translates one request and reads one reply.

   The key comes from settings and only ever leaves in the x-goog-api-key
   header, never in a URL or a log line.
   ==================================================================== */

const { strictSchema } = require('./groq');

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MODEL = 'gemini-3.5-flash';

function logCall({ model, schema, status, tokens, ms }) {
    console.info('gemini call', JSON.stringify({ model, schema, status, ...tokens, ms }));
}


function failure(message, status, response) {
    const error = new Error(message);
    error.status = status;
    if (status === 429) error.quota = true;
    const retryAfter = Number(response?.headers?.get?.('retry-after'));
    if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = Math.ceil(retryAfter);
    return error;
}

function createGemini({
    apiKey,
    model = DEFAULT_MODEL,
    baseUrl = DEFAULT_BASE_URL,
    maxTokens = 8192,
    fetchImpl,
    onCall = logCall
} = {}) {
    /* No key, no backup. */
    if (!apiKey) return undefined;
    const endpoint = `${String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const request = fetchImpl || ((...args) => fetch(...args));

    return async function generate(context, instructions, format = 'json') {
        const schema = format && typeof format === 'object' ? Object.keys(format.properties || {}).slice(0, 3).join(',') : 'json';
        const body = {
            systemInstruction: { parts: [{ text: instructions }] },
            contents: [{ role: 'user', parts: [{ text: JSON.stringify(context) }] }],
            /* Native JSON schema and low thinking: a schema written into the prompt
               made gemini-3.5-flash think past 75 s; this answers in about 2 s. */
            generationConfig: {
                temperature: 0.2, maxOutputTokens: maxTokens, responseMimeType: 'application/json',
                thinkingConfig: { thinkingLevel: 'low' },
                ...(format && typeof format === 'object' ? { responseJsonSchema: strictSchema(format) } : {})
            }
        };
        const started = Date.now();
        let response;
        try {
            response = await request(endpoint, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
                redirect: 'error',
                signal: AbortSignal.timeout(75_000),
                body: JSON.stringify(body)
            });
        } catch {
            onCall?.({ model, schema, status: 'unreachable', tokens: {}, ms: Date.now() - started });
            throw failure('Gemini request failed', 503);
        }
        if (!response.ok) {
            onCall?.({ model, schema, status: response.status, tokens: {}, ms: Date.now() - started });
            throw failure('Gemini request failed with status ' + response.status, response.status, response);
        }
        const result = await response.json();
        const usage = result?.usageMetadata || {};
        onCall?.({
            model, schema, status: response.status, ms: Date.now() - started,
            tokens: { promptTokens: usage.promptTokenCount, completionTokens: usage.candidatesTokenCount, totalTokens: usage.totalTokenCount }
        });
        const candidate = result?.candidates?.[0];
        if (candidate?.finishReason === 'MAX_TOKENS') throw new Error('Gemini reply was cut off before it was complete');
        const text = (candidate?.content?.parts || []).filter(part => !part.thought).map(part => part.text || '').join('');
        if (!text.trim()) throw new Error('Gemini returned no answer content');
        return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    };
}

module.exports = { createGemini, logCall, DEFAULT_MODEL, DEFAULT_BASE_URL };
