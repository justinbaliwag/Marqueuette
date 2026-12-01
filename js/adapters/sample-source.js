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
            }
        };
    }

    return { createSampleSource };
});
