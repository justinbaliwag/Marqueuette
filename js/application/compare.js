/* =====================================================================
   APPLICATION — the compare action
   Reads like a recipe: split the query, look the names up, check the
   guardrails, then hand back a result. It knows nothing about the page,
   so the same checks work in a test with no browser open.
   ===================================================================== */

(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) { module.exports = factory(root); return; }
    root.WSTApp = root.WSTApp || {};
    root.WSTApp.GOALS = factory(root).GOALS;
    root.WSTApp.createCompare = factory(root).createCompare;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    const GOALS = {
        needTwo: 'needTwo',
        unknown: 'unknown',
        mixedKinds: 'mixedKinds',
        tooMany: 'tooMany',
        ok: 'ok'
    };

    /* source = the content plug, D = the domain rules. */
    function createCompare(source, D) {
        const rules = D || (root.WSTDomain || {});

        function run(queryStr, category) {
            // Read one past the limit so too many names are refused, not silently cut.
            const names = rules.parsePromptEntities(queryStr, rules.MAX_COMPARE + 1);
            if (names.length > rules.MAX_COMPARE) {
                return { kind: GOALS.tooMany, keep: names.slice(0, rules.MAX_COMPARE), max: rules.MAX_COMPARE };
            }

            if (names.length < 2) {
                const first = names[0] || 'Jollibee';
                const proto = source.getProfiles([first], category)[0];
                return {
                    kind: GOALS.needTwo,
                    first,
                    rival: proto.peer || 'McDo',
                    max: rules.MAX_COMPARE
                };
            }

            const profiles = source.getProfiles(names, category);

            const unknown = profiles.filter(p => p.unknown);
            if (unknown.length) {
                return {
                    kind: GOALS.unknown,
                    unknown,
                    suggestions: source.getMatchupSuggestions(category).slice(0, 3),
                    max: rules.MAX_COMPARE
                };
            }

            const types = new Set(profiles.map(p => p.type));
            if (types.size > 1) {
                const brandItem = profiles.find(p => p.type === 'brand');
                const prodItem = profiles.find(p => p.type === 'product');
                return {
                    kind: GOALS.mixedKinds,
                    brandItem,
                    prodItem,
                    brandPeer: prodItem.parentBrand || brandItem.peer || 'Samsung',
                    skuPeer: brandItem.skuSample || 'iPhone 16 Pro'
                };
            }

            return {
                kind: GOALS.ok,
                profiles,
                query: profiles.map(p => p.name).join(' vs ')
            };
        }

        return { run };
    }

    return { GOALS, createCompare };
});
