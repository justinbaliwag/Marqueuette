/* Chart math on its own: Share of Voice rollups, matrix scales, benchmark leaders. */
const test = require('node:test');
const assert = require('node:assert');
const { chartMath: M, rankShares } = Object.assign(
    {},
    require('../js/domain/chart-math.js'),
    require('../js/domain/verdict.js')
);

const CH = [['tiktok', 'TikTok'], ['instagram', 'Instagram']];
const brand = { name: 'A', mentions: 1000, platforms: { tiktok: 90, instagram: 10 } };
const rival = { name: 'B', mentions: 3000, platforms: { tiktok: 10, instagram: 90 } };

/* The page always hands shareOfVoice the shared table; these tests do the same. */
const shareOf = list => {
    const { shares } = rankShares(list, e => e.mentions);
    return e => (shares.find(s => s.e === e) || { pct: 0 }).pct;
};
const sovOf = list => M.shareOfVoice(list, e => e.mentions, CH, shareOf(list));

test('share of voice splits each channel on its own, and totals raw volume', () => {
    const sov = sovOf([brand, rival]);
    assert.deepStrictEqual(sov.rows.map(r => [r.brand, r.competitor]), [[75, 25], [4, 96]]);
    // Averaging the channels would say 40%; raw volume says 1000 / 4000.
    assert.strictEqual(sov.overall.brand, 25);
    assert.strictEqual(sov.overall.brand + sov.overall.competitor, 100);
    assert.strictEqual(sov.overall.total, 4000);
    assert.strictEqual(sov.overall.brandCount, 1000);
});

test('the first name stays focal even when it is behind', () => {
    const sov = sovOf([brand, rival]);
    assert.strictEqual(sov.brand.name, 'A');
    assert.deepStrictEqual(sov.rivals.map(e => e.name), ['B']);
    // Same two entities, named the other way round.
    assert.strictEqual(sovOf([rival, brand]).brand.name, 'B');
});

test('the donut ring and the verdict table report one share per metric', () => {
    // Three equal brands: rounding each share on its own gives 33+33+33 = 99.
    const list = [{ name: 'A', mentions: 10 }, { name: 'B', mentions: 10 }, { name: 'C', mentions: 10 }];
    const { shares } = rankShares(list, e => e.mentions);
    assert.strictEqual(shares.reduce((s, r) => s + r.pct, 0), 100);

    const sov = M.shareOfVoice(list, e => e.mentions, CH, shareOf(list));
    // The ring's focal slice is that table's row, and its rival slice is exactly
    // what the rival bars add up to.
    assert.strictEqual(sov.overall.brand, shares[0].pct);
    assert.strictEqual(sov.overall.competitor, shares[1].pct + shares[2].pct);
});

test('rounded shares always add to 100', () => {
    const s = M.splitShare(1, 2); // 33.3 / 66.7
    assert.strictEqual(s.brand + s.competitor, 100);
    assert.deepStrictEqual(M.splitShare(0, 0), { brand: 0, competitor: 0, total: 0 });
});

test('segments under 12% hide their label', () => {
    assert.strictEqual(M.segmentLabel(11.9), '');
    assert.strictEqual(M.segmentLabel(12), '12%');
});

test('compact volume format', () => {
    assert.strictEqual(M.formatCompact(39700), '39.7K');
    assert.strictEqual(M.formatCompact(2000), '2K');
    assert.strictEqual(M.formatCompact(940), '940');
    assert.strictEqual(M.formatCompact(1250000), '1.3M');
});

test('velocity stays the 0-100 sample score, never a % growth', () => {
    assert.deepStrictEqual(M.VELOCITY_SCALE, [0, 100]);
    assert.strictEqual(M.velocityScore({ velocity: 89 }), 89);
    assert.strictEqual(M.velocityScore({ velocity: 70 }), 70);   // not 0% growth
    assert.strictEqual(M.velocityScore({ velocity: 140 }), 100); // off-scale clamps
    assert.strictEqual(M.velocityScore({}), 0);
    // No velocityPct door: the score is the only thing the data measures.
    assert.strictEqual(M.velocityScore({ velocity: 80, velocityPct: 500 }), 80);
});

