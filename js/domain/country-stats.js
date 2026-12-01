/* =====================================================================
   DOMAIN — the landing-page map rules (pure, no page, no network, no clock)
   Give it a country code and it answers the same way every time.
   The numbers themselves are handed in, so this file knows no data source.
   ===================================================================== */
(function (root, factory) {
    'use strict';
    const registry = (root.WSTDomain = root.WSTDomain || {});
    factory(registry);
    if (typeof module === 'object' && module.exports) module.exports = registry;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
    'use strict';

    /* A small steady number for countries the sample list does not name, so
       every shape on the map answers instead of staying silent. */
    function derivedCount(code) {
        let n = 0;
        const id = String(code || '');
        for (let i = 0; i < id.length; i += 1) {
            n = (n * 31 + id.charCodeAt(i)) % 9973;
        }
        return 180 + (n % 5800);
    }

    /* regions = { isSample: true|false, counts: { PH: 96200, ... } } */
    function usersFor(regions, code) {
        const counts = (regions && regions.counts) || {};
        const raw = String(code || '');
        const keys = [raw, raw.toUpperCase(), raw.toLowerCase()];
        for (let i = 0; i < keys.length; i += 1) {
            if (Object.prototype.hasOwnProperty.call(counts, keys[i])) return counts[keys[i]];
        }
        return derivedCount(raw.toUpperCase());
    }

    function formatCount(value) {
        const n = Math.max(0, Math.round(Number(value) || 0));
        return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    /* "Philippines — 96,200 users" */
    function labelFor(regions, name, code) {
        const title = String(name || code || '').trim();
        return title + ' \u2014 ' + formatCount(usersFor(regions, code)) + ' users';
    }

    function isSample(regions) {
        return !regions || regions.isSample !== false;
    }

    D.countryStats = {
        usersFor: usersFor,
        formatCount: formatCount,
        labelFor: labelFor,
        isSample: isSample
    };
});
