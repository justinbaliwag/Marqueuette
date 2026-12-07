const origin = 'https://en.wikipedia.org';

async function wikipediaJson(path, params) {
    const url = new URL(path, origin);
    if (params) url.search = new URLSearchParams(params);
    const response = await fetch(url, {
        headers: { 'User-Agent': 'MarqueuetteRAG/0.1 (https://github.com/justinbaliwag/Marqueuette)' },
        redirect: 'error',
        signal: AbortSignal.timeout(8_000)
    });
    if (!response.ok) throw new Error('Wikipedia request failed');
    return response.json();
}

/* Three results per term: the second and third often hold the product line or
   parent company that the typed name only hints at. searchTerm records which
   requested name found the page, so coverage checks can match aliases. */
async function searchWikipedia(query) {
    const { pages } = await wikipediaJson('/w/rest.php/v1/search/page', { q: query, limit: '5' });
    return pages.filter(page => Number.isSafeInteger(page.id) && typeof page.key === 'string'
        && typeof page.excerpt === 'string')
        .slice(0, 3)
        .map(page => ({
            id: 'wiki-' + page.id,
            provider: 'Wikipedia',
            title: page.title,
            url: origin + '/wiki/' + encodeURIComponent(page.key),
            excerpt: page.excerpt.replace(/<\/?span[^>]*>/g, '').slice(0, 650),
            searchTerm: query
        }));
}

const SKIPPED_SECTIONS = /^(?:see also|references|external links|further reading|notes|bibliography|sources|citations|footnotes|gallery)$/i;
/* Sections most articles of any kind carry, used when the question names no criterion. */
const USEFUL_SECTIONS = /\b(?:history|overview|products?|services|features?|specifications?|design|hardware|reception|operations?|business|economy|demographics|performance|menu|ownership|controvers(?:y|ies)|awards|career|description)\b/i;
const LEAD_CHARS = 600;
const SECTION_CHARS = 500;

/* Picks the article lead plus the sections that best match the question, so a
   long article contributes its relevant parts instead of only its first lines.
   Pure: text in, text out. */
function selectSections(text, terms, { sections: keep = 3 } = {}) {
    const parts = String(text || '').split(/^={2,}\s*(.+?)\s*={2,}\s*$/m);
    const lead = parts[0].trim().slice(0, LEAD_CHARS);
    const words = new Set(String(terms || '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);
    const scored = [];
    for (let i = 1; i < parts.length; i += 2) {
        const heading = parts[i].trim();
        const body = (parts[i + 1] || '').trim();
        if (!body || SKIPPED_SECTIONS.test(heading)) continue;
        const haystack = (heading + ' ' + body.slice(0, 1500)).toLowerCase();
        let score = [...words].filter(word => haystack.includes(word)).length * 2;
        if (USEFUL_SECTIONS.test(heading)) score += 1;
        if (score > 0) scored.push({ heading, body, score, order: i });
    }
    const chosen = scored.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, keep)
        .sort((a, b) => a.order - b.order);
    return [lead, ...chosen.map(({ heading, body }) => heading + ': ' + body.slice(0, SECTION_CHARS))]
        .filter(Boolean).join('\n\n');
}

/* Full article text, one request per page: the API returns only one full
   extract per request. terms steers which sections are kept. */
async function loadWikipediaExtracts(sources, terms = '') {
    return Promise.all(sources.map(async source => {
        try {
            const data = await wikipediaJson('/w/api.php', {
                action: 'query', prop: 'extracts|pageprops', explaintext: '1', exsectionformat: 'wiki',
                ppprop: 'wikibase_item', format: 'json', formatversion: '2',
                pageids: source.id.slice('wiki-'.length)
            });
            const page = data.query.pages[0] || {};
            return {
                ...source,
                introduction: selectSections(page.extract, terms + ' ' + (source.searchTerm || '')),
                wikibaseItem: page.pageprops?.wikibase_item
            };
        } catch {
            return { ...source, introduction: '' };
        }
    }));
}

async function resolveWikipediaArticles(titles) {
    const { query } = await wikipediaJson('/w/api.php', {
        action: 'query', format: 'json', formatversion: '2', redirects: '1',
        prop: 'pageprops', ppprop: 'disambiguation', titles: titles.join('|')
    });
    const aliases = new Map([...(query.normalized || []), ...(query.redirects || [])]
        .map(entry => [entry.from, entry.tofragment ? null : entry.to]));
    const articles = new Map(query.pages.filter(page => page.ns === 0 && !page.missing
        && Number.isSafeInteger(page.pageid) && !Object.hasOwn(page.pageprops || {}, 'disambiguation'))
        .map(page => [page.title, page]));
    return titles.map(requestedTitle => {
        let title = requestedTitle;
        const visited = new Set();
        while (aliases.has(title)) {
            if (visited.has(title)) return null;
            visited.add(title);
            title = aliases.get(title);
        }
        return articles.get(title) || null;
    });
}

async function loadWikipediaPageviews(title, start, end) {
    const key = encodeURIComponent(title.replaceAll(' ', '_'));
    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia.org/all-access/user/${key}/daily/${start}/${end}`;
    const { items } = await wikipediaJson(url);
    return { url, items };
}

module.exports = { searchWikipedia, loadWikipediaExtracts, selectSections, resolveWikipediaArticles, loadWikipediaPageviews };
