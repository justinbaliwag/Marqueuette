// Draws the landing-page world map and its hover label.
// The numbers come from js/domain/country-stats.js and the shapes from
// js/vendor/simplemaps (a third-party map engine with real coastlines).
// Swapping the engine or the numbers never touches the pages.
(function () {
    'use strict';

    function start() {
        const host = document.getElementById('mqtWorldMap');
        if (!host) return;
        const stats = window.WST && window.WST.domain && window.WST.domain.countryStats;
        const worldRegions = (window.WST_DATA && window.WST_DATA.worldRegions) || { isSample: true, counts: {} };
        const map = window.simplemaps_worldmap;
        if (!stats || !map) return;

        const oldTip = document.getElementById('mapTip');
        if (oldTip) oldTip.remove();

        // A label we draw ourselves, so the numbers stay in one place.
        let tip = document.getElementById('mqtMapTip');
        if (!tip) {
            tip = document.createElement('div');
            tip.id = 'mqtMapTip';
            tip.className = 'mqt-map-tip';
            tip.hidden = true;
            tip.setAttribute('role', 'status');
        }
        host.parentNode.appendChild(tip);

        function nameOf(id) {
            // The map's own data file holds the display name for every country.
            const data = window.simplemaps_worldmap_mapdata;
            const list = (data && data.state_specific) || {};
            const entry = list[id];
            if (entry && entry.name) return entry.name;
            const fallback = (map.states && map.states[id]) || null;
            if (fallback && fallback.name) return fallback.name;
            return id;
        }

        function placeLabel(event) {
            if (!tip || !event) return;
            const box = host.getBoundingClientRect();
            const x = Math.min(Math.max(event.clientX - box.left, 90), Math.max(box.width - 90, 90));
            const y = Math.max(event.clientY - box.top - 10, 0);
            tip.style.left = x + 'px';
            tip.style.top = y + 'px';
        }

        function show(id, event) {
            if (!tip) return;
            tip.textContent = stats.labelFor(worldRegions, nameOf(id), id);
            tip.hidden = false;
            tip.classList.toggle('is-sample', stats.isSample(worldRegions));
            placeLabel(event);
            host.classList.add('is-hovering');
        }

        function hide() {
            if (!tip) return;
            tip.hidden = true;
            host.classList.remove('is-hovering');
        }

        // The engine's own hover paints a whole continent group at once (so
        // hovering Australia also lit part of Asia). Silence it and let each
        // country shape answer the pointer on its own.
        const settings = window.simplemaps_worldmap_mapdata
            && window.simplemaps_worldmap_mapdata.main_settings;
        if (settings && settings.state_color) {
            settings.state_hover_color = settings.state_color;
            settings.state_out_color = settings.state_color;
        }

        // Attach the label to the engine's own country shapes. Each region
        // keeps a Raphael element (or a set of them) with a real DOM node.
        function nodesOf(region) {
            const shape = region && region.node;
            if (!shape) return [];
            if (typeof shape.forEach === 'function' && !shape.tagName) {
                const out = [];
                shape.forEach(function (item) {
                    if (item && item.node) out.push(item.node);
                });
                return out;
            }
            return [shape];
        }

        const regions = map.regions || {};
        let attached = false;

        function attachShapes() {
            if (attached) return;
            const known = map.regions || {};
            const ids = Object.keys(known).filter(function (id) {
                return id !== '-1' && id !== '-2';
            });
            if (!ids.length) return;
            attached = true;
            let count = 0;
            let hookCount = 0;
            ids.forEach(function (id) {
                nodesOf(known[id]).forEach(function (node) {
                    count += 1;
                    node.addEventListener('mouseenter', function (event) { show(id, event); });
                    node.addEventListener('mousemove', function (event) {
                        if (!tip || tip.hidden) return;
                        placeLabel(event);
                    });
                    node.addEventListener('mouseover', function (event) { show(id, event); });
                    node.addEventListener('mouseleave', hide);
                    node.addEventListener('click', function (event) { show(id, event); });
                });
            });
            window.__mqtShapes = count;
            window.__mqtHooks = hookCount;
        }

        // Hovering a country shape tells you which country it is, using the
        // engine's own region map.
        function idOf(node) {
            const found = map.states || {};
            const keys = Object.keys(found);
            for (let i = 0; i < keys.length; i += 1) {
                const entry = found[keys[i]];
                if (!entry) continue;
                const shape = entry.node;
                if (!shape) continue;
                if (shape === node) return keys[i];
                if (typeof shape.forEach === 'function' && !shape.tagName) {
                    let hit = false;
                    shape.forEach(function (item) {
                        if (item && item.node === node) hit = true;
                    });
                    if (hit) return keys[i];
                }
            }
            return null;
        }

        const inner = document.getElementById('mqtWorldMap_inner');

        function wirePaths() {
            const box = document.getElementById('mqtWorldMap_inner');
            if (!box || box.getAttribute('data-wired') === 'yes') return;
            const paths = box.getElementsByTagName('path');
            if (!paths.length) return;
            box.setAttribute('data-wired', 'yes');
            const idle = settings && settings.state_color ? settings.state_color : null;
            for (let i = 0; i < paths.length; i += 1) {
                const node = paths[i];
                node.addEventListener('mouseenter', function (event) {
                    if (idle) node.setAttribute('fill', '#38e596');
                    const id = idOf(node);
                    if (id) show(id, event); else hide();
                });
                node.addEventListener('mousemove', function (event) {
                    if (!tip || tip.hidden) return;
                    placeLabel(event);
                });
                node.addEventListener('mouseleave', function () {
                    if (idle) node.setAttribute('fill', idle);
                    hide();
                });
            }
            window.__mqtShapes = paths.length;
        }

        // The engine builds its country shapes while it loads, so wait for that
        // before asking each one to answer the pointer.
        map.hooks.ready = function () { attachShapes(); wirePaths(); };
        map.hooks.complete = function () { attachShapes(); wirePaths(); };

        host.addEventListener('mouseleave', hide);
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') hide();
        });

        const note = document.getElementById('mapSampleNote');
        if (note) note.hidden = !stats.isSample(worldRegions);

        if (map.load && !map.loaded) map.load();

        // The engine measures its container when it loads, which can be before
        // the section is laid out; ask it to measure again once it is visible.
        function refit() {
            if (map.resize) map.resize();
            attachShapes();
            wirePaths();
        }

        window.setTimeout(refit, 300);
        window.setTimeout(refit, 1200);
        window.addEventListener('resize', refit);
    }

    // The page scripts are deferred, so wait one task before starting.
    window.setTimeout(start, 0);
})();
