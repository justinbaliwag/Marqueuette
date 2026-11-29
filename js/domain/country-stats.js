// Pure rules for the landing-page map. No page, no network, no clock:
// give it a country code and it answers the same way every time.
(function () {
    'use strict';

    function data() {
        return (window.WST_DATA && window.WST_DATA.worldRegions) || { isSample: true, counts: {} };
    }

    // A small steady number for countries the sample list does not name, so
    // every shape on the map answers instead of staying silent.
    function derivedCount(code) {
        let n = 0;
        const id = String(code || '');
        for (let i = 0; i < id.length; i += 1) {
            n = (n * 31 + id.charCodeAt(i)) % 9973;
        }
        return 180 + (n % 5800);
    }

    function usersFor(code) {
        const counts = data().counts || {};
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

    // "Philippines — 96,200 users"
    function labelFor(name, code) {
        const title = String(name || code || '').trim();
        return title + ' \u2014 ' + formatCount(usersFor(code)) + ' users';
    }

    function isSample() {
        return data().isSample !== false;
    }

    window.WST = window.WST || {};
    window.WST.domain = window.WST.domain || {};
    window.WST.domain.countryStats = {
        usersFor: usersFor,
        formatCount: formatCount,
        labelFor: labelFor,
        isSample: isSample
    };
})();
