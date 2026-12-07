async function searchRecentNews(terms) {
    const phrases = terms.map(term => term.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').trim()).filter(Boolean);
    if (!phrases.length) return [];
    const query = phrases.map(phrase => '"' + phrase + '"').join(' OR ');
    const url = new URL('https://api.gdeltproject.org/api/v2/context/context');
    url.search = new URLSearchParams({
        query: phrases.length > 1 ? '(' + query + ')' : query,
        mode: 'artlist', maxrecords: '8', timespan: '24h', format: 'json'
    });
    let response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(35_000) });
    if (response.status === 429) {
        await new Promise(resolve => setTimeout(resolve, 7_000));
        response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(35_000) });
    }
    if (!response.ok) throw new Error('News search unavailable');
    const { articles = [] } = await response.json();
    const found = new Map();
    for (const article of articles) {
        const link = URL.parse(article.url);
        if (!link || link.protocol !== 'https:' || link.username || link.password
            || typeof article.title !== 'string' || typeof article.context !== 'string') continue;
        const excerpt = article.context.trim().slice(0, 650);
        if (!excerpt || found.has(link.href)) continue;
        found.set(link.href, {
            id: 'news-' + (found.size + 1),
            provider: 'GDELT',
            title: article.title.slice(0, 240),
            url: link.href,
            indexedAt: article.seendate,
            excerpt
        });
    }
    return [...found.values()];
}

module.exports = { searchRecentNews };
