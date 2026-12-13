/* =====================================================================
   ADAPTER — the server's AI usage door
   The only browser file that asks the server how much of the day's model
   allowance and research questions have been used. The page asks this
   plug; swap this file and the page never changes.
   ===================================================================== */

(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) { module.exports = factory(root); return; }
    root.WSTAdapters = root.WSTAdapters || {};
    root.WSTAdapters.createUsageGateway = factory(root).createUsageGateway;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    /* read() answers { usage, research }, or rejects when the server cannot
       say, so the page can show "unavailable" instead of a stale number. */
    function createUsageGateway(fetchImpl) {
        const request = fetchImpl || root.fetch.bind(root);
        return {
            async read() {
                const res = await request('/api/usage', { credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) throw new Error('usage ' + res.status);
                const body = await res.json();
                return { usage: body.usage || null, research: body.research || null };
            }
        };
    }

    return { createUsageGateway };
});
