/* =====================================================================
   DOMAIN — AI usage display rules (pure, no browser, no network)
   The prompt meter's token estimate and amber threshold, the saved
   on/off switches for the usage widgets, and the heat grid shade.
   ===================================================================== */
(function (root, factory) {
    'use strict';
    const registry = (root.WSTDomain = root.WSTDomain || {});
    factory(registry);
    if (typeof module === 'object' && module.exports) module.exports = registry;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
    'use strict';

    /* A rough rule of thumb (about 4 characters per token) for the typed text
       only. It is never Groq's measured count: that comes from /api/usage. */
    const estimateTokens = text => Math.ceil(String(text || '').length / 4);

    /* Amber from 90% of the limit (1,800 of 2,000), and only when warning is on. */
    const WARN_RATIO = 0.9;
    function nearLimit(count, max, warnOn) {
        return Boolean(warnOn) && max > 0 && count > max * WARN_RATIO;
    }

    const USAGE_UI_KEY = 'marqueuette.usageUi';
    const USAGE_UI_DEFAULTS = Object.freeze({ meter: true, gauge: true, warn: true });

    /* storage: anything with getItem/setItem (localStorage, or a fake in tests). */
    function loadUsageUi(storage) {
        let saved = null;
        try { saved = JSON.parse(storage.getItem(USAGE_UI_KEY) || 'null'); } catch (_) { saved = null; }
        const out = { ...USAGE_UI_DEFAULTS };
        if (saved && typeof saved === 'object') {
            for (const k of Object.keys(out)) if (typeof saved[k] === 'boolean') out[k] = saved[k];
        }
        return out;
    }

    function saveUsageUi(storage, prefs) {
        const out = { ...USAGE_UI_DEFAULTS };
        for (const k of Object.keys(out)) if (typeof prefs?.[k] === 'boolean') out[k] = prefs[k];
        try { storage.setItem(USAGE_UI_KEY, JSON.stringify(out)); } catch (_) { /* private mode: keeps this visit only */ }
        return out;
    }

    /* Heat grid shade: 0 for no calls, else 1-4 scaled to the busiest hour. */
    function heatLevel(value, max) {
        if (!(value > 0) || !(max > 0)) return 0;
        return Math.min(4, Math.max(1, Math.ceil(value / max * 4)));
    }

    D.usageMeter = {
        estimateTokens, nearLimit, WARN_RATIO,
        USAGE_UI_KEY, USAGE_UI_DEFAULTS, loadUsageUi, saveUsageUi,
        heatLevel
    };
});
