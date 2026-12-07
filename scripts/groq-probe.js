/* ====================================================================
   GROQ PROBE (operator tool, not part of the app)
   --------------------------------------------------------------------
   Sends the three production schemas — planner, writer, verifier — to a
   real Groq account once each and prints the calls, tokens and latency,
   so a pilot run can be recorded without turning research on for
   visitors. It writes nothing and saves nothing.

       GROQ_API_KEY=... node scripts/groq-probe.js

   A spent allowance is reported as a quota line, which is the same
   condition the app turns into its 429 answer.
   ==================================================================== */

const settings = require('../server/config/settings');
const { createGroq } = require('../server/adapters/groq');
const { planFormat, answerFormat, planInstructions, answerInstructions } = require('../server/use-cases/answer-question');
const { format: verifierFormat, instructions: verifierInstructions } = require('../server/use-cases/verify-research-claims');

const QUESTION = 'How do Jollibee and KFC differ in their food?';
const SOURCES = [{
    id: 'wiki-Jollibee',
    provider: 'Wikipedia',
    title: 'Jollibee',
    excerpt: 'Jollibee is a Philippine multinational chain of fast food restaurants known for Chickenjoy fried chicken.'
}];

const probes = [
    ['planner', { question: QUESTION }, planInstructions, planFormat],
    ['writer', { question: QUESTION, sources: SOURCES }, answerInstructions, answerFormat],
    ['verifier', {
        question: QUESTION,
        claims: [{ id: 0, kind: 'finding', text: 'Jollibee is known for Chickenjoy fried chicken.', citations: ['wiki-Jollibee'] }],
        evidence: SOURCES
    }, verifierInstructions, verifierFormat]
];

async function main() {
    const records = [];
    const generate = createGroq({ ...settings.groq, onCall: record => records.push(record) });
    if (!generate) {
        console.error('No GROQ_API_KEY is configured, so there is nothing to probe.');
        process.exitCode = 1;
        return;
    }
    console.log('model', settings.groq.model, 'at', settings.groq.baseUrl);

    let failed = false;
    for (const [name, context, instructions, format] of probes) {
        try {
            const reply = await generate(context, instructions, format);
            const record = records[records.length - 1];
            console.log(name, 'accepted', JSON.stringify({ ...record, keys: Object.keys(reply) }));
        } catch (error) {
            failed = true;
            console.log(name, error.quota ? 'quota' : 'failed', JSON.stringify({
                message: error.message, status: error.status, retryAfter: error.retryAfter
            }));
        }
    }
    if (failed) process.exitCode = 1;
}

main();
