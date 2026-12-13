/* =====================================================================
   COMPOSITION — the only file that decides which plugs are used
   Want real TikTok data instead of sample data? Change one line here.
   Nothing else in the app knows where the numbers come from.
   ===================================================================== */

(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) { module.exports = factory(root); return; }
    root.WST = root.WST || {};
    root.WST.bootstrap = factory(root);
    /* The page has every plug loaded before this file runs, so wire it now. */
    root.WST.bootstrap();
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    /* Wires the rules, the plugs and the actions together, then hangs the
       finished pieces on window.WST for the page scripts. */
    function bootstrap() {
        const D = root.WSTDomain;
        const ports = root.WSTPorts;
        const adapters = root.WSTAdapters;

        const sample = adapters.createSampleSource(root.DemoData, D);

        /* The chosen content source. Today: sample data.
           A real adapter would sit here later and answer the same questions. */
        const source = ports.assertPort('ContentSource', sample, [
            'getProfiles', 'getMatchupSuggestions', 'getPulsePosts'
        ]);

        /* The explainer's two plugs: the server's rule action, and the local
           store of cleaned posts used as its evidence. */
        const explainGateway = ports.assertPort('ExplainerGateway',
            adapters.createExplainGateway(), ['explain']);
        const postGateway = ports.assertPort('PostGateway',
            adapters.createPostGateway(), ['findPosts']);

        const compare = root.WSTApp.createCompare(source, D);
        const explain = root.WSTApp.createExplain(explainGateway, postGateway, D);

        /* The server's two doors: the account and where the numbers come from. */
        const account = ports.assertPort('AccountGateway',
            adapters.createAccountGateway());
        const sourceInfo = ports.assertPort('SourceInfo',
            adapters.createSourceInfo());

        /* What the browser remembers: the one place that picks where. */
        const preferences = ports.assertPort('KeyValueStore', adapters.createLocalStore());
        const tabStore = ports.assertPort('KeyValueStore', adapters.createTabStore());
        const usage = ports.assertPort('UsageGateway', adapters.createUsageGateway());

        const W = root.WST;
        W.source = source;
        W.preferences = preferences;
        W.tabStore = tabStore;
        W.usage = usage;
        W.compare = compare;
        W.explain = explain;
        W.account = account;
        W.sourceInfo = sourceInfo;
        /* Keep the rules in one place for the page scripts. */
        W.domain = Object.assign(W.domain || {}, D || {});
        return W;
    }

    return bootstrap;
});
