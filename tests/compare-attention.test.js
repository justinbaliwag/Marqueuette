const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createAttentionComparison } = require('../server/use-cases/compare-attention');
const { createQuestionAnswer } = require('../server/use-cases/answer-question');

test('Model-planned views compare distinct articles over the same complete UTC dates', async () => {
    let secondDay = 20;
    let duplicate = false;
    const compareAttention = createAttentionComparison({
        now: () => Date.parse('2026-12-02T09:00:00Z'),
        resolveArticles: async () => [
            { pageid: 1, title: 'Article A' }, { pageid: duplicate ? 1 : 2, title: 'Article B' }
        ],
        loadPageviews: async (title, from, to) => {
            assert.equal(from, '2026112900');
            assert.equal(to, '2026113000');
            const items = [{ timestamp: from, views: 10 }];
            if (title === 'Article A' || secondDay !== null) {
                items.push({ timestamp: to, views: title === 'Article A' ? 15 : secondDay });
            }
            return { items, url: 'https://wikimedia.org/' + encodeURIComponent(title) };
        }
    });
    const answerQuestion = createQuestionAnswer({
        async generate(context) {
            assert.equal(context.sources, undefined, 'counts do not need a model-written total');
            return { queries: ['A', 'B'], aspect: 'Wikipedia views', pageviewTitles: ['Broken name', 'B'], pageviewDays: 2 };
        },
        compareAttention
    });
    const question = 'Which Wikipedia article was read most for A and B in the last two days?';
    const complete = await answerQuestion(question);
    assert.equal(complete.status, 'answered');
    assert.deepEqual(complete.attention.rows.map(row => row.views), [25, 30]);
    assert.equal(complete.attention.leader, 'Article B');
    secondDay = 15;
    assert.equal((await answerQuestion(question)).attention.leader, null);
    secondDay = null;
    const partial = await answerQuestion(question);
    assert.equal(partial.status, 'partial');
    assert.equal(partial.attention.rows[1].status, 'incomplete');
    assert.equal(partial.attention.rows[1].views, undefined);
    assert.equal(partial.attention.leader, null);
    duplicate = true;
    const overlapping = await answerQuestion(question);
    assert.equal(overlapping.attention.rows[1].status, 'unresolved');
    assert.equal(overlapping.attention.leader, null);
});

test('an open-ended matchup includes a live context chart while a specific criterion keeps its own scope', async () => {
    const searches = [];
    const chart = { complete: true, rows: [{ title: 'Jollibee' }, { title: 'KFC' }] };
    const answerQuestion = createQuestionAnswer({
        async generate({ question }) {
            return { queries: ['Jollibee', 'KFC'], aspect: question.includes('delivery') ? 'delivery' : 'overview' };
        },
        async search(term) {
            searches.push(term);
            return [];
        },
        async compareAttention(titles, days) {
            assert.deepEqual(titles, ['Jollibee', 'KFC']);
            assert.equal(days, 30);
            return chart;
        }
    });
    const overview = await answerQuestion('How do Jollibee and KFC stack up?');
    assert.deepEqual(overview.attention, { ...chart, contextual: true });
    assert.deepEqual(searches, ['Jollibee', 'KFC']);
    const comparison = await answerQuestion('How do Jollibee and KFC differ on delivery?');
    assert.equal(comparison.attention, null);
    assert.deepEqual(searches.slice(2), ['Jollibee', 'KFC', 'Jollibee delivery', 'KFC delivery']);
});
