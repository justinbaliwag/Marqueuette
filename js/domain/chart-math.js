/* =====================================================================
   DOMAIN — chart math (pure, no browser, no network)
   Share of Voice rollups, Sentiment vs Velocity scales and Benchmarking
   leaders. The page draws; this file only does the numbers, so a Node
   test can check every rule without a DOM.
   ===================================================================== */
(function (root, factory) {
    'use strict';
    const registry = (root.WSTDomain = root.WSTDomain || {});
    factory(registry);
    if (typeof module === 'object' && module.exports) module.exports = registry;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
    'use strict';

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

    /* 39700 -> "39.7K", 1250000 -> "1.3M", 940 -> "940". */
    function formatCompact(n) {
        const v = Math.round(num(n));
        const abs = Math.abs(v);
        if (abs >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
        if (abs >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
        return String(v);
    }

    const signed = n => `${n > 0 ? '+' : ''}${Math.round(n)}`;

    /* Brand share rounded once; competitors get the rest, so the pair always sums to 100. */
    function splitShare(brandCount, competitorCount) {
        const total = num(brandCount) + num(competitorCount);
        if (total <= 0) return { brand: 0, competitor: 0, total: 0 };
        const brand = Math.round((num(brandCount) / total) * 100);
        return { brand, competitor: 100 - brand, total };
    }

    /* ---- Adapters: fields the sample data may not carry yet ---- */

    /* Raw count on one channel. Prefer a measured count; else split the total by the platform mix. */
    function channelCount(e, key, total) {
        if (e.channelCounts && Number.isFinite(e.channelCounts[key])) return e.channelCounts[key];
        return Math.round(num(total) * num(e.platforms && e.platforms[key]) / 100);
    }

    function netSentiment(e) {
        return clamp(num(e.netSentiment != null ? e.netSentiment : e.sentiment), -100, 100);
    }

    /* A positive share needs counted positive / neutral / negative posts. A net
       score alone cannot say how many posts were positive, so with no counts
       this returns null and the caller drops the claim rather than inventing it. */
    function positivePct(e) {
        if (Number.isFinite(e.positivePct)) return clamp(e.positivePct, 0, 100);
        const c = e.sentimentCounts;
        if (!c) return null;
        const total = num(c.positive) + num(c.neutral) + num(c.negative);
        return total > 0 ? Math.round((num(c.positive) / total) * 100) : null;
    }

    /* The sample data carries a 0-100 velocity score, not measured % growth, so
       every chart reads it on its own scale. */
    const VELOCITY_SCALE = [0, 100];
    function velocityScore(e) {
        return clamp(num(e.velocity), VELOCITY_SCALE[0], VELOCITY_SCALE[1]);
    }

    /* ---- Share of Voice ---- */

    /* list[0] is the focal brand, whatever its size; everyone else is a competitor.
       The overall ring does not round its own share: shareOf comes from the one
       share table the verdict card and the rival bars also read, so the same
       metric can never show two different numbers. Channel rows split their own
       channel, a different denominator, and say so on the label. */
    function shareOfVoice(list, valueOf, channels, shareOf) {
        const brand = list[0];
        const rivals = list.slice(1);
        const rows = channels.map(([key, label]) => {
            const brandCount = channelCount(brand, key, valueOf(brand));
            const competitorCount = rivals.reduce((s, e) => s + channelCount(e, key, valueOf(e)), 0);
            return Object.assign({ key, label, brandCount, competitorCount }, splitShare(brandCount, competitorCount));
        });
        const brandCount = num(valueOf(brand));
        const competitorCount = rivals.reduce((s, e) => s + num(valueOf(e)), 0);
        const brandPct = clamp(Math.round(num(shareOf(brand))), 0, 100);
        return {
            brand, rivals, rows,
            overall: {
                brandCount, competitorCount, total: brandCount + competitorCount,
                brand: brandPct, competitor: 100 - brandPct
            }
        };
    }

    /* Inner % text only fits a segment at least this wide. */
    const MIN_LABEL_PCT = 12;
    const segmentLabel = pct => (pct >= MIN_LABEL_PCT ? `${Math.round(pct)}%` : '');

    /* ---- Sentiment vs Velocity ---- */

    function median(values) {
        const s = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
        if (!s.length) return 0;
        const m = Math.floor(s.length / 2);
        return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }

    /* Round tick steps (1, 2, 2.5, 5 x 10^n) that cover the domain. */
    function niceTicks(lo, hi, count = 5) {
        const raw = (hi - lo) / Math.max(1, count - 1);
        const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
        const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
        const ticks = [];
        for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) ticks.push(Math.round(t * 100) / 100);
        return ticks;
    }

    /* Area from zero: a bubble's area is its share of the largest volume, so half
       the mentions draws half the ink. Scaling radius between a floor and a
       ceiling instead would make any gap look the same size, large or small. */
    function bubbleRadius(value, max, rMax = 48) {
        const hi = Math.max(0, num(max));
        if (hi <= 0) return 0;
        return rMax * Math.sqrt(clamp(num(value), 0, hi) / hi);
    }

    /* Callout sits right of the bubble; within 15% of an edge it flips inward. */
    function calloutAnchor(px, py, plot, edge = 0.15) {
        const fx = (px - plot.x) / plot.w, fy = (py - plot.y) / plot.h;
        return {
            side: fx > 1 - edge ? 'left' : 'right',
            vert: fy < edge ? 'below' : fy > 1 - edge ? 'above' : 'middle'
        };
    }

    function calloutText(e) {
        return `${e.name} (sentiment ${signed(netSentiment(e))} | velocity ${Math.round(velocityScore(e))}/100 | ${formatCompact(e.mentions)} posts)`;
    }

    const QUADRANTS = {
        topLeft: 'ACTIVE CRISIS / BACKLASH',
        topRight: 'VIRAL WIN / ADVOCACY',
        bottomLeft: 'LOW-GRADE / FADING ISSUE',
        bottomRight: 'STEADY / NICHE LOVE'
    };

    /* ---- Benchmarking ---- */

    /* Axis i of n starts at 12 o'clock and runs clockwise. */
    function radarPoint(i, n, value, cx, cy, r) {
        const theta = (2 * Math.PI * i) / n - Math.PI / 2;
        const d = r * clamp(num(value), 0, 100) / 100;
        return [cx + d * Math.cos(theta), cy + d * Math.sin(theta)];
    }

    /* Top scorer, or tie when two or more share the top score. */
    function rowLeader(scores) {
        const top = Math.max(...scores.map(s => num(s.score)));
        const at = scores.filter(s => num(s.score) === top);
        return at.length === 1 ? { tie: false, name: at[0].name, label: `Lead: ${at[0].name}` }
            : { tie: true, name: null, names: at.map(s => s.name), label: `Tie: ${at.map(s => s.name).join(', ')}` };
    }

    /* Who leads the most driver rows. Tied rows count for no one, and a tie on
       the count itself names no leader, so the takeaway never overstates. */
    function driverWins(list, drivers) {
        const counts = new Map();
        let ties = 0;
        drivers.forEach(([key]) => {
            const lead = rowLeader(list.map(e => ({ name: e.name, score: e.drivers[key] })));
            if (lead.tie) { ties++; return; }
            counts.set(lead.name, (counts.get(lead.name) || 0) + 1);
        });
        const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
        const top = ranked[0];
        const unique = top && (!ranked[1] || ranked[1][1] < top[1]);
    return { leader: unique ? top[0] : null, count: unique ? top[1] : 0, ties, counts: Object.fromEntries(counts) };
    }

    /* The driver with the widest gap between its best and worst scorer. */
    function biggestGap(list, drivers) {
        let best = null;
        drivers.forEach(([key, label]) => {
            const sorted = list.slice().sort((a, b) => num(b.drivers[key]) - num(a.drivers[key]));
            const lead = sorted[0], trail = sorted[sorted.length - 1];
            const delta = num(lead.drivers[key]) - num(trail.drivers[key]);
            if (!best || delta > best.delta) {
                best = { key, label, delta, leader: lead.name, trailer: trail.name, leadScore: num(lead.drivers[key]), trailScore: num(trail.drivers[key]) };
            }
        });
        return best;
    }

    /* Daily series to SVG polyline points on a shared scale from zero, so
       two lines can be compared by height. Pure: numbers in, strings out. */
    function linePoints(seriesList, { width = 600, height = 220, pad = 28 } = {}) {
        const max = Math.max(1, ...seriesList.flat());
        const days = Math.max(...seriesList.map(series => series.length), 2);
        const x = index => pad + index * (width - 2 * pad) / (days - 1);
        const y = value => height - pad - value / max * (height - 2 * pad);
        return {
            max,
            lines: seriesList.map(series => series.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ')),
            ticks: niceTicks(0, max, 4).map(value => ({ value, y: +y(value).toFixed(1) }))
        };
    }

    D.chartMath = {
        formatCompact, signed, splitShare, channelCount, netSentiment, positivePct,
        VELOCITY_SCALE, velocityScore,
        shareOfVoice, MIN_LABEL_PCT, segmentLabel,
        median, niceTicks, bubbleRadius, calloutAnchor, calloutText, QUADRANTS,
        radarPoint, rowLeader, driverWins, biggestGap, linePoints
    };
});
