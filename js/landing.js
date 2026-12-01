/* Marqueuette landing: one-section-per-scroll paging, sticky header, scroll reveals (IntersectionObserver), typewriter
   Sections (in order): 1 hero · 2 pain point + shift · 3 how it works · 4 roles · 5 final CTA */
(() => {
    'use strict';
    const landing = document.getElementById('heroLanding');
    if (!landing) return;
    window.__pvReady = true;

    const root = document.documentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canAnimate = !reduced && 'IntersectionObserver' in window;
    const $ = sel => landing.querySelector(sel);

    /* App shell is not reachable by keyboard / AT while the landing covers it */
    const shell = document.getElementById('appShell');
    if (shell && !landing.classList.contains('is-hidden')) shell.inert = true;

    /* ---------- The five scroll "pages" ---------- */
    const heroSection = document.getElementById('pvTop');
    const pages = [
        heroSection,                       // 1 benefit-driven statement
        document.getElementById('pvOverview'), // 2 pain point + the shift
        document.getElementById('pvHow'),      // 3 how it works
        $('.mqt-ext-roles'),               // 4 who is it for
        $('.mqt-ext-page')                 // 5 call to action
    ].filter(Boolean);
    const lastIdx = pages.length - 1;
    const ctaPage = pages[lastIdx];

    const viewH = () => landing.clientHeight;
    const pageTop = i => pages[i].getBoundingClientRect().top - landing.getBoundingClientRect().top + landing.scrollTop;
    const pageBottom = i => pageTop(i) + pages[i].offsetHeight;
    const currentIndex = () => {
        const mid = landing.scrollTop + viewH() / 2;
        let idx = 0;
        pages.forEach((_, i) => { if (pageTop(i) <= mid) idx = i; });
        return idx;
    };

    /* ---------- One gesture = one section ---------- */
    const GLIDE_MS = 850;
    let animating = false;
    let animTimer = 0;
    const WHEEL_PAUSE_MS = 120;   // a gap this long always counts as a new gesture
    let lastWheelAt = 0;
    let jumpAbs = 0;              // strength of the delta that started the current jump

    const lockFor = ms => {
        animating = true;
        clearTimeout(animTimer);
        animTimer = setTimeout(() => { animating = false; }, ms);
    };

    const goTo = (i, dir = 1) => {
        i = Math.max(0, Math.min(lastIdx, i));
        let top = pageTop(i);
        // coming back up into a page taller than the screen: land on its bottom edge
        if (dir < 0 && pages[i].offsetHeight > viewH() + 2) top = pageBottom(i) - viewH();
        lockFor(reduced ? 80 : GLIDE_MS);
        landing.scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' });
    };

    /* dy > 0 = forward. A page taller than the screen (small laptops / phones)
       scrolls inside itself first, then the next gesture moves to the next page. */
    const move = (dy, fresh, kbd = false) => {
        if (animating) return;
        const idx = currentIndex();
        const st = landing.scrollTop;
        const vh = viewH();
        const top = pageTop(idx);
        const bottom = pageBottom(idx);

        if (dy > 0) {
            if (bottom - (st + vh) > 2) {
                landing.scrollTo({ top: Math.min(st + dy, bottom - vh), behavior: kbd ? (reduced ? 'auto' : 'smooth') : 'instant' });
            } else if (fresh && idx < lastIdx) {
                goTo(idx + 1, 1);
            }
        } else {
            if (st - top > 2) {
                landing.scrollTo({ top: Math.max(st + dy, top), behavior: kbd ? (reduced ? 'auto' : 'smooth') : 'instant' });
            } else if (fresh && idx > 0) {
                goTo(idx - 1, -1);
            }
        }
    };

    landing.addEventListener('wheel', e => {
        if (e.ctrlKey) return;                                   // pinch-zoom
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;     // horizontal (role tabs)
        let dy = e.deltaY;
        if (!dy) return;
        if (e.deltaMode === 1) dy *= 16;
        else if (e.deltaMode === 2) dy *= viewH();

        const now = performance.now();
        const abs = Math.abs(dy);
        // A new jump is allowed after a real pause, or when the wheel is still at
        // least as strong as the one that started the last jump: a mouse wheel
        // repeats the same delta every notch, so spinning keeps paging notch by
        // notch, while trackpad momentum only ever gets weaker and cannot chain
        // a second jump of its own.
        const fresh = now - lastWheelAt > WHEEL_PAUSE_MS || abs >= jumpAbs * 0.85;
        lastWheelAt = now;

        // a section is gliding to its position: swallow the input
        if (animating) { e.preventDefault(); return; }

        // Section taller than the screen and still has room in this direction:
        // let the browser scroll it natively (smooth, no JS fighting the snap).
        const idx = currentIndex();
        const room = dy > 0
            ? pageBottom(idx) - (landing.scrollTop + viewH())
            : landing.scrollTop - pageTop(idx);
        if (room > abs + 2) return;

        // At / near the edge: snap exactly to the edge, or move to the next section
        e.preventDefault();
        if (fresh) jumpAbs = abs;
        move(dy, fresh);
    }, { passive: false });

    document.addEventListener('keydown', e => {
        if (landing.classList.contains('is-hidden') || landing.inert) return;
        if (root.classList.contains('mq-auth-lock') || root.classList.contains('splash-lock')) return;
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const t = e.target;
        if (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')) return;

        const vh = viewH();
        let handled = true;
        switch (e.key) {
            case 'ArrowDown': move(vh * 0.4, true, true); break;
            case 'ArrowUp': move(-vh * 0.4, true, true); break;
            case 'PageDown': move(vh * 0.85, true, true); break;
            case 'PageUp': move(-vh * 0.85, true, true); break;
            case ' ':
                if (t && t.closest && t.closest('button, a, [role="tab"]')) { handled = false; break; }
                move(e.shiftKey ? -vh * 0.85 : vh * 0.85, true, true);
                break;
            case 'Home': goTo(0, -1); break;
            case 'End': goTo(lastIdx, 1); break;
            default: handled = false;
        }
        if (handled) e.preventDefault();
    });

    /* ---------- Header: frosted glass & show top CTA only when no main CTA is visible ---------- */
    const header = document.getElementById('pvHeader');

    const onScroll = () => {
        const scrollY = landing.scrollTop;
        const vh = viewH();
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
            if (target === 'top') { goTo(0, -1); return; }
            const t = landing.querySelector(target);
            const i = pages.indexOf(t);
            if (i >= 0) goTo(i, 1);
            else if (t) t.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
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