test('a positive share is only shown when posts were classified', () => {
    // Net sentiment alone cannot say how many posts were positive.
    assert.strictEqual(M.positivePct({ sentiment: 68 }), null);
    assert.strictEqual(M.positivePct({ netSentiment: -20 }), null);
    assert.strictEqual(M.positivePct({ sentiment: 68, positivePct: 54 }), 54);
    assert.strictEqual(M.positivePct({ sentimentCounts: { positive: 30, neutral: 50, negative: 20 } }), 30);
    assert.strictEqual(M.positivePct({ sentimentCounts: { positive: 0, neutral: 0, negative: 0 } }), null);
});

test('bubble area is proportional to mentions, from zero', () => {
    const area = r => Math.PI * r * r;
    assert.strictEqual(M.bubbleRadius(10000, 10000), 48);
    assert.strictEqual(M.bubbleRadius(0, 10000), 0);
    // Half the mentions draws half the ink, not a floor-to-ceiling radius.
    assert.ok(Math.abs(area(M.bubbleRadius(5000, 10000)) / area(48) - 0.5) < 1e-9);
    assert.ok(Math.abs(area(M.bubbleRadius(100, 10000)) / area(48) - 0.01) < 1e-9);
    assert.strictEqual(M.bubbleRadius(99999, 10000), 48); // off-scale clamps
    assert.strictEqual(M.bubbleRadius(10, 0), 0);
});

test('callouts flip inward within 15% of an edge', () => {
    const plot = { x: 0, y: 0, w: 100, h: 100 };
    assert.deepStrictEqual(M.calloutAnchor(50, 50, plot), { side: 'right', vert: 'middle' });
    assert.deepStrictEqual(M.calloutAnchor(90, 5, plot), { side: 'left', vert: 'below' });
    assert.deepStrictEqual(M.calloutAnchor(10, 95, plot), { side: 'right', vert: 'above' });
    assert.strictEqual(
        M.calloutText({ name: 'Topic A', sentiment: 65, velocity: 89, mentions: 12400 }),
        'Topic A (sentiment +65 | velocity 89/100 | 12.4K posts)'
    );
});

test('radar vertices start at 12 o\'clock and go clockwise', () => {
    const [x0, y0] = M.radarPoint(0, 4, 100, 0, 0, 10);
    const [x1, y1] = M.radarPoint(1, 4, 50, 0, 0, 10);
    assert.ok(Math.abs(x0) < 1e-9 && Math.abs(y0 + 10) < 1e-9);
    assert.ok(Math.abs(x1 - 5) < 1e-9 && Math.abs(y1) < 1e-9);
});

test('row leader and biggest gap', () => {
    assert.strictEqual(M.rowLeader([{ name: 'A', score: 80 }, { name: 'B', score: 90 }]).label, 'Lead: B');
    assert.strictEqual(M.rowLeader([{ name: 'A', score: 90 }, { name: 'B', score: 90 }]).label, 'Tie: A, B');
    assert.strictEqual(M.rowLeader([{ name: 'A', score: 90 }, { name: 'B', score: 90 }, { name: 'C', score: 70 }]).label, 'Tie: A, B');
    const list = [
        { name: 'A', drivers: { speed: 74, quality: 93 } },
        { name: 'B', drivers: { speed: 90, quality: 80 } }
    ];
    const gap = M.biggestGap(list, [['speed', 'Speed'], ['quality', 'Quality']]);
    assert.deepStrictEqual([gap.label, gap.leader, gap.trailer, gap.delta], ['Speed', 'B', 'A', 16]);
});

test('driver wins name a leader only when one entity leads the most rows', () => {
    const drivers = [['speed', 'Speed'], ['quality', 'Quality'], ['value', 'Value']];
    const clear = M.driverWins([
        { name: 'A', drivers: { speed: 90, quality: 80, value: 70 } },
        { name: 'B', drivers: { speed: 80, quality: 70, value: 90 } }
    ], drivers);
    assert.deepStrictEqual([clear.leader, clear.count, clear.ties], ['A', 2, 0]);
    const even = M.driverWins([
        { name: 'A', drivers: { speed: 90, quality: 70, value: 80 } },
        { name: 'B', drivers: { speed: 80, quality: 90, value: 80 } }
    ], drivers);
    assert.deepStrictEqual([even.leader, even.count, even.ties], [null, 0, 1]);
});
