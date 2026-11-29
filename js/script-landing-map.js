// Draws the landing-page world map and its hover label.
// The numbers come from js/domain/country-stats.js and the shapes from
// js/domain/world-map.js, so swapping either one never touches this file.
(function () {
    'use strict';

    function init() {
        const host = document.getElementById('mqtWorldMap');
        if (!host || host.childNodes.length) return;
        const maps = window.WST && window.WST.domain && window.WST.domain.worldMap;
        const stats = window.WST && window.WST.domain && window.WST.domain.countryStats;
        if (!maps || !stats) return;

        const list = maps.countries();
        if (!list.length) return;

        const NS = 'http://www.w3.org/2000/svg';
        const tooltip = document.getElementById('mapTip');
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', maps.viewBox());
        svg.setAttribute('aria-label', 'World map. Hover or tap a country to see how many users it has.');
        svg.classList.add('mqt-map-svg');

        const back = document.createElementNS(NS, 'g');
        const front = document.createElementNS(NS, 'g');
        back.setAttribute('aria-hidden', 'true');
        front.setAttribute('aria-hidden', 'true');
        svg.appendChild(back);
        svg.appendChild(front);

        const facesByCode = {};
        const shapes = [];

        list.forEach(function (country) {
            const outlines = String(country.pts || '').split('|');
            outlines.forEach(function (outline) {
                if (outline.length < 12) return;
                const halo = document.createElementNS(NS, 'polygon');
                halo.setAttribute('points', outline);
                halo.classList.add('mqt-map-halo');
                back.appendChild(halo);
            });
            outlines.forEach(function (outline) {
                if (outline.length < 12) return;
                const face = document.createElementNS(NS, 'polygon');
                face.setAttribute('points', outline);
                face.classList.add('mqt-map-face');
                face.setAttribute('data-code', country.id || '');
                face.setAttribute('role', 'button');
                face.setAttribute('tabindex', '0');
                face.setAttribute('aria-label', stats.labelFor(country.name, country.id));
                front.appendChild(face);
                shapes.push(face);
                if (!facesByCode[country.id]) facesByCode[country.id] = [];
                facesByCode[country.id].push(face);
            });
        });

        host.appendChild(svg);

        let activeCode = null;

        function clear() {
            if (!activeCode) return;
            (facesByCode[activeCode] || []).forEach(function (s) {
                s.classList.remove('is-active');
            });
            activeCode = null;
        }

        function place(shape, event) {
            if (!tooltip) return;
            const box = host.getBoundingClientRect();
            let x;
            let y;
            if (event && typeof event.clientX === 'number' && event.clientX > 0) {
                x = event.clientX - box.left;
                y = event.clientY - box.top;
            } else {
                const own = shape.getBoundingClientRect();
                x = own.left - box.left + own.width / 2;
                y = own.top - box.top;
            }
            tooltip.style.left = Math.min(Math.max(x, 70), Math.max(box.width - 70, 70)) + 'px';
            tooltip.style.top = Math.max(y - 10, 0) + 'px';
        }

        function show(country, shape, event) {
            clear();
            activeCode = country.id;
            (facesByCode[country.id] || []).forEach(function (s) {
                s.classList.add('is-active');
            });
            if (!tooltip) return;
            tooltip.textContent = stats.labelFor(country.name, country.id);
            tooltip.hidden = false;
            tooltip.classList.toggle('is-sample', stats.isSample());
            place(shape, event);
        }

        function hide() {
            clear();
            if (tooltip) tooltip.hidden = true;
        }

        const byCode = {};
        list.forEach(function (country) {
            byCode[country.id] = country;
        });

        shapes.forEach(function (shape) {
            const code = shape.getAttribute('data-code');
            const country = byCode[code];
            if (!country) return;
            shape.addEventListener('mouseenter', function (event) { show(country, shape, event); });
            shape.addEventListener('mousemove', function (event) {
                if (activeCode === code) place(shape, event);
            });
            shape.addEventListener('mouseleave', hide);
            shape.addEventListener('focus', function () { show(country, shape, null); });
            shape.addEventListener('blur', hide);
            shape.addEventListener('click', function (event) { show(country, shape, event); });
        });

        svg.addEventListener('mouseleave', hide);
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') hide();
        });

        const note = document.getElementById('mapSampleNote');
        if (note) note.hidden = !stats.isSample();
    }

    // Give the other landing scripts a moment to finish their setup first.
    window.setTimeout(init, 0);
})();
