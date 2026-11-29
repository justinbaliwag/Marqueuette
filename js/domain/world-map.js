// Landing-page world map: reads the shapes from the sample data file and
// exposes them so the page layer can draw them. No drawing happens here —
// js/script-landing-map.js puts the shapes on screen.
(function () {
    'use strict';

    function countries() {
        const map = window.WST_DATA && window.WST_DATA.worldMap;
        return (map && Array.isArray(map.countries)) ? map.countries : [];
    }

    function viewBox() {
        const map = window.WST_DATA && window.WST_DATA.worldMap;
        return (map && map.viewBox) || '0 0 1010 666';
    }

    window.WST = window.WST || {};
    window.WST.domain = window.WST.domain || {};
    window.WST.domain.worldMap = {
        countries: countries,
        viewBox: viewBox
    };
})();
