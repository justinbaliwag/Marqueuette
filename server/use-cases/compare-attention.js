const DAY = 86_400_000;

function createAttentionComparison({ resolveArticles, loadPageviews, now = Date.now }) {
    return async function compareAttention(titles, days) {
        const today = Math.floor(now() / DAY) * DAY;
        const end = today - 2 * DAY;
        const start = end - (days - 1) * DAY;
        const dates = Array.from({ length: days }, (_, index) =>
            new Date(start + index * DAY).toISOString().slice(0, 10));
        const timestamps = dates.map(date => date.replaceAll('-', '') + '00');
        const articles = await resolveArticles(titles);
        const seen = new Set();
        const rows = await Promise.all(titles.map(async (requestedTitle, index) => {
            const article = articles[index];
            if (!article || seen.has(article.pageid)) return { requestedTitle, status: 'unresolved' };
            seen.add(article.pageid);
            const row = {
                requestedTitle,
                title: article.title,
                articleUrl: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(article.title.replaceAll(' ', '_'))
            };
            try {
                const { items, url } = await loadPageviews(article.title, timestamps[0], timestamps.at(-1));
                const counts = new Map(items
                    .filter(item => Number.isSafeInteger(item.views) && item.views >= 0)
                    .map(item => [item.timestamp, item.views]));
                const complete = items.length === days && timestamps.every(timestamp => counts.has(timestamp));
                if (!complete) return { ...row, url, status: 'incomplete' };
                /* The daily series is kept so a trend question can be drawn as a line. */
                const daily = timestamps.map(timestamp => counts.get(timestamp));
                const views = daily.reduce((total, count) => total + count, 0);
                /* First week against last week, so a trend answer has a measured change. */
                const span = Math.min(7, Math.floor(days / 2));
                const firstWeek = daily.slice(0, span).reduce((a, b) => a + b, 0);
                const lastWeek = daily.slice(-span).reduce((a, b) => a + b, 0);
                const changePct = span && firstWeek ? Math.round((lastWeek - firstWeek) / firstWeek * 100) : null;
                return { ...row, url, views, daily, span, firstWeek, lastWeek, changePct, status: 'complete' };
            } catch {
                return { ...row, status: 'incomplete' };
            }
        }));
        const complete = rows.every(row => row.status === 'complete');
        const leaders = complete ? rows.filter(row => row.views === Math.max(...rows.map(item => item.views))) : [];
        /* Code, not the model, ranks the totals and works out the gaps. */
        const ranking = rows.filter(row => row.status === 'complete')
            .sort((a, b) => b.views - a.views)
            .map((row, index, list) => ({
                title: row.title, views: row.views, rank: index + 1,
                behindLeader: list[0].views - row.views,
                shareOfLeader: list[0].views ? Math.round(row.views / list[0].views * 100) : 0
            }));
        return {
            start: dates[0],
            end: dates.at(-1),
            dates,
            unit: 'article views',
            rows,
            ranking,
            leader: rows.length > 1 && leaders.length === 1 ? leaders[0].title : null,
            complete
        };
    };
}

module.exports = { createAttentionComparison };
