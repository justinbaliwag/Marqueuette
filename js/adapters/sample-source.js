/* =====================================================================
   ADAPTER — sample data
   The plug that answers from js/data/demo-data.js.
   Swap this plug file for a real TikTok one and the rules never change.
   ===================================================================== */

(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) { module.exports = factory(root); return; }
    root.WSTAdapters = root.WSTAdapters || {};
    root.WSTAdapters.createSampleSource = factory(root).createSampleSource;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    /* D = the domain rules. The page passes window.WSTDomain, a test passes
       the object it just required. */
    const ALIASES = {
        "mcdonald's": 'mcdo', 'mcdonalds': 'mcdo', 'mcdonald': 'mcdo', 'mcdo': 'mcdo',
        "shakey's": 'shakeys', "max's restaurant": 'maxs restaurant', "max's": 'maxs restaurant',
        "andok's": 'andoks', "angel's burger": 'angels burger'
    };

    function seeded(name) {
        let state = 2166136261;
        for (const char of String(name).toLowerCase()) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
        return (low, high) => {
            state = Math.imul(state ^ (state >>> 15), 2246822507) >>> 0;
            state = Math.imul(state ^ (state >>> 13), 3266489909) >>> 0;
            return low + ((state ^ (state >>> 16)) >>> 0) % (high - low + 1);
        };
    }

    function generatedProfile(name, category) {
        const pick = seeded(name);
        const tiktok = pick(36, 50), instagram = pick(16, 34);
        return {
            name, type: category === 'product' ? 'product' : 'brand', generated: true,
            mentions: pick(2400, 11800), avgLikes: pick(320, 940), commentRatio: pick(52, 90),
            shareAmp: pick(55, 92), velocity: pick(55, 92), sentiment: pick(30, 74), ugc: pick(55, 93), reach: pick(55, 95),
            drivers: { speed: pick(60, 94), aesthetic: pick(60, 94), value: pick(60, 94), quality: pick(60, 94), service: pick(60, 94) },
            platforms: { tiktok, instagram, facebook: 100 - tiktok - instagram }
        };
    }

    function createSampleSource(data, D) {
        const source = data || {};
        const rules = D || (root.WSTDomain || {});
        const entities = source.entities || {};
        const matchups = source.matchups || { brand: [], product: [] };
        const posts = source.posts || [];

        return {
            getProfiles(rawNames, category) {
                const resolve = rules.resolveEntity;
                return rawNames.map(n => resolve(n, entities, category));
            },
            getMatchupSuggestions(category) {
                return matchups[category] || [];
            },
            getPulsePosts() {
                return posts;
            },
            /* Known names found anywhere in free text, in the order typed.
               Longer names win, so "Galaxy S24 Ultra" is not read as "Galaxy S24". */
            findKnownNames(text) {
                const lower = ' ' + String(text || '').toLowerCase().replace(/[’`]/g, "'") + ' ';
                const keys = Object.keys(entities).concat(Object.keys(ALIASES))
                    .sort((a, b) => b.length - a.length);
                const taken = [];
                const found = [];
                for (const key of keys) {
                    const pattern = new RegExp('(^|[^a-z0-9])' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[^a-z0-9]|$)', 'g');
                    let match;
                    while ((match = pattern.exec(lower))) {
                        const start = match.index + match[1].length;
                        const end = start + key.length;
                        if (taken.some(([a, b]) => start < b && end > a)) continue;
                        taken.push([start, end]);
                        const entity = entities[ALIASES[key] || key];
                        if (entity && !found.some(item => item.name === entity.name)) found.push({ start, name: entity.name });
                    }
                }
                return found.sort((a, b) => a.start - b.start).map(item => item.name).slice(0, rules.MAX_COMPARE || 5);
            },
            /* Profiles for any names. A known name keeps its sample record; any
               other name gets illustrative values derived from the name itself,
               so the same name always draws the same sample chart. */
            sampleProfiles(rawNames, category) {
                return rawNames.map(name => {
                    const profile = rules.resolveEntity(name, entities, category);
                    return profile.unknown ? generatedProfile(profile.name, category) : profile;
                });
            }
        };
    }

    return { createSampleSource };
});
