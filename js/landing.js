/* Marqueuette landing: native scrolling, sticky header, scroll reveals (IntersectionObserver), typewriter
   Sections (in order): 1 hero · 2 pain point + shift · 3 how it works · 4 roles · 5 final CTA */
(() => {
    'use strict';
    const landing = document.getElementById('heroLanding');
    if (!landing) return;
    window.__pvReady = true;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canAnimate = !reduced && 'IntersectionObserver' in window;
    const $ = sel => landing.querySelector(sel);

    /* App shell is not reachable by keyboard / AT while the landing covers it */
    const shell = document.getElementById('appShell');
    if (shell && !landing.classList.contains('is-hidden')) shell.inert = true;

    const heroSection = document.getElementById('pvTop');
    const ctaPage = $('.mqt-ext-page');

    /* ---------- Header: frosted glass & show top CTA only when no main CTA is visible ---------- */
    const header = document.getElementById('pvHeader');

    const onScroll = () => {
        const scrollY = landing.scrollTop;
        const vh = landing.clientHeight;
        header.classList.toggle('is-scrolled', scrollY > 8);

        // Past the top hero CTA
        const pastHero = scrollY > (heroSection ? heroSection.offsetHeight * 0.65 : 500);

        // Is the final call-to-action screen now in view?
        const ctaTop = ctaPage ? ctaPage.getBoundingClientRect().top - landing.getBoundingClientRect().top : Infinity;
        const nearFinal = ctaTop < vh * 0.72;

        // Only show the sticky top-right button while browsing the middle sections
        header.classList.toggle('past-hero', pastHero && !nearFinal);
    };

    // run at most once per frame (layout reads on every raw scroll event cause jank on phones)
    let scrollTick = false;
    const onScrollRaf = () => {
        if (scrollTick) return;
        scrollTick = true;
        requestAnimationFrame(() => { scrollTick = false; onScroll(); });
    };
    landing.addEventListener('scroll', onScrollRaf, { passive: true });
    window.addEventListener('resize', onScrollRaf, { passive: true });
    onScroll();

    /* ---------- Smooth-scroll links (brand -> top, cue -> overview) ---------- */
    landing.querySelectorAll('[data-scroll-to]').forEach(el => {
        el.addEventListener('click', e => {
            e.preventDefault();
            const target = el.dataset.scrollTo;
            const behavior = reduced ? 'auto' : 'smooth';
            if (target === 'top') {
                landing.scrollTo({ top: 0, behavior });
            } else {
                landing.querySelector(target)?.scrollIntoView({ behavior, block: 'start' });
            }
        });
    });

    /* ---------- Open a matchup straight in the app ---------- */
    window.openMatchup = (q, mode, ev) => {
        if (window.enterWorkspace) window.enterWorkspace(null, ev);
        if (window.executeComparison) window.executeComparison(q, mode);
    };

    /* ---------- Typewriters (laptop prompt in section 3, search bar in section 2) ----------
       Each one replays every time its block re-enters the screen. */
    const typers = Array.from(landing.querySelectorAll('[data-pv-typed], [data-pp-typed]')).map(node => ({
        node,
        full: node.textContent.trim(),
        token: 0
    }));
    if (canAnimate) typers.forEach(t => { t.node.textContent = ''; });

    const startTyping = t => {
        if (!canAnimate) return;
        const my = ++t.token;
        t.node.textContent = '';
        t.node.classList.add('is-typing');
        let i = 0;
        setTimeout(function tick() {
            if (my !== t.token) return;
            t.node.textContent = t.full.slice(0, ++i);
            if (i < t.full.length) setTimeout(tick, 55);
            else setTimeout(() => { if (my === t.token) t.node.classList.remove('is-typing'); }, 900);
        }, 500);
    };

    const resetTyping = t => {
        if (!canAnimate) return;
        t.token++;
        t.node.textContent = '';
        t.node.classList.remove('is-typing');
    };

    const typersIn = el => typers.filter(t => el.contains(t.node));

    /* ---------- Scroll reveals: play on the way down AND on the way back up ----------
       is-in is added when an item enters the screen (staggered per batch) and removed
       again once the item is completely off-screen, so the same entrance replays
       whichever direction the section is reached from. */
    const items = landing.querySelectorAll('[data-reveal]');
    if (!canAnimate) {
        items.forEach(el => el.classList.add('is-in'));
    } else {
        const STAGGER = 120;

        const revealIo = new IntersectionObserver(entries => {
            let n = 0;
            entries.forEach(entry => {
                if (!entry.isIntersecting) return;
                const el = entry.target;
                if (el.classList.contains('is-in')) return;
                if (n) {
                    el.style.transitionDelay = `${n * STAGGER}ms`;
                    const clear = ev => {
                        if (ev.target === el && ev.propertyName === 'transform') {
                            el.style.transitionDelay = '';
                            el.removeEventListener('transitionend', clear);
                        }
                    };
                    el.addEventListener('transitionend', clear);
                }
                n++;
                el.classList.add('is-in');
                typersIn(el).forEach(startTyping);
            });
        }, { root: landing, rootMargin: '0px 0px -12% 0px', threshold: 0.12 });

        const resetIo = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (entry.isIntersecting) return;          // still (partly) visible
                const el = entry.target;
                if (!el.classList.contains('is-in')) return;
                el.style.transitionDelay = '';
                el.classList.remove('is-in');              // hidden state has no transition: instant, off-screen
                typersIn(el).forEach(resetTyping);
            });
        }, { root: landing, rootMargin: '0px', threshold: 0 });

        items.forEach(el => { revealIo.observe(el); resetIo.observe(el); });
    }

    /* ---------- Hero entrance replays when you scroll back up to it ---------- */
    const heroItems = heroSection ? Array.from(heroSection.querySelectorAll('.pv-hero-anim')) : [];
    if (canAnimate && heroItems.length) {
        let heroGone = false;
        const heroIo = new IntersectionObserver(entries => {
            const entry = entries[entries.length - 1];
            if (!entry.isIntersecting) {
                heroGone = true;
                heroItems.forEach(el => { el.style.animation = 'none'; });
            } else if (heroGone && entry.intersectionRatio > 0.2) {
                heroGone = false;
                void heroSection.offsetWidth;
                heroItems.forEach(el => { el.style.animation = ''; });
            }
        }, { root: landing, threshold: [0, 0.2] });
        heroIo.observe(heroSection);
    }
})();