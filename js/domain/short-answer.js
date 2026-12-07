/* =====================================================================
   DOMAIN — "The short answer" copy (pure, no browser, no network)
   Every sentence on the verdict card comes from the templates below,
   filled with numbers already in the result. No free-form AI text.
   Needs verdict.js (rankShares) and chart-math.js (channelCount) loaded.
   ===================================================================== */
(function (root, factory) {
    'use strict';
    const registry = (root.WSTDomain = root.WSTDomain || {});
    factory(registry);
    if (typeof module === 'object' && module.exports) module.exports = registry;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
    'use strict';

    const MAX_ENTITIES = 4;
    const CLOSE_GAP = 5; // share points between leader and runner-up that still count as "close"
    const APPS = [['tiktok', 'TikTok'], ['instagram', 'Instagram'], ['facebook', 'Facebook']];

    const finite = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
    const spokenSigned = n => (n > 0 ? 'plus ' : n < 0 ? 'minus ' : '') + Math.abs(n);
    const fmt = n => n.toLocaleString('en-US');
    const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
    /* "A", "A and B", "A, B, and C" */
    const andList = items => (items.length <= 2 ? items.join(' and ')
        : items.slice(0, -1).join(', ') + ', and ' + items[items.length - 1]);

    /* The strictly highest value wins; a shared top value is a tie. */
    function winnerOf(values) {
        const known = values.filter(v => v !== null);
        if (!known.length) return { tie: [] };
        const top = Math.max(...known);
        const at = values.map((v, i) => (v === top ? i : -1)).filter(i => i >= 0);
        return at.length === 1 ? { index: at[0] } : { tie: at };
    }

    /* list: the result profiles, in the order the page colours them.
       Returns indexes into list, so the caller keeps each entity's colour. */
    function shortAnswer(list, { sample = true, window = '30 days' } = {}) {
        if (!Array.isArray(list) || list.length < 2) throw new Error('A short answer needs at least 2 entities.');
        if (list.length > MAX_ENTITIES) throw new Error(`A short answer covers at most ${MAX_ENTITIES} entities.`);
        const { total, shares, ranked } = D.rankShares(list);
        const order = ranked.map(r => list.indexOf(r.e)); // list indexes, rank order
        const [lead, runner] = order;
        const name = i => list[i].name;
        const n = list.length;

        const pct = shares.map(s => s.pct);
        const posts = shares.map(s => s.value);
        const sent = list.map(e => (finite(e.netSentiment) ? Number(e.netSentiment) : finite(e.sentiment) ? Number(e.sentiment) : null))
            .map(v => (v === null ? null : Math.round(Math.max(-100, Math.min(100, v)))));
        const vel = list.map(e => (finite(e.velocity) ? Math.round(Math.max(0, Math.min(100, Number(e.velocity)))) : null));

        const measures = [
            { key: 'share', word: 'share', values: pct, show: v => `${v}%`, speak: v => `${v}%` },
            { key: 'sentiment', word: 'sentiment', values: sent, show: signed, speak: spokenSigned },
            { key: 'velocity', word: 'velocity', values: vel, show: String, speak: String }
        ].map(m => ({ ...m, ...winnerOf(m.values) }));
        const [share, sentiment, velocity] = measures;
        const leaderWins = m => m.index === lead;

        /* Headline: first matching rule wins. */
        let headline;
        if (share.tie) headline = `It's a dead heat between ${andList(share.tie.map(name))}.`;
        else if (pct[lead] - pct[runner] < CLOSE_GAP) headline = `${name(lead)} is ahead, but it's close.`;
        else if (measures.every(leaderWins)) headline = `${name(lead)} is winning the conversation.`;
        else headline = `${name(lead)} is ahead, but it's not a clean sweep.`;

        /* Sub-line */
        const clause = {
            share: 'people talk about it more',
            sentiment: 'they sound happier about it',
            velocity: n === 2 ? `the buzz is building faster than ${name(runner)}'s` : 'the buzz is building fastest'
        };
        const won = measures.filter(leaderWins).map(m => clause[m.key]);
        const sentences = won.length ? [cap(andList(won)) + '.'] : [];
        const byWinner = new Map();
        measures.forEach(m => {
            if (m.index !== undefined && m.index !== lead) byWinner.set(m.index, [...(byWinner.get(m.index) || []), m.word]);
        });
        byWinner.forEach((words, i) => sentences.push(`${name(i)} still wins on ${andList(words)}.`));
        measures.filter(m => m.tie && m.tie.length).forEach(m =>
            sentences.push(`${cap(m.word)} is a tie between ${andList(m.tie.map(name))}.`));
        const subline = sentences.join(' ');

        /* Reason cards: always three, in measure order. */
        const TITLES = {
            share: { lead: 'More talked about', other: w => `${w} is more talked about`, tie: 'Talk is level' },
            sentiment: { lead: 'Warmer feelings', other: w => `${w} feels warmer`, tie: 'Feelings are level' },
            velocity: { lead: 'Picking up faster', other: w => `${w} is picking up faster`, tie: 'Momentum is level' }
        };
        const CONTEXT = { sentiment: 'Scale −100 to +100', velocity: 'Score out of 100' };
        /* A numbers line is a list of parts: { text, index } is coloured, { text } is plain. */
        const valueLine = m => (n === 2
            ? [{ text: m.values[lead] === null ? '—' : m.show(m.values[lead]), index: lead }, { text: ' vs ' },
                { text: m.values[runner] === null ? '—' : m.show(m.values[runner]), index: runner }]
            : order.flatMap((i, k) => [...(k ? [{ text: ' · ' }] : []),
                { text: `${name(i)} ${m.values[i] === null ? '—' : m.show(m.values[i])}`, index: i }]));
        const reasons = measures.map(m => {
            const t = TITLES[m.key];
            const winner = m.index !== undefined ? m.index : null;
            const title = winner === null ? t.tie : winner === lead ? t.lead : t.other(name(winner));
            const lines = [valueLine(m)];
            if (m.key === 'share') lines.push([{ text: (n === 2 ? `${fmt(posts[lead])} vs ${fmt(posts[runner])}` : order.map(i => fmt(posts[i])).join(' · ')) + ' posts', muted: true }]);
            else lines.push([{ text: CONTEXT[m.key], muted: true }]);
            const spoken = order.map(i => `${name(i)} ${m.values[i] === null ? 'not available' : m.speak(m.values[i])}`).join(', ');
            return { key: m.key, title, winner, lines, aria: `${title}: ${spoken}` };
        });

        return { headline, subline, reasons, watching: worthWatching(list, order), leader: lead, order,
            footer: sample ? `Based on ${fmt(total)} sample posts · last ${window}` : `Based on ${fmt(total)} posts · last ${window}`,
            sample };
    }

    /* The app where the race is tightest, or where a rank-3+ entity leads. */
    function worthWatching(list, order) {
        const M = D.chartMath;
        const hasApps = list.every(e => e.channelCounts || e.platforms);
        if (!hasApps) return null;
        const [lead, runner] = order;
        const apps = APPS.map(([key, label]) => {
            const counts = list.map(e => M.channelCount(e, key, e.mentions));
            const pcts = D.rankShares(counts.map(c => ({ c })), x => x.c).shares.map(s => s.pct);
            return { label, pcts, total: counts.reduce((a, b) => a + b, 0) };
        }).filter(a => a.total > 0);
        if (!apps.length) return null;
        const nums = (a, b, app) => [{ text: `${app.pcts[a]}%`, index: a }, { text: ' vs ' }, { text: `${app.pcts[b]}%`, index: b }];

        for (const app of apps) {
            const top = Math.max(...app.pcts);
            const leaders = app.pcts.map((p, i) => (p === top ? i : -1)).filter(i => i >= 0);
            const outsider = order.slice(2).find(i => leaders.length === 1 && leaders[0] === i);
            if (outsider !== undefined) return { text: `${list[outsider].name} leads on ${app.label}.`, numbers: nums(outsider, lead, app) };
        }
        const tight = apps.reduce((best, app) => (app.pcts[lead] - app.pcts[runner] < best.pcts[lead] - best.pcts[runner] ? app : best));
        const gap = tight.pcts[lead] - tight.pcts[runner];
        const text = gap <= 0 ? `${list[runner].name} leads on ${tight.label}.`
            : gap <= 4 ? `${list[runner].name} is nearly level on ${tight.label}.`
                : `${list[lead].name}'s narrowest lead is on ${tight.label}.`;
        // Whoever leads the app is read first.
        return { text, numbers: gap <= 0 ? nums(runner, lead, tight) : nums(lead, runner, tight) };
    }

    /* A reason card's dot takes the winner's colour; a tie has no winner colour. */
    const reasonDot = (reason, colors) => (reason.winner === null ? null : colors[reason.winner]);

    D.shortAnswer = { shortAnswer, worthWatching, reasonDot, CLOSE_GAP, MAX_ENTITIES };
});
