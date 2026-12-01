/* Marqueuette landing-page role switcher and CTA wiring. Isolated from app scripts. */
(() => {
    'use strict';
    const wrapper = document.getElementById('mqtExt');
    if (!wrapper) return;

    const roles = [
        {
            name: 'Brand & Marketing Strategists',
            headline: 'Benchmark campaign resonance before committing Q4 media spend.',
            body: 'See which creative angles, price anchors, and creator partnerships actually spark organic advocacy versus silent scroll-past—and load any matchup straight into your live workspace.',
            prompt: 'BigBrew vs. KKOPI',
            time: '14 hrs → 45 sec',
            caption: 'Per competitive campaign teardown',
            outcome: 'Shift 30% paid budget toward ₱39 bundle hook (+64 Net Sentiment).'
        },
        {
            name: 'Product Managers',
            headline: 'Spot unserved feature requests hidden inside competitor complaint threads.',
            body: 'Cluster thousands of real user workarounds, sizing gripes, and durability praise into ranked roadmap priorities backed by direct public citations.',
            prompt: 'Rare Beauty vs. Rhode',
            time: '11 hrs → 30 sec',
            caption: 'Per feature-gap discovery sprint',
            outcome: 'Prioritize leak-proof applicator redesign (mentioned in 38% of negative threads).'
        },
        {
            name: 'PR & Pitch Teams',
            headline: 'Walk into client pitches with live cultural receipts, not stale decks.',
            body: 'Quantify earned share of voice and emerging narrative velocity in real time so every creative territory is anchored in verifiable audience momentum.',
            prompt: 'Jollibee vs. McDonald’s',
            time: '9 hrs → 40 sec',
            caption: 'Per new-business pitch brief',
            outcome: 'Anchor launch around nostalgic late-night drive-thru culture (+184% velocity).'
        },
        {
            name: 'VC / Market Analysts',
            headline: 'Validate organic brand heat before it shows up in quarterly earnings.',
            body: 'Separate paid influencer noise from genuine repeat-purchase advocacy using discussion depth and cross-platform sentiment durability.',
            prompt: 'BLK Cosmetics vs. Sunnies Face',
            time: '16 hrs → 50 sec',
            caption: 'Per consumer diligence memo',
            outcome: 'Confirm 2.4x higher organic repeat-intent ratio ahead of Series B diligence.'
        }
    ];

    const tabs = Array.from(wrapper.querySelectorAll('.mqt-ext-tab'));
    const indicator = wrapper.querySelector('#mqt-role-indicator');
    const panel = wrapper.querySelector('#mqt-role-panel');
    const swaps = Array.from(wrapper.querySelectorAll('.mqt-ext-swap'));
    let activeIndex = 0;
    let transitionToken = 0;

    const setText = (key, value) => {
        const node = wrapper.querySelector(`[data-mqt="${key}"]`);
        if (node) node.textContent = value;
    };

    function positionIndicator(animate = true) {
        const active = tabs[activeIndex];
        if (!active || !indicator) return;
        if (!animate) indicator.style.transition = 'none';
        // works for a single row (desktop) and a 2x2 grid (phones)
        indicator.style.top = '0px';
        indicator.style.width = `${active.offsetWidth}px`;
        indicator.style.height = `${active.offsetHeight}px`;
        indicator.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
        if (!animate) {
            indicator.offsetHeight;
            indicator.style.removeProperty('transition');
        }
    }

    function selectRole(index, focusTab = false) {
        if (index < 0 || index >= roles.length) return;
        activeIndex = index;
        tabs.forEach((tab, i) => {
            const selected = i === index;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
        });
        panel.setAttribute('aria-labelledby', tabs[index].id);
        positionIndicator();

        const role = roles[index];
        const token = ++transitionToken;
        swaps.forEach(node => node.classList.add('is-changing'));
        window.setTimeout(() => {
            if (token !== transitionToken) return;
            setText('kicker', role.name);
            setText('head', role.headline);
            setText('body', role.body);
            setText('quote', `“${role.prompt}”`);
            setText('time', role.time);
            setText('cap', role.caption);
            setText('out', role.outcome);
            swaps.forEach(node => node.classList.remove('is-changing'));
            if (focusTab) tabs[index].focus();
        }, 120);
    }

    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => selectRole(index));
        tab.addEventListener('keydown', event => {
            let next = activeIndex;
            if (event.key === 'ArrowRight') next = (activeIndex + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (activeIndex - 1 + tabs.length) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault();
            selectRole(next, true);
        });
    });

    function openWorkspace(prompt, event) {
        const input = document.getElementById('compareInput');
        if (prompt && input) {
            input.value = prompt;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Keep a stable integration point for any existing workspace listener.
        wrapper.dispatchEvent(new CustomEvent('mqt:run-prompt', {
            bubbles: true,
            detail: { prompt: prompt || '' }
        }));
        window.dispatchEvent(new CustomEvent('mqt:run-prompt', {
            detail: { prompt: prompt || '' }
        }));

        if (typeof window.mqRequestAuth === 'function') {
            window.mqRequestAuth('compare', event);
        } else if (typeof window.enterWorkspace === 'function') {
            window.enterWorkspace('compare', event);
        }
    }

    const runButton = wrapper.querySelector('[data-mqt="run"]');
    if (runButton) runButton.addEventListener('click', event => {
        const role = roles[activeIndex];
        openWorkspace(role.prompt, event);
    });

    const launchButton = wrapper.querySelector('[data-mqt="launch"]');
    if (launchButton) launchButton.addEventListener('click', event => {
        if (typeof window.mqRequestAuth === 'function') {
            window.mqRequestAuth('compare', event);
        } else if (typeof window.enterWorkspace === 'function') {
            window.enterWorkspace('compare', event);
        }
    });

    positionIndicator(false);
    window.addEventListener('resize', () => positionIndicator(false), { passive: true });
    // labels wrap / fonts load after first paint: keep the highlight glued to the active tab
    const tabsBox = wrapper.querySelector('.mqt-ext-tabs');
    if (tabsBox && 'ResizeObserver' in window) new ResizeObserver(() => positionIndicator(false)).observe(tabsBox);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => positionIndicator(false));
})();