/* =====================================================================
   ADAPTER — small things the browser remembers
   The only browser file that touches localStorage or sessionStorage.
   Both stores answer the same three questions (getItem, setItem,
   removeItem), so the rest of the app depends on that shape and never
   on the browser. If the browser refuses storage (private mode, a full
   disk), the store quietly keeps its values in memory instead of failing.
   ===================================================================== */

(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) { module.exports = factory(root); return; }
    root.WSTAdapters = root.WSTAdapters || {};
    const api = factory(root);
    root.WSTAdapters.createLocalStore = api.createLocalStore;
    root.WSTAdapters.createTabStore = api.createTabStore;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    /* Wraps any Storage-like object; every call is safe to make. */
    function safeStore(pick) {
        const memory = new Map();
        const backing = () => { try { return pick(); } catch (_) { return null; } };
        return {
            getItem(key) {
                try { const s = backing(); if (s) return s.getItem(key); } catch (_) {}
                return memory.has(key) ? memory.get(key) : null;
            },
            setItem(key, value) {
                try { const s = backing(); if (s) { s.setItem(key, String(value)); return; } } catch (_) {}
                memory.set(key, String(value));
            },
            removeItem(key) {
                memory.delete(key);
                try { const s = backing(); if (s) s.removeItem(key); } catch (_) {}
            }
        };
    }

    /* Kept on this device until cleared: the guest flag, the guest's profile,
       the usage-meter switches. */
    const createLocalStore = () => safeStore(() => root.localStorage);

    /* Kept for this tab only: where to go after signing in. */
    const createTabStore = () => safeStore(() => root.sessionStorage);

    return { createLocalStore, createTabStore };
});
