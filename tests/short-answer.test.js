const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/domain/verdict');
require('../js/domain/chart-math');
const { shortAnswer: S } = require('../js/domain/short-answer');

const e = (name, mentions, sentiment, velocity, platforms) => ({ name, mentions, sentiment, velocity, platforms });
const text = line => line.map(p => p.text).join('');

test('1. Jollibee vs McDo clean sweep', () => {
    const r = S.shortAnswer([
        e('Jollibee', 12420, 68, 89, { tiktok: 48, instagram: 24, facebook: 28 }),
        e('McDo', 9340, 55, 83, { tiktok: 41, instagram: 31, facebook: 28 })
    ]);
    assert.equal(r.headline, 'Jollibee is winning the conversation.');
    assert.equal(r.subline, "People talk about it more, they sound happier about it, and the buzz is building faster than McDo's.");
    assert.deepEqual(r.reasons.map(c => c.winner), [0, 0, 0]);
    assert.equal(text(r.reasons[0].lines[0]), '57% vs 43%');
    assert.equal(text(r.reasons[0].lines[1]), '12,420 vs 9,340 posts');
    assert.equal(r.reasons[1].aria, 'Warmer feelings: Jollibee plus 68, McDo plus 55');
    assert.equal(r.watching.text, 'McDo is nearly level on Instagram.');
    assert.equal(text(r.watching.numbers), '51% vs 49%');
    assert.equal(r.footer, 'Based on 21,760 sample posts · last 30 days');
});

test('2. Nike vs Adidas: not a clean sweep', () => {
    const r = S.shortAnswer([e('Nike', 54, 66, 85), e('Adidas', 46, 75, 80)]);
    assert.equal(r.headline, "Nike is ahead, but it's not a clean sweep.");
    assert.match(r.subline, /Adidas still wins on sentiment\.$/);
    assert.equal(r.reasons[1].title, 'Adidas feels warmer');
    assert.equal(r.reasons[1].winner, 1);
    assert.equal(r.watching, null); // no per-app data: strip hidden
});

test('3. close beats not-a-clean-sweep', () => {
    const r = S.shortAnswer([e('A', 515, 40, 80), e('B', 485, 60, 70)]);
    assert.equal(r.headline, "A is ahead, but it's close.");
});

test('4. tied sentiment is a grey "level" card and blocks a clean sweep', () => {
    const r = S.shortAnswer([e('A', 60, 50, 90), e('B', 40, 50, 70)]);
    assert.equal(r.reasons[1].title, 'Feelings are level');
    assert.equal(r.reasons[1].winner, null);
    assert.match(r.subline, /Sentiment is a tie between A and B\./);
    assert.notEqual(r.headline, 'A is winning the conversation.');
});

test('5. three entities: all listed in rank order, third wins velocity', () => {
    const r = S.shortAnswer([e('McDo', 33, 70, 80), e('Jollibee', 41, 60, 84), e('Mang Inasal', 26, 62, 88)]);
    assert.equal(text(r.reasons[0].lines[0]), 'Jollibee 41% · McDo 33% · Mang Inasal 26%');
    assert.equal(text(r.reasons[2].lines[0]), 'Jollibee 84 · McDo 80 · Mang Inasal 88');
    assert.equal(r.reasons[2].title, 'Mang Inasal is picking up faster');
    assert.match(r.subline, /Mang Inasal still wins on velocity\./);
    assert.match(r.subline, /^People talk about it more\./);
});

test('runner-up leading an app is read first', () => {
    const r = S.shortAnswer([e('A', 60, 1, 1, { tiktok: 10, instagram: 90, facebook: 0 }), e('B', 40, 2, 2, { tiktok: 90, instagram: 10, facebook: 0 })]);
    assert.equal(r.watching.text, 'B leads on TikTok.');
    assert.equal(text(r.watching.numbers), '86% vs 14%');
});

test('6. four entities with the top share tied is a dead heat', () => {
    const r = S.shortAnswer([e('A', 30, 1, 1), e('B', 30, 2, 2), e('C', 20, 3, 3), e('D', 20, 4, 4)]);
    assert.equal(r.headline, "It's a dead heat between A and B.");
    assert.equal(r.reasons[0].title, 'Talk is level');
});

test('7. four entities render; five are refused', () => {
    const four = [e('A', 40, 1, 1), e('B', 30, 2, 2), e('C', 20, 3, 3), e('D', 10, 4, 4)];
    assert.equal(S.shortAnswer(four).reasons.length, 3);
    assert.throws(() => S.shortAnswer([...four, e('E', 5, 5, 5)]), /at most 4/);
});

test('reason-card dot takes the winning brand colour, none on a tie', () => {
    const colors = ['green', 'amber'];
    const r = S.shortAnswer([e('Nike', 54, 66, 85), e('Adidas', 46, 75, 80)]);
    assert.deepEqual(r.reasons.map(c => S.reasonDot(c, colors)), ['green', 'amber', 'green']);
    const tie = S.shortAnswer([e('A', 60, 50, 90), e('B', 40, 50, 70)]);
    assert.equal(S.reasonDot(tie.reasons[1], colors), null);
});
