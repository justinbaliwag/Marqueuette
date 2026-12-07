/* =====================================================================
   DOMAIN — matchup rules (pure, no browser, no network)
   Given names + a list of known entities, it says what the query means.
   It never touches the page and never invents numbers.
   ===================================================================== */
/* Dual module: the page shares it through window.WSTDomain, a plain Node
   test file imports it with require(). Same rules both ways. */
(function (root, factory) {
    'use strict';
    const registry = (root.WSTDomain = root.WSTDomain || {});
    factory(registry);
    if (typeof module === 'object' && module.exports) module.exports = registry;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
    'use strict';

    const MAX_COMPARE = 4; // how many entities can be compared at once

    /* Words that join two names instead of naming one. */
    const CONNECTORS = new Set(['vs', 'versus', 'and', 'or']);
    const LEAD_IN = /^(?:compare|benchmark|analyze|analyse)$/i;

    /* "vs." -> "vs", "," -> "" — punctuation never belongs to a name. */
    function bareWord(word) {
        return String(word || '').replace(/[.,;:!?]+/g, '');
    }

    /* "Jollibee vs McDo and and Huawei" -> ['Jollibee','McDo','Huawei']
       Word by word, so a doubled or stray "and" collapses instead of
       becoming a brand of its own. Repeats are dropped: asking for the
       same name twice is one entity, not a duplicate. */
    function parsePromptEntities(q, max = MAX_COMPARE) {
        const words = String(q || '')
            .replace(/[&,\u2013\u2014]/g, ' ')
            .split(/\s+/)
            .filter(Boolean);

        const names = [];
        let current = [];

        const flush = () => {
            const name = current.join(' ').replace(/\s+/g, ' ').trim();
            if (name) names.push(name);
            current = [];
        };

        words.forEach((word, i) => {
            const bare = bareWord(word);
            if (!bare) { flush(); return; }
            if (i === 0 && LEAD_IN.test(bare)) return;
            if (CONNECTORS.has(bare.toLowerCase())) { flush(); return; }
            current.push(bare);
        });
        flush();

        const seen = new Set();
        return names
            .filter(name => !CONNECTORS.has(name.toLowerCase()))
            .filter(name => {
                const key = name.toLowerCase();
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            })
            .slice(0, max);
    }

    /* Case-insensitive lookup in the known entity map.
       A name that is not in the map comes back marked unknown —
       never filled with made-up numbers. */
    function resolveEntity(rawName, knownEntities, category) {
        /* A name is never allowed to keep joining words at its edges,
           however many were typed ("and and Huawei" is just Huawei). */
        const clean = String(rawName || '')
            .replace(/^(?:(?:vs|versus|and|or)\s+)+/i, '')
            .replace(/(?:\s+(?:vs|versus|and|or))+$/i, '')
            .replace(/\s+/g, ' ')
            .trim();
        const key = clean.toLowerCase();
        const entities = knownEntities || {};
        if (entities[key]) return Object.assign({}, entities[key]);

        const isSkuPattern = /\b(pro|max|ultra|plus|dn|xm\d|\d+)\b/i.test(clean);
        return {
            name: clean,
            type: isSkuPattern ? 'product' : category,
            unknown: true
        };
    }

    /* Does a prompt read as a question for research rather than a list of names
       to chart? A question mark, a question word up front, or a "name" too long
       to be one all mean it is a question. */
    const QUESTION_START = /^(?:which|what|who|whose|why|how|when|where|is|are|was|were|does|do|did|can|could|should|would|will|has|have)\b/i;
    function looksLikeQuestion(q) {
        const text = String(q || '').trim();
        if (!text) return false;
        if (text.includes('?') || QUESTION_START.test(text)) return true;
        return parsePromptEntities(text).some(name => name.split(/\s+/).length > 4);
    }

    /* Breadcrumb text for a comparison title: cut with an ellipsis past max
       characters; full is the whole title for the tooltip. */
    function crumbLabel(title, max = 40) {
        const full = String(title || '').trim();
        return { text: full.length > max ? full.slice(0, max - 1).trimEnd() + '\u2026' : full, full };
    }

    D.crumbLabel = crumbLabel;
    D.MAX_COMPARE = MAX_COMPARE;
    D.looksLikeQuestion = looksLikeQuestion;
    D.parsePromptEntities = parsePromptEntities;
    D.resolveEntity = resolveEntity;
});
