/* Mocked research: no network, no model. Checks the app-side rules for a
   subjective question (the reported "crunchiest chicken" case). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createQuestionAnswer } = require('../server/use-cases/answer-question');

const QUESTION = 'Which has the crunchiest chicken mcdonals philippines or jollibee philippines?';

function answerWith(findings) {
    return createQuestionAnswer({
        async search(term) {
            if (term.startsWith("McDonald's")) {
                return [{ id: 'wiki-mcd', provider: 'Wikipedia', title: "McDonald's", url: 'https://example.org/mcd',
                    excerpt: "McDonald's Corporation is the world's largest chain of fast food restaurants, serving around 68 million customers daily." }];
            }
            return [{ id: 'wiki-jb', provider: 'Wikipedia', title: 'Jollibee', url: 'https://example.org/jb',
                excerpt: 'Jollibee is a Filipino chain of fast food restaurants known for its fried chicken, Chickenjoy.' }];
        },
        async generate(input) {
            if (input.claims) return { accepted: input.claims.map(claim => claim.id) };
            if (!input.sources) {
                return { queries: ["McDonald's", 'Jollibee'], aspect: 'chicken', newsEntities: [], discussionEntities: [],
                    pageviewTitles: [], pageviewDays: 30 };
            }
            return { findings: findings(input.sources), recommendations: [] };
        }
    });
}

test('a subjective winner question says no source can decide it and stays partial', async () => {
    const answer = answerWith(sources => [{
        text: 'Jollibee is known for its fried chicken, Chickenjoy.',
        evidence: [{ id: 'wiki-jb', quote: sources.find(s => s.id === 'wiki-jb').excerpt }]
    }]);
    const result = await answer(QUESTION);
    assert.equal(result.status, 'partial');
    assert.match(result.notice, /No connected source measures crunchiest/);
    assert.match(result.notice, /cannot name a winner/);
    assert.equal(result.subjectiveTerm, 'crunchiest');
    assert.deepEqual(result.findings.map(f => f.text), ['Jollibee is known for its fried chicken, Chickenjoy.']);
});

test('a true quote attached to a different claim is dropped by the app, even if the reviewer accepts it', async () => {
    const answer = answerWith(sources => [{
        text: "McDonald's Philippines has a different chicken product than Jollibee Philippines",
        evidence: [{ id: 'wiki-mcd', quote: "McDonald's Corporation is the world's largest chain of fast food restaurants" }]
    }]);
    const result = await answer(QUESTION);
    assert.deepEqual(result.findings, []);
    assert.equal(result.status, 'insufficient');
    assert.match(result.notice, /cannot name a winner/);
});

test('a plain factual question gets no subjective notice', async () => {
    const answer = answerWith(sources => [{
        text: 'Jollibee is known for its fried chicken, Chickenjoy.',
        evidence: [{ id: 'wiki-jb', quote: sources.find(s => s.id === 'wiki-jb').excerpt }]
    }]);
    const result = await answer('What is Jollibee known for compared with McDonald\'s?');
    assert.doesNotMatch(result.notice || '', /cannot name a winner/);
    assert.equal(result.findings.length, 1);
});
