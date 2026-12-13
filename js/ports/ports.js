/* =====================================================================
   PORTS — the shape every data source must fit
   A port is just a written promise about what a plug must answer.
   Nothing here runs; it only names the methods and keeps them in one place.
   ===================================================================== */

(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) { module.exports = factory(); return; }
    root.WSTPorts = root.WSTPorts || {};
    const api = factory();
    root.WSTPorts.assertPort = api.assertPort;
    root.WSTPorts.PORTS = api.PORTS;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    /* The written promises, named in one place so every plug is checked
       against the same list. */
    const PORTS = {
        ContentSource: ['getProfiles', 'getMatchupSuggestions', 'getPulsePosts'],
        ExplainGateway: ['explain'],
        PostGateway: ['findPosts'],
        AccountGateway: [
            'session', 'signIn', 'signUp', 'signOut', 'googleStartUrl', 'googleStatus',
            'history', 'rememberHistory', 'clearHistory', 'openResearch', 'removeResearch', 'changePassword'
        ],
        SourceInfo: ['info', 'askQuestion'],
        UsageGateway: ['read'],
        /* Anything that remembers small values: getItem, setItem, removeItem. */
        KeyValueStore: ['getItem', 'setItem', 'removeItem']
    };

    function assertPort(name, obj, methods) {
        const wanted = methods || PORTS[name] || [];
        const missing = wanted.filter(m => typeof obj[m] !== 'function');
        if (missing.length) {
            throw new Error(`${name} is missing: ${missing.join(', ')}`);
        }
        return obj;
    }

    return { assertPort, PORTS };
});
