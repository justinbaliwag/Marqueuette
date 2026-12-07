const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#x27': "'", '#39': "'", '#x2F': '/' };

function commentText(html) {
    return html.replace(/<[^>]*>/g, ' ').replace(/&([\w#]+);/g, (encoded, name) =>
        Object.hasOwn(entities, name) ? entities[name] : encoded).replace(/\s+/g, ' ').trim();
}

/* The aspect travels as optional wording: Algolia ranks the entity's comments
   by it instead of requiring every word, so asking about one facet does not
   turn into no results. A requested window is a filter, because a comment from
   outside it is not an answer about that window. */
async function searchDiscussions(term, { aspect = '', sinceDays = 0 } = {}) {
    const facet = typeof aspect === 'string' ? aspect.trim() : '';
    const url = new URL('https://hn.algolia.com/api/v1/search');
    const params = {
        query: facet ? term + ' ' + facet : term,
        tags: 'comment',
        hitsPerPage: '8'
    };
    if (facet) params.optionalWords = facet;
    if (Number.isFinite(sinceDays) && sinceDays > 0) {
        params.numericFilters = 'created_at_i>=' + Math.floor(Date.now() / 1000 - sinceDays * 86_400);
    }
    url.search = new URLSearchParams(params);
    const request = () => fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    const response = await request().catch(error => {
        if (error.name !== 'TimeoutError') throw error;
        return request();
    });
    if (!response.ok) throw new Error('Hacker News search unavailable');
    const { hits } = await response.json();
    if (!Array.isArray(hits)) throw new Error('Invalid Hacker News response');
    const matches = new RegExp('(?:^|[^\\p{L}\\p{N}])' + RegExp.escape(term) + '(?=$|[^\\p{L}\\p{N}])', 'iu');
    const comments = [];
    for (const hit of hits) {
        if (!/^\d+$/.test(hit.objectID) || typeof hit.comment_text !== 'string'
            || !Number.isFinite(Date.parse(hit.created_at))) continue;
        const text = commentText(hit.comment_text);
        const match = matches.exec(text);
        if (!match) continue;
        const start = Math.max(0, match.index - 130);
        comments.push({
            id: 'hn-' + hit.objectID,
            provider: 'Hacker News',
            searchTerm: term,
            title: typeof hit.story_title === 'string' ? hit.story_title.slice(0, 180) : 'Hacker News comment',
            url: 'https://news.ycombinator.com/item?id=' + hit.objectID,
            publishedAt: hit.created_at,
            excerpt: text.slice(start, start + 480)
        });
        if (comments.length === 2) break;
    }
    return comments;
}

module.exports = { searchDiscussions };
