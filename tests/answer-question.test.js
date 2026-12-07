const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createQuestionAnswer } = require('../server/use-cases/answer-question');

test('research searches each named entity and rejects unknown sources or invented quotes', async () => {
    const searched = [];
    const newsTerms = [];
    const discussionTerms = [];
    let plans = 0;
    const answerQuestion = createQuestionAnswer({
        async search(term) {
            searched.push(term);
            if (term === 'Manila') throw new Error('source unavailable');
            return [{ id: term, title: term, excerpt: term + ' is a city in the Philippines.' }];
        },
        async searchNews(terms) {
            newsTerms.push(...terms);
            return [];
        },
        async searchDiscussions(term) {
            discussionTerms.push(term);
            return [];
        },
        async generate({ sources, claims, evidence }) {
            if (claims) {
                assert.deepEqual(evidence.map(source => source.id), ['Cebu', 'Davao', 'Cebu transport', 'Davao transport', 'Manila transport']);
                assert.deepEqual(claims.map(claim => claim.text), [
                    'Both places are cities.',
                    'Both cities have free public transit.',
                    'Compare transport options in both cities.'
                ]);
                return { accepted: [0, 2, 99] };
            }
            if (!sources) {
                plans++;
                if (plans === 1) return { queries: ['Which fits a family trip better: Cebu, Davao, or Manila?'] };
                return {
                    queries: ['Cebu', 'Davao', 'Manila', 'Cebu'],
                    aspect: 'transport',
                    newsEntities: ['Cebu', 'Davao', 'Manila'],
                    discussionEntities: ['Cebu', 'Davao', 'Cebu']
                };
            }
            assert.deepEqual(sources.map(source => source.id), [
                'Cebu', 'Davao', 'Cebu transport', 'Davao transport', 'Manila transport'
            ]);
            return {
                findings: [
                    { text: 'Both places are cities.', evidence: sources.map(source => ({ id: source.id, quote: source.excerpt })) },
                    { text: 'Both cities have free public transit.', evidence: [{ id: 'Cebu', quote: sources[0].excerpt }] },
                    { text: 'Invented source', evidence: [{ id: 'made-up-source', quote: sources[0].excerpt }] },
                    { text: 'Invented quote', evidence: [{ id: 'Cebu', quote: 'Unsupported quotation' }] }
                ],
                recommendations: [{
                    text: 'Compare transport options in both cities.',
                    evidence: sources.map(source => ({ id: source.id, quote: source.excerpt }))
                }]
            };
        }
    });
    const result = await answerQuestion('Which fits a family trip better: Cebu, Davao, or Manila?');
    assert.equal(plans, 2);
    assert.deepEqual(searched, ['Cebu', 'Davao', 'Manila', 'Cebu transport', 'Davao transport', 'Manila transport']);
    assert.deepEqual(newsTerms, ['Cebu', 'Davao', 'Manila']);
    assert.deepEqual(discussionTerms, ['Cebu', 'Davao']);
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.findings.map(item => item.text), ['Both places are cities.']);
    assert.equal(result.recommendations.length, 1);
});

test('community findings display the attributed source excerpt even when the model reverses its meaning', async () => {
    const excerpt = 'I run the models locally, no account required.';
    let quote = excerpt;
    const answerQuestion = createQuestionAnswer({
        search: async () => [],
        searchDiscussions: async term => term === 'Local runner'
            ? [{ id: 'hn-1', provider: 'Hacker News', searchTerm: term, excerpt }]
            : [{ id: 'hn-2', provider: 'Hacker News', searchTerm: term, excerpt: 'Other runner has a desktop interface.' }],
        async generate({ sources, claims }) {
            if (claims) return { accepted: [0] };
            if (!sources) return { queries: ['Local runner', 'Other runner'], discussionEntities: ['Local runner'] };
            const misleading = {
                text: 'The commenter says that an account is required.',
                evidence: [{ id: 'hn-1', quote }]
            };
            return { findings: [misleading, misleading], recommendations: [misleading] };
        }
    });
    const question = 'What did Hacker News commenters say about Local runner compared with Other runner?';
    const result = await answerQuestion(question);
    /* The selected comment speaks for itself, and the uncited one is not
       promoted into the answer just because it was retrieved. */
    assert.deepEqual(result.findings, [
        { text: 'Hacker News commenter: “' + excerpt + '”', citations: ['hn-1'], quotes: [{ id: 'hn-1', quote: excerpt }] }
    ]);
    assert.deepEqual(result.recommendations, []);
    quote = 'An account is required';
    const unsupported = await answerQuestion(question);
    assert.equal(unsupported.status, 'insufficient');
    assert.deepEqual(unsupported.findings, []);
    assert.deepEqual(unsupported.recommendations, []);
});
