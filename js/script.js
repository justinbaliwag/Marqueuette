(() => {
    'use strict';

    /* The account door wired in js/composition/app.js. Every account request
       in this file goes through it, so the page never learns server paths. */
    function accountDoor() {
        if (window.WST && window.WST.account) return window.WST.account;
        const adapters = window.WSTAdapters || {};
        if (!window.__mqAccount) window.__mqAccount = adapters.createAccountGateway();
        return window.__mqAccount;
    }

    /* ==================== 1. APPLE FLUID INTERFACE PHYSICS ENGINE (SPRING + RUBBERBAND + PROJECTION) ==================== */
    const REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /**
     * Analytic Damped Harmonic Oscillator (Apple CASpringAnimation / SwiftUI .spring(response:dampingFraction:))
     */
    class SpringSolver {
        constructor(damping = 1.0, response = 0.34) {
            const m = 1;
            const k = Math.pow((2 * Math.PI) / Math.max(0.05, response), 2) * m;
            const c = (4 * Math.PI * Math.max(0.05, damping) * m) / Math.max(0.05, response);
            this.zeta = c / (2 * Math.sqrt(k * m));
            this.w0 = Math.sqrt(k / m);
            this.wd = this.zeta < 1 ? this.w0 * Math.sqrt(1 - this.zeta * this.zeta) : 0;
        }

        solve(t, x0 = 1, v0 = 0) {
            const z = this.zeta, w0 = this.w0;
            if (z < 1) {
                const wd = this.wd;
                const env = Math.exp(-z * w0 * t);
                const A = x0;
                const B = (z * w0 * x0 + v0) / wd;
                const pos = env * (A * Math.cos(wd * t) + B * Math.sin(wd * t));
                const vel = -z * w0 * pos + env * (-A * wd * Math.sin(wd * t) + B * wd * Math.cos(wd * t));
                return { pos, vel };
            } else {
                const env = Math.exp(-w0 * t);
                const A = x0;
                const B = v0 + w0 * x0;
                const pos = env * (A + B * t);
                const vel = env * (B - w0 * (A + B * t));
                return { pos, vel };
            }
        }
    }

    /**
     * Interruptible Spring Value Controller — preserves live velocity when retargeted mid-flight
     */
    class SpringValue {
        constructor(initialValue = 0) {
            this.value = initialValue;
            this.target = initialValue;
            this.velocity = 0;
            this.rafId = null;
        }

        animateTo(newTarget, { damping = 1.0, response = 0.34, initialVelocity = null, onUpdate, onComplete } = {}) {
            if (this.rafId) {
                cancelAnimationFrame(this.rafId);
                this.rafId = null;
            }
            if (REDUCED_MOTION) {
                this.value = newTarget;
                this.target = newTarget;
                this.velocity = 0;
                if (onUpdate) onUpdate(this.value);
                if (onComplete) onComplete(this.value);
                return;
            }
            const x0 = this.value - newTarget;
            const v0 = initialVelocity !== null ? initialVelocity : this.velocity;
            if (Math.abs(x0) < 0.001 && Math.abs(v0) < 0.01) {
                this.value = newTarget;
                this.target = newTarget;
                this.velocity = 0;
                if (onUpdate) onUpdate(this.value);
                if (onComplete) onComplete(this.value);
                return;
            }

            this.target = newTarget;
            const solver = new SpringSolver(damping, response);
            const t0 = performance.now();

            const step = (now) => {
                const elapsed = Math.min((now - t0) / 1000, 2.0);
                const state = solver.solve(elapsed, x0, v0);
                this.value = newTarget + state.pos;
                this.velocity = state.vel;

                if (onUpdate) onUpdate(this.value);

                if (Math.abs(state.pos) < 0.0015 && Math.abs(state.vel) < 0.015) {
                    this.value = newTarget;
                    this.velocity = 0;
                    this.rafId = null;
                    if (onUpdate) onUpdate(this.value);
                    if (onComplete) onComplete(this.value);
                } else {
                    this.rafId = requestAnimationFrame(step);
                }
            };
            this.rafId = requestAnimationFrame(step);
        }

        setImmediate(val) {
            if (this.rafId) {
                cancelAnimationFrame(this.rafId);
                this.rafId = null;
            }
            this.value = val;
            this.target = val;
            this.velocity = 0;
        }
    }

    /**
     * Apple UIScrollView Rubber-Band Formula (c = 0.55)
     */
    function rubberband(offset, dimension, constant = 0.55) {
        if (dimension <= 0 || offset === 0) return 0;
        const sign = offset < 0 ? -1 : 1;
        const abs = Math.abs(offset);
        return sign * ((1 - (1 / ((abs * constant / dimension) + 1))) * dimension);
    }

    /**
     * AppleWWDC18 Momentum Projection Formula: (v / 1000) * d / (1 - d)
     */
    function project(initialVelocity, decelerationRate = 0.998) {
        return (initialVelocity / 1000) * decelerationRate / (1 - decelerationRate);
    }

    /* ==================== 2. CHART COLOURS ==================== */
    /* Numbers no longer come from a random generator: the rules in js/domain/
       read the posts behind window.WST.source. This file only draws. */
    const PALETTE = [
        { hex: 'var(--c0)', soft: 'var(--c0-soft)', text: 'var(--c0-text)' },
        { hex: 'var(--c1)', soft: 'var(--c1-soft)', text: 'var(--c1-text)' },
        { hex: 'var(--c2)', soft: 'var(--c2-soft)', text: 'var(--c2-text)' },
        { hex: 'var(--c3)', soft: 'var(--c3-soft)', text: 'var(--c3-text)' },
        { hex: 'var(--c4)', soft: 'var(--c4-soft)', text: 'var(--c4-text)' }
    ];
    const MAX_COMPARE = 4;      // how many entities can be compared at once
    /* Every compared entity is drawn in every chart; a chart that dropped the
       4th or 5th name would silently disagree with the verdict above it. */
    const ANIMATED_CHARTS = MAX_COMPARE;
    const CHART_SLOTS = Array.from({ length: ANIMATED_CHARTS }, (_, i) => i);

    /* ---- All demo data comes from one file: js/data/demo-data.js ---- */
    const DATA_SOURCE = window.DemoData || { entities: {}, matchups: { brand: [], product: [] }, posts: [], rawPosts: [] };
    const ENTITIES = DATA_SOURCE.entities;
    const MATCHUP_SUGGESTIONS = DATA_SOURCE.matchups;
    const PULSE_POSTS = DATA_SOURCE.posts;

    /* ==================== 3. STATE & MATCHUP DATA ==================== */
    /* The sidebar starts empty. Recent comparisons are only ever what this
       person actually ran, so nothing pretends to be a saved history. */

    const state = {
        category: 'brand', // 'brand' | 'product'
        sovMode: 'mentions',
        pulseCat: 'all',
        pulsePlats: [],          // empty = every platform; otherwise the selected ones
        pulseSort: 'velocity',
        pulseQuery: '',
        lastView: 'compare',
        bookmarks: [],
        prefs: { platform: 'all' },
        profileSet: false,
        profile: { first: 'Guest', last: '', email: '', img: '' },
        settingsTab: 'Profile',
        settingsDraft: null,
        pwOpen: false,
        settingsConfirm: null,
        activeQuery: 'Jollibee vs McDo',
        activeProfiles: [],
        explainEvidence: [],
        recentHistory: []
    };

    /* ==================== 4. ENTITY RESOLUTION ==================== */
    /* The rules for turning typed text into known names live in js/domain.
       This file keeps only the two thin lookups the page needs. */
    function getProfile(rawName) {
        return window.WST.source.getProfiles([rawName], state.category)[0];
    }

    function parsePromptEntities(q) {
        return window.WST.domain.parsePromptEntities(q);
    }

    /* ==================== 5. RENDER COMPARE PAGE & SIDEBAR ==================== */
    /* Recent comparisons belong to the account, not to this visit. Each one is
       sent to the server as it happens; on sign-in the saved list is read back,
       so signing out and back in brings it. A guest keeps only the visit list. */
    function rememberComparison(query, cat) {
        if (!window.mqAccount || !window.mqAccount()) return;
        accountDoor().rememberHistory(query, cat === 'product' ? 'product' : 'brand');
    }

    /* Read the saved list for the signed-in account and show it in the sidebar.
       A signed-in sidebar shows ONLY this account's rows: the demo seeds and
       whatever the previous account left on screen are dropped, so two people
       on the same computer never see each other's comparisons. */
    let historyRequest = 0;
    window.mqLoadHistory = function() {
        /* A new account may sit on the other side of the research pilot list, so
           what the server offers is read again, not reused from the last visit. */
        updatePromptOffer(true);
        const account = window.mqAccount?.();
        if (!account) return Promise.resolve(false);
        const request = ++historyRequest;
        return accountDoor().history()
            .then(data => {
                if (!data?.signedIn || window.mqAccount() !== account || request !== historyRequest) return false;
                const saved = (data.history || [])
                    .filter(item => item && item.query)
                    .map(item => ({
                        query: String(item.query), cat: item.cat === 'product' ? 'product' : 'brand',
                        runId: item.runId, pinned: false
                    }));
                state.recentHistory = saved;
                renderSidebarRecents();
                return saved.length > 0;
            })
            .catch(() => false);
    };

    /* Clearing the list applies to the signed-in account's saved history. */
    window.mqClearServerHistory = async function() {
        historyRequest++;
        const account = window.mqAccount?.();
        if (!account) return true;
        await accountDoor().clearHistory();
        return window.mqAccount() === account;
    };

    /* Back to the visit list when the signed-in account leaves: the saved rows
       are gone from the screen, and the demo seeds come back. */
    window.mqResetHistory = function() {
        historyRequest++;
        researchRequest++;
        pendingResearch = null;
        updatePromptOffer(true);
        state.recentHistory = [];
        if (!document.getElementById('comparisonPreview').hidden) setResultsEmpty(true);
        renderSidebarRecents();
    };

    function renderCompareSuggestions() {
        const list = MATCHUP_SUGGESTIONS[state.category];
        const icons = {
            chart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
            coffee: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/></svg>`,
            layers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
            spark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
            shield: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
            phone: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`,
            zap: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
            music: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>`
        };

        document.getElementById('exploreMatchupsList').innerHTML = list.map(item => `
            <button type="button" class="g-suggest-row" onclick="executeComparison(${jsq(item.q)})">
                ${icons[item.icon] || icons.chart}
                <span class="g-suggest-title">${item.q}</span>
                <span class="g-suggest-sub">${item.tag}</span>
            </button>
        `).join('');
    }

    function renderSidebarRecents() {
        document.getElementById('recentCountLabel').textContent = state.recentHistory.length;
        const signedIn = !!(window.mqAccount && window.mqAccount());
        if (!state.recentHistory.length) {
            /* Never leave a blank list: a signed-in newcomer gets a hint, and
               everyone else sees the demo rows. */
            document.getElementById('sidebarRecentList').innerHTML = signedIn
                ? '<p class="recent-empty">No comparisons yet. Run one and it is saved with your account.</p>'
                : '<p class="recent-empty">Nothing here yet. Run a comparison to see it.</p>';
            return;
        }
        document.getElementById('sidebarRecentList').innerHTML = state.recentHistory.map(item => `
            <button type="button" class="recent-chat-row" onclick="${item.runId
                ? `openSavedResearch(${jsq(item.runId)})` : `executeComparison(${jsq(item.query)}, ${jsq(item.cat)})`}">
                <span class="r-label">${esc(item.query)}</span>
                <svg class="pin-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg>
            </button>
        `).join('');
    }

    /* Text typed by the user (or read from a post) goes through this before it is
       ever put on the page, so a post caption cannot smuggle HTML in. */
    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
    function attr(v) { return esc(v); }
    /* A value used inside onclick="...": JSON quoting keeps quotes and
       apostrophes safe on both the HTML and the JavaScript side. */
    function jsq(v) { return esc(JSON.stringify(String(v == null ? '' : v))); }
    /* ---- Trending Now: search + sort + category + platform icon filters ---- */
    const PLATFORM_NAME = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };

    /* The official platform marks, saved as image files in assets/platforms
       so each card shows the exact logo with no extra background tile. */
    const PLATFORM_ICON = {
        tiktok: '<img src="assets/platforms/tiktok.png" alt="" aria-hidden="true" draggable="false">',
        instagram: '<img src="assets/platforms/instagram.png" alt="" aria-hidden="true" draggable="false">',
        facebook: '<img src="assets/platforms/facebook.png" alt="" aria-hidden="true" draggable="false">'
    };

    function parseCount(v) {
        if (typeof v === 'number') return v;
        const m = String(v == null ? '' : v).replace(/,/g, '').match(/([\d.]+)\s*([kmb])?/i);
        if (!m) return 0;
        const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
        return parseFloat(m[1]) * mult;
    }

    function parseVelocity(v) {
        const m = String(v == null ? '' : v).match(/-?[\d.]+/);
        return m ? parseFloat(m[0]) : 0;
    }

    function parseAgeMinutes(t) {
        const s = String(t == null ? '' : t).toLowerCase();
        if (/just now|\bnow\b/.test(s)) return 0;
        const m = s.match(/([\d.]+)\s*(mo|w|d|h|m)/);
        if (!m) return 1e9;
        return parseFloat(m[1]) * { m: 1, h: 60, d: 1440, w: 10080, mo: 43200 }[m[2]];
    }

    function getPulsePosts() {
        const q = state.pulseQuery.trim().toLowerCase();
        const list = PULSE_POSTS.map((post, i) => ({ post, i })).filter(({ post }) =>
            (state.pulseCat === 'all' || post.cat === state.pulseCat) &&
            (!state.pulsePlats.length || state.pulsePlats.includes(post.plat)) &&
            (!q || [post.handle, post.caption, post.matchup, PLATFORM_NAME[post.plat]].map(x => x || '').join(' ').toLowerCase().includes(q))
        );
        const key = {
            velocity: x => -parseVelocity(x.post.velocity),
            views: x => -parseCount(x.post.views),
            likes: x => -parseCount(x.post.likes),
            latest: x => parseAgeMinutes(x.post.time)
        }[state.pulseSort] || (() => 0);
        list.sort((a, b) => (key(a) - key(b)) || (a.i - b.i));
        return list.map(x => x.post);
    }

    function syncPulseControls() {
        const search = document.getElementById('pulseSearch');
        if (search && search.value !== state.pulseQuery) search.value = state.pulseQuery;
        const sort = document.getElementById('pulseSort');
        if (sort) sort.value = state.pulseSort;
        document.querySelectorAll('#pulseCatGroup .f-pill').forEach(b => b.classList.toggle('active', b.dataset.cat === state.pulseCat));
        const trigger = document.getElementById('platTrigger');
        const count = document.getElementById('platCount');
        if (trigger) trigger.classList.toggle('active', state.pulsePlats.length > 0);
        if (count) {
            count.hidden = !state.pulsePlats.length;
            count.textContent = String(state.pulsePlats.length);
        }
    }

    function renderPulseFeed() {
        const filtered = getPulsePosts();
        const stream = document.getElementById('pulseFeedStream');

        if (!filtered.length) {
            stream.innerHTML = `
                <div class="feed-empty">
                    <h2>No posts match</h2>
                    <p>Try a different search, category or platform.</p>
                    <button type="button" class="btn-res primary" onclick="resetPulseFilters()">Reset filters</button>
                </div>`;
            return;
        }

        stream.innerHTML = filtered.map(post => `
            <article class="feed-card">
                <div class="fc-top">
                    <div class="fc-author">
                        <div class="plat-icon plat-${post.plat}" title="${esc(PLATFORM_NAME[post.plat] || post.plat)}">${PLATFORM_ICON[post.plat] || esc(PLATFORM_NAME[post.plat] || post.plat)}</div>
                        <div class="fc-handle">
                            <strong>${esc(post.handle)}</strong>
                            <span>${esc(post.plat).toUpperCase()} • ${esc(post.time)}</span>
                        </div>
                    </div>
                    <span class="sent-badge ${post.sentClass}">${post.sentiment}</span>
                </div>
                <p class="fc-caption">${esc(post.caption)}</p>
                <div class="fc-metrics-bar">
                    <div class="fc-stats">
                        <span>Views: <b>${post.views}</b></span>
                        <span>Likes: <b>${post.likes}</b></span>
                        <span>Depth: <b>${post.ratio}</b></span>
                        <span style="color:var(--ok); font-weight:700;">${post.velocity}</span>
                    </div>
                    <button type="button" class="fc-compare-btn" onclick="executeComparison(${jsq(post.matchup)}, ${jsq(post.mode)})">
                        Compare ${esc(post.matchup)} &rarr;
                    </button>
                </div>
            </article>
        `).join('');
    }

    function renderPulseSide() {
        const leaders = [
            { rank: 1, tag: '#Jollibee', vol: '12.4k mentions', spike: '+34%', match: 'Jollibee vs McDo', mode: 'brand' },
            { rank: 2, tag: '#iPhone16Pro', vol: '28.9k mentions', spike: '+29%', match: 'iPhone 16 Pro vs Galaxy S24 Ultra', mode: 'product' },
            { rank: 3, tag: '#KKOPI', vol: '6.8k mentions', spike: '+24%', match: 'KKOPI vs BigBrew', mode: 'brand' },
            { rank: 4, tag: '#RareBeauty', vol: '22.1k mentions', spike: '+19%', match: 'Rhode vs Rare Beauty', mode: 'brand' },
            { rank: 5, tag: '#Ultraboost5', vol: '9.8k mentions', spike: '+16%', match: 'Nike Air Max Dn vs Adidas Ultraboost 5', mode: 'product' }
        ];

        document.getElementById('pulseLeaderboard').innerHTML = leaders.map(l => `
            <div class="trend-row" onclick="executeComparison(${jsq(l.match)}, ${jsq(l.mode)})">
                <div class="t-rank">${l.rank}</div>
                <div class="t-info">
                    <strong>${l.tag}</strong>
                    <span>${l.vol}</span>
                </div>
                <span class="t-spike">${l.spike}</span>
            </div>
        `).join('');

        document.getElementById('pulseRecentGrid').innerHTML = [
            {
                title: 'Jollibee vs McDo', sub: '57% vs 43% SOV', mode: 'brand',
                svg: `<svg viewBox="0 0 120 44" width="100%" height="100%"><circle cx="38" cy="22" r="14" fill="var(--c0)"/><circle cx="82" cy="24" r="11" fill="var(--c1)"/></svg>`
            },
            {
                title: 'KKOPI vs BigBrew', sub: 'Depth +24 pts', mode: 'brand',
                svg: `<svg viewBox="0 0 120 44" width="100%" height="100%"><polygon points="60,4 85,18 78,40 42,40 35,18" fill="var(--c0-soft)" stroke="var(--c0)" stroke-width="2"/></svg>`
            },
            {
                title: 'iPhone 16 Pro vs S24 Ultra', sub: 'SKU Benchmark', mode: 'product',
                svg: `<svg viewBox="0 0 120 44" width="100%" height="100%"><rect x="12" y="12" width="58" height="8" rx="4" fill="var(--c0)"/><rect x="12" y="25" width="46" height="8" rx="4" fill="var(--c1)"/></svg>`
            },
            {
                title: 'Rhode vs Rare Beauty', sub: 'Beauty Pulse', mode: 'brand',
                svg: `<svg viewBox="0 0 120 44" width="100%" height="100%"><circle cx="60" cy="22" r="15" fill="none" stroke="var(--c0)" stroke-width="6" stroke-dasharray="52 100"/><circle cx="60" cy="22" r="15" fill="none" stroke="var(--c1)" stroke-width="6" stroke-dasharray="48 100" stroke-dashoffset="-52"/></svg>`
            }
        ].map(c => `
            <div class="mini-card" onclick="executeComparison(${jsq(c.title)}, ${jsq(c.mode)})">
                <div class="mini-svg-wrap">${c.svg}</div>
                <h4>${c.title}</h4>
                <span>${c.sub}</span>
            </div>
        `).join('');
    }

    function renderHomePulse() {
        renderPulseFeed();
        renderPulseSide();
        syncPulseControls();
    }

    /* ==================== 7. INTERRUPTIBLE SPRING CHART CONTROLLERS (DONUT, SCATTER, RADAR, DRIVERS) ==================== */
    const chartSprings = {
        sovShares: [new SpringValue(50), new SpringValue(50), new SpringValue(0)],
        platShares: {
            tiktok: [new SpringValue(50), new SpringValue(50), new SpringValue(0)],
            instagram: [new SpringValue(50), new SpringValue(50), new SpringValue(0)],
            facebook: [new SpringValue(50), new SpringValue(50), new SpringValue(0)]
        },
        radarValues: CHART_SLOTS.map(i => Array.from({ length: 6 }, () => new SpringValue(70 - i * 10))),
        driverValues: {},
        scatterNodes: CHART_SLOTS.map(() => (
            { cx: new SpringValue(240), cy: new SpringValue(100), r: new SpringValue(20), pullX: new SpringValue(0), pullY: new SpringValue(0) }
        ))
    };

    /* Visual Results stays empty until the user actually runs a comparison. */
    function setResultsEmpty(empty) {
        const box = document.getElementById('resultsEmpty');
        const body = document.getElementById('resultsBody');
        if (box) box.hidden = !empty;
        if (body) body.hidden = empty;
        const preview = document.getElementById('comparisonPreview');
        preview.hidden = true;
        preview.replaceChildren();
    }

    function isBookmarked() {
        const q = String(state.activeQuery).toLowerCase();
        return state.activeProfiles.length >= 2 && state.bookmarks.some(b => b.query.toLowerCase() === q);
    }

    function updateBookmarkBtn() {
        const btn = document.getElementById('btnBookmark');
        if (!btn) return;
        const on = isBookmarked();
        btn.textContent = on ? 'Bookmarked' : 'Bookmark';
        btn.setAttribute('aria-pressed', String(on));
    }

    function researchBar(value, max) {
        return `<meter class="research-chart-bar" aria-hidden="true" min="0" max="${max}" value="${value}"></meter>`;
    }

    /* For a trend chart the headline states the largest measured change. */
    function trendHeadline(result, attention) {
        if (result.chart?.type !== 'line') return '';
        const moved = (attention.rows || []).filter(row => row.status === 'complete' && Number.isFinite(row.changePct))
            .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))[0];
        if (!moved) return '';
        if (moved.changePct === 0) return `Article views held steady over ${attention.start} to ${attention.end}`;
        return `${moved.title}’s article views ${moved.changePct > 0 ? 'rose' : 'fell'} ${Math.abs(moved.changePct)}% from the first to the last ${moved.span} days`;
    }

    function renderResearchAnswer(question, result) {
        setResultsEmpty(true);
        document.getElementById('resultsEmpty').hidden = true;
        const sampleQuery = sampleSuggestion(question);
        const preview = document.getElementById('comparisonPreview');
        preview.hidden = false;
        const sources = new Map(result.sources.map(source => [source.id, source]));
        const providers = [...new Set([...result.findings, ...result.recommendations]
            .flatMap(item => item.citations.map(id => sources.get(id)?.provider)).filter(Boolean))];
        const usage = result.marketShare;
        const sortedUsage = usage?.complete ? [...usage.rows].sort((a, b) => b.share - a.share) : [];
        const usageLead = sortedUsage.length > 1 ? sortedUsage[0].share - sortedUsage[1].share : 0;
        const usageComparison = usage ? `
            <h3>${esc(usage.title)}</h3>
            <p>${esc(usage.regionLabel)} · ${esc(usage.month)} · ${usage.device === 'all' ? 'All devices' : esc(usage.device)}</p>
            ${usageLead > 0 ? `<p><strong>${esc(sortedUsage[0].name)}</strong> leads the compared entries by
                ${usageLead.toFixed(2)} percentage points.</p>` : ''}
            <ul class="research-chart" aria-label="${esc(usage.title)}">${usage.rows.map(row => `<li>
                ${esc(row.name)} · ${row.share === null ? 'No reported figure' : `${row.share.toFixed(2)}%`}
                ${row.share === null ? '' : researchBar(row.share, 100)}
            </li>`).join('')}</ul>
            <p>Shares measure web usage in the Statcounter sample.
                <a href="${esc(usage.sourceUrl)}">Statcounter Global Stats CSV</a> ·
                <a href="https://gs.statcounter.com/faq">Methodology and license</a></p>` : '';
        const attention = result.attention;
        const viewTotals = (attention?.rows || []).filter(row => row.status === 'complete')
            .map(row => row.views).sort((a, b) => b - a);
        const topViews = viewTotals[0] || 0;
        const nextViews = viewTotals[1];
        const attentionComparison = attention ? `
            <h3>English Wikipedia article views</h3>
            ${attention.contextual ? '<p>Context chart for this comparison: reader attention on English Wikipedia, not sales or customer sentiment.</p>' : ''}
            <p>Source: Wikimedia Analytics · Total daily article views · ${esc(attention.start)} to ${esc(attention.end)} UTC · All devices · Wikimedia user traffic</p>
            ${attention.leader && nextViews !== undefined
                ? `<p><strong>${esc(attention.leader)}</strong> led by ${(topViews - nextViews).toLocaleString()} article views over the next article.</p>`
                : !attention.complete ? '<p>Coverage is incomplete. The chart shows available totals.</p>'
                    : viewTotals.length > 1 ? '<p>The highest view counts are tied.</p>' : ''}
            <ul class="research-chart" aria-label="English Wikipedia article views">${attention.rows.map(row => `<li>
                ${row.articleUrl ? `<a href="${esc(row.articleUrl)}">${esc(row.title)}</a>` : esc(row.requestedTitle)}
                · ${row.status === 'complete' ? `${row.views.toLocaleString()} views · <a href="${esc(row.url)}">Daily counts</a>`
                    : row.status === 'unresolved' ? 'No distinct article confirmed' : 'Daily counts incomplete'}
                ${row.status === 'complete' ? researchBar(row.views, Math.max(1, topViews)) : ''}
            </li>`).join('')}</ul>
            <p>Article views measure activity on English Wikipedia.</p>` : '';
        const list = items => items.map(item => `<li>${esc(item.text)} ${item.citations.map(id => {
            const source = sources.get(id);
            return `<a href="${esc(source.url)}">${esc(source.title)}</a>`;
        }).join(' · ')}
            ${item.quotes?.length ? `<details>
                <summary>Supporting excerpts</summary>
                <ul>${item.quotes.map(({ id, quote }) => `<li><q>${esc(quote)}</q> · ${esc(sources.get(id).title)}</li>`).join('')}</ul>
            </details>` : ''}
        </li>`).join('');
        const measure = attention?.rows.some(row => row.status === 'complete') ? {
            additive: true,
            rows: attention.rows.filter(row => row.status === 'complete')
                .map(row => ({ name: row.title, value: row.views, label: row.views.toLocaleString() + ' views', change: row.changePct, span: row.span })),
            headline: trendHeadline(result, attention) || (attention.leader ? `${attention.leader}’s article drew the most reader attention`
                : !attention.complete ? 'Article view coverage is incomplete' : 'Article views are tied'),
            where: `${attention.contextual ? 'Context for this matchup · ' : ''}English Wikipedia · ${attention.start} to ${attention.end} UTC · reader attention, not sales or sentiment`,
            foot: 'Wikimedia Analytics · total daily article views',
            shareLabel: 'of combined article views'
        } : usage?.rows.some(row => row.share !== null) ? {
            additive: false,
            rows: usage.rows.filter(row => row.share !== null)
                .map(row => ({ name: row.name, value: row.share, max: 100, label: row.share.toFixed(2) + '%' })),
            headline: usageLead > 0 ? `${sortedUsage[0].name} leads ${usage.title.toLowerCase()}` : usage.title,
            where: `${usage.regionLabel} · ${usage.month} · ${usage.device === 'all' ? 'All devices' : usage.device}`,
            foot: 'Statcounter Global Stats · share of web usage'
        } : null;
        const measuredTotal = measure ? measure.rows.reduce((sum, row) => sum + row.value, 0) : 0;
        const measuredMax = measure ? Math.max(...measure.rows.map(row => row.max || row.value), 1) : 1;
        const colorAt = index => PALETTE[index % PALETTE.length];
        const percentOf = row => measure.additive
            ? Math.round(row.value / (measuredTotal || 1) * 100) : Math.round(row.value / measuredMax * 100);
        const gap = result.chart?.type === 'gap' ? result.chart : null;
        const headline = result.subjectiveTerm ? `No source can name a winner on “${result.subjectiveTerm}”`
            : measure ? measure.headline
                : gap ? `No connected source measures ${gap.metric}`
                    : result.findings.length ? `${result.findings.length} verified ${result.findings.length === 1 ? 'finding' : 'findings'}${providers.length ? ` from ${providers.join(' and ')}` : ''}`
                        : 'No measured answer for this question';
        /* A daily series drawn as a line, only when code chose a line for a trend question. */
        const trendRows = result.chart?.type === 'line' ? (attention?.rows || []).filter(row => row.status === 'complete' && row.daily) : [];
        const trend = trendRows.length ? chartMath().linePoints(trendRows.map(row => row.daily)) : null;
        const trendCard = trend ? `
            <section class="viz-card col-12 research-trend">
                <div class="viz-top"><div>
                    <h3>Daily English Wikipedia article views</h3>
                    <p>${esc(attention.start)} to ${esc(attention.end)} UTC · ${esc(result.chart.unit)} per day · Wikimedia Analytics</p>
                </div></div>
                <div class="viz-canvas">
                    <svg viewBox="0 0 600 220" width="100%" role="img" aria-label="Daily article views from ${esc(attention.start)} to ${esc(attention.end)}">
                        ${trend.ticks.map(tick => `<line x1="28" x2="572" y1="${tick.y}" y2="${tick.y}" stroke="var(--line)"/>
                            <text x="30" y="${tick.y - 3}" font-size="10" fill="var(--muted)">${tick.value.toLocaleString()}</text>`).join('')}
                        ${trend.lines.map((points, index) => `<polyline points="${points}" fill="none" stroke="${colorAt(index).hex}" stroke-width="2.5" stroke-linejoin="round">
                            <title>${esc(trendRows[index].title)}</title></polyline>`).join('')}
                        <text x="28" y="216" font-size="10" fill="var(--muted)">${esc(attention.start)}</text>
                        <text x="572" y="216" font-size="10" fill="var(--muted)" text-anchor="end">${esc(attention.end)}</text>
                    </svg>
                    <div class="legend-items">${trendRows.map((row, index) => `<span class="l-chip"><span class="l-dot" style="background:${colorAt(index).hex}"></span>${esc(row.title)}</span>`).join('')}</div>
                </div>
                <ul class="research-chart">${trendRows.filter(row => Number.isFinite(row.changePct)).map(row => `<li>
                    ${esc(row.title)} · first ${row.span} days ${row.firstWeek.toLocaleString()} views · last ${row.span} days ${row.lastWeek.toLocaleString()} views ·
                    <strong>${row.changePct > 0 ? '+' : ''}${row.changePct}%</strong></li>`).join('')}</ul>
                ${result.chart.missing?.length ? `<p class="concise-badge">No complete daily series for ${esc(result.chart.missing.join(', '))}.</p>` : ''}
            </section>` : '';
        const gapCard = gap ? `
            <section class="viz-card col-12 research-gap">
                <div class="viz-top"><div>
                    <h3>Metric not available: ${esc(gap.metric)}</h3>
                    <p>${esc(gap.note)}</p>
                </div></div>
                <p class="concise-badge"><b class="k-tag">Checked</b> ${esc(gap.checked)}.</p>
            </section>` : '';
        const legend = measure ? `<div class="legend-strip"><div class="legend-items">${measure.rows.map((row, index) => `
            <div class="l-chip">
                <span class="l-dot" style="background:${colorAt(index).hex}"></span>
                <span>${esc(row.name)}</span>
                <small>${esc(row.label)}${measure.additive ? ` &bull; ${percentOf(row)}% ${measure.shareLabel}` : ''}</small>
            </div>`).join('')}</div></div>` : '';
        /* Same tile layout as the sample short answer: one tile per entity. */
        const tiles = measure ? `<ul class="sa-reasons">${measure.rows.map((row, index) => `
            <li class="sa-reason" style="--i:${index}">
                <div class="sa-reason-top"><b>${esc(row.name)}</b><i class="sa-dot" style="background:${colorAt(index).hex}"></i></div>
                <div class="sa-nums">
                    <p>${esc(row.label)}</p>
                    ${measure.additive ? `<p>${percentOf(row)}% ${esc(measure.shareLabel)}</p>` : ''}
                    ${Number.isFinite(row.change) ? `<p>${row.change > 0 ? '+' : ''}${row.change}% last ${row.span} vs first ${row.span} days</p>` : ''}
                </div>
            </li>`).join('')}</ul>` : '';
        const leadIndex = measure ? measure.rows.reduce((best, row, index) => row.value > measure.rows[best].value ? index : best, 0) : -1;
        const ring = 2 * Math.PI * 44;
        const donutLeader = measure?.additive && measure.rows.length > 1
            ? measure.rows.reduce((best, row) => row.value > best.value ? row : best) : null;
        let ringOffset = 0;
        const donut = donutLeader ? `
            <section class="viz-card col-5">
                <div class="viz-top"><div>
                    <h3>Share of combined attention</h3>
                    <p>Each article’s views as a share of all compared views</p>
                </div></div>
                <div class="viz-canvas"><div class="sov-split">
                    <svg viewBox="0 0 120 120" width="128" height="128" role="img" aria-label="Share of combined article views">
                        <g transform="rotate(-90 60 60)">${measure.rows.map((row, index) => {
                            const length = row.value / (measuredTotal || 1) * ring;
                            const circle = `<circle cx="60" cy="60" r="44" fill="none" stroke="${colorAt(index).hex}" stroke-width="16"
                                stroke-dasharray="${length} ${ring}" stroke-dashoffset="${-ringOffset}"><title>${esc(row.name)}: ${percentOf(row)}%</title></circle>`;
                            ringOffset += length;
                            return circle;
                        }).join('')}</g>
                        <text x="60" y="60" dominant-baseline="middle" text-anchor="middle" font-size="16" font-weight="800" fill="var(--ink)">${percentOf(donutLeader)}%</text>
                    </svg>
                    <div class="plat-stack-list">${measure.rows.map((row, index) => `
                        <div class="drv-line"><span class="l-dot" style="background:${colorAt(index).hex}"></span>
                            <span class="drv-name">${esc(row.name)}</span><span class="drv-val">${percentOf(row)}%</span></div>`).join('')}</div>
                </div></div>
                <div class="concise-badge"><b class="k-tag">Most read</b> ${esc(donutLeader.name)} takes ${percentOf(donutLeader)}% of the combined views.</div>
            </section>` : '';
        const chartBlock = attentionComparison || usageComparison;
        const chartCard = chartBlock ? `
            <section class="viz-card ${donut ? 'col-7' : 'col-12'} research-measure">
                <div class="viz-canvas">${usageComparison}${attentionComparison}</div>
                <div class="concise-badge"><b class="k-tag">Measured</b> Values come straight from the linked source. Nothing is estimated.</div>
            </section>` : '';
        /* The gap card already says which metric is missing and what was checked. */
        const notice = [result.marketNotice, result.notice].filter(Boolean)
            .filter(text => !(result.chart?.type === 'gap' && /^No connected source measures /.test(text)));
        const citedLinks = result.sources.map(source => `<a href="${esc(source.url)}">${esc(source.title)}</a>`).join(' · ');
        const sourcesCard = result.findings.length || result.recommendations.length || result.overviewSources?.length ? `
            <section class="viz-card col-12 research-findings">
                <div class="viz-top"><div>
                    <h3>Cited findings</h3>
                    <p>${providers.length ? `Evidence from ${esc(providers.join(' and '))}. ` : ''}Each claim links to the passage that supports it.</p>
                </div></div>
                ${providers.includes('Hacker News') ? '<p>Hacker News comments reflect individual experiences in the retrieved sample.</p>' : ''}
                ${result.findings.length ? `<ul>${list(result.findings)}</ul>` : ''}
                ${result.overviewSources?.length ? `<details>
                    <summary>Background on the compared entities</summary>
                    <ul>${result.overviewSources.map(source => `<li><a href="${esc(source.url)}">${esc(source.title)}</a>
                        ${source.excerpt ? ` <q>${esc(source.excerpt)}</q>` : ''}
                    </li>`).join('')}</ul>
                </details>` : ''}
                ${result.recommendations.length ? `<h3>Recommendations</h3><ul>${list(result.recommendations)}</ul>` : ''}
            </section>` : '';
        preview.innerHTML = `
            <div class="res-header">
                <div>
                    <button type="button" class="back-pill" onclick="startNewComparison()">&larr; New chat</button>
                    <h1>${esc(question)}</h1>
                </div>
                ${sampleComparisonButton(sampleQuery, 'back-pill')}
            </div>
            <article class="research-dashboard comparison-preview-card">
                ${legend}
                <section class="verdict-card sa-card">
                    <h2 id="researchAnswerTitle" class="sa-eyebrow" tabindex="-1"><i style="background:${leadIndex >= 0 ? colorAt(leadIndex).hex : 'var(--c0)'}" aria-hidden="true"></i>The short answer</h2>
                    <h3 class="sa-headline">${esc(headline)}</h3>
                    ${measure ? `<p class="sa-sub">${esc(measure.where)}</p>` : ''}
                    ${tiles}
                    ${result.status === 'partial'
                        ? '<p class="verdict-where">Evidence is limited. Some sources or claims could not be verified.</p>' : ''}
                    ${notice.map(text => `<p class="concise-badge" role="status">${esc(text)}</p>`).join('')}
                    ${!measure && !result.findings.length && !notice.length
                        ? '<p class="verdict-where">The search did not find enough evidence to answer this question.</p>' : ''}
                    <footer class="sa-foot">
                        <span class="sa-meta">${[
                            measure ? esc(measure.foot) : citedLinks ? `Sources: ${citedLinks}` : '',
                            result.models?.length ? `Written by ${esc(result.models.join(' and '))}` : '',
                            result.savedAt ? `Saved ${esc(new Date(result.savedAt).toLocaleString())}` : ''
                        ].filter(Boolean).map(text => `<span>${text}</span>`).join('')}</span>
                        ${measure ? '<span class="sa-pill measured-pill" title="Measured from the linked public source, not sample data">Measured data</span>' : ''}
                    </footer>
                </section>
                ${trendCard || gapCard ? `<div class="trinity-grid">${trendCard}${gapCard}</div>` : ''}
                ${donut || chartCard ? `<div class="trinity-grid">${donut}${chartCard}</div>` : ''}
                ${sourcesCard ? `<div class="trinity-grid">${sourcesCard}</div>` : ''}
            </article>`;
        switchView('results');
        document.getElementById('researchAnswerTitle').focus();
    }

    function renderVisualResults() {
        const list = state.activeProfiles;
        if (!list || list.length < 2) return;
        setResultsEmpty(false);
        updateBookmarkBtn();

        list.forEach((e, i) => {
            e.color = PALETTE[i];
            e.weightedEngage = Math.round(e.mentions * e.avgLikes * (0.09 + (e.commentRatio / 100) * 0.11));
        });

        /* Same share table as the donut and the verdict card, so one metric reads
           the same in all three places. */
        const mentionShares = window.WSTDomain.rankShares(list).shares;
        const title = list.map(e => e.name).join(' vs ');
        document.getElementById('resMatchupTitle').textContent = title;
        const crumb = window.WSTDomain.crumbLabel(title);
        const crumbEl = document.getElementById('resCrumbCurrent');
        crumbEl.textContent = crumb.text;
        crumbEl.title = crumb.full;
        document.getElementById('resEntityBadge').textContent = `${list[0].type === 'product' ? 'Products (product vs product)' : 'Brands (brand vs brand)'} • ${list.length} compared • last 30 days`;
        const generated = list.filter(e => e.generated).map(e => e.name);
        document.getElementById('resSampleNote').innerHTML = `<span class="demo-badge">Sample data</span>
            Illustrative values for quick lookups and repeatable demos. Not measured from live posts.${generated.length
                ? ` ${esc(generated.join(', '))} ${generated.length === 1 ? 'has' : 'have'} no sample record, so ${generated.length === 1 ? 'its values are' : 'their values are'} generated from the name.` : ''}`;
        document.getElementById('resLegendItems').innerHTML = mentionShares.map(({ e, pct }) => `
            <div class="l-chip">
                <span class="l-dot" style="background:${e.color.hex}"></span>
                <span>${esc(e.name)}</span>
                <small>${e.mentions.toLocaleString()} posts &bull; ${pct}% of the talk</small>
            </div>
        `).join('');

        drawSovVisual();
        drawSentimentScatter();
        drawRadarAndDrivers();
        buildVerdict();
        explainWithServer();
    }

    /* ===== EXPLAINER: ask the server for the rule-based answer + chart choice ===== */
    function explainWithServer() {
        const list = state.activeProfiles;
        if (!list || list.length < 2) return;

        const payload = {
            query: state.activeQuery,
            profiles: list.map(e => ({
                name: e.name, mentions: e.mentions, sentiment: e.sentiment,
                velocity: e.velocity, commentRatio: e.commentRatio
            }))
        };

        const explainer = window.WST && window.WST.explain;
        if (explainer) {
            explainer.run(list, state.activeQuery)
                .then(data => {
                    if (!data || !data.ok) return;
                    showExplanation(document.getElementById('verdictWhy'), data.summary || data.answer, data.chart, data.note, data.evidence);
                })
                .catch(() => {});
            return;
        }

        const gateway = (window.WSTAdapters || {}).createExplainGateway;
        if (gateway) {
            gateway().explain(payload)
                .then(data => {
                    if (!data || !data.ok) return;
                    showExplanation(document.getElementById('verdictWhy'), data.summary || data.answer, data.chart, data.note, data.evidence);
                })
                .catch(() => {});
        }
    }

    /* The explainer only keeps the posts it found now, for the full report.
       The sentence stays the verdict's own, so the card never says the same
       thing twice and no chart-type badge is shown. */
    function showExplanation(box, answer, chart, note, evidence) {
        state.explainEvidence = evidence || [];
    }

    /* ===== VERDICT: the short answer, from templates filled with the same
       numbers the charts use (js/domain/short-answer.js) ===== */
    const SA_ICONS = {
        eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>'
    };
    const saIcon = name => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SA_ICONS[name]}</svg>`;

    function buildVerdict() {
        const list = state.activeProfiles;
        if (!list || list.length < 2) return;
        // The sample dashboard only ever shows sample data (see resSampleNote).
        const a = window.WSTDomain.shortAnswer.shortAnswer(list, { sample: true, window: '30 days' });
        const parts = line => line.map(p => p.index !== undefined
            ? `<span style="color:${list[p.index].color.text}">${esc(p.text)}</span>`
            : esc(p.text)).join('');

        document.getElementById('saDot').style.background = list[a.leader].color.hex;
        document.getElementById('verdictLine').textContent = a.headline;
        document.getElementById('saSub').textContent = a.subline;
        const colors = list.map(e => e.color.hex);
        document.getElementById('saReasons').innerHTML = a.reasons.map((r, k) => `
            <li class="sa-reason" style="--i:${k}" aria-label="${esc(r.aria)}">
                <div class="sa-reason-top" aria-hidden="true"><b>${esc(r.title)}</b>
                    <i class="sa-dot" style="background:${window.WSTDomain.shortAnswer.reasonDot(r, colors) || 'var(--muted)'}"></i></div>
                <div class="sa-nums" aria-hidden="true">${r.lines.map(l => `<p>${l.map(p => esc(p.text)).join('')}</p>`).join('')}</div>
            </li>`).join('');
        const watch = document.getElementById('saWatch');
        watch.hidden = !a.watching;
        if (a.watching) watch.innerHTML = `${saIcon('eye')}<span><b>Worth watching:</b> ${esc(a.watching.text)} <small>${parts(a.watching.numbers)}</small></span>`;
        document.getElementById('verdictFresh').textContent = a.footer;
        document.getElementById('saPill').hidden = !a.sample;
    }

    const chartMath = () => window.WSTDomain.chartMath;
    const CHART_WINDOWS = DATA_SOURCE.windows || {
        sov: 'the last 30 days',
        velocity: { current: 'Last 24 Hours', previous: 'Previous 24 Hours' }
    };
    const SOV_CHANNELS = [['tiktok', 'TikTok'], ['instagram', 'Instagram'], ['facebook', 'Facebook']];

    const legendItems = items => items
        .map(([color, name]) => `<span class="l-item"><i class="l-dot" style="background:${color.hex}"></i><span>${esc(name)}</span></span>`)
        .join('');

    /* The first name typed stays the focal brand, ahead or behind, and every rival
       is merged into the second ring. All shares come from one table, so the ring,
       the rival bars and the verdict card cannot disagree on the same metric. */
    function drawSovVisual() {
        const M = chartMath();
        const list = state.activeProfiles;
        const isEng = state.sovMode === 'engagement';
        const valueOf = e => isEng ? e.weightedEngage : e.mentions;
        const unit = isEng ? 'reactions' : 'posts';
        const table = window.WSTDomain.rankShares(list, valueOf);
        const pctOf = e => (table.shares.find(s => s.e === e) || { pct: 0 }).pct;
        const { brand, rivals, rows, overall } = M.shareOfVoice(list, valueOf, SOV_CHANNELS, pctOf);
        const colors = [brand.color, PALETTE[1]];
        const rivalLabel = rivals.length === 1 ? rivals[0].name : `Competitors (${rivals.map(e => e.name).join(', ')})`;
        const names = [brand.name, rivalLabel];

        document.getElementById('sovLegend').innerHTML = legendItems([[colors[0], brand.name], [colors[1], rivalLabel]]);
        document.getElementById('sovSubLine').textContent = isEng
            ? `Share of estimated reactions in ${CHART_WINDOWS.sov} (posts × average likes, weighted by comments), and each app's own split`
            : `Share of sample posts in ${CHART_WINDOWS.sov}, and each app's own split`;

        const r = 44, c = 2 * Math.PI * r;
        const donutBox = document.getElementById('sovDonutBox');

        // Ensure SVG structure exists once for interruptible morphing
        if (!donutBox.querySelector('svg')) {
            donutBox.innerHTML = `
                <svg viewBox="0 0 120 120" width="128" height="128">
                    <g transform="rotate(-90 60 60)" id="sovRingsGroup">
                        <circle id="sovRing0" cx="60" cy="60" r="${r}" fill="none" stroke="var(--c0)" stroke-width="16"/>
                        <circle id="sovRing1" cx="60" cy="60" r="${r}" fill="none" stroke="var(--c1)" stroke-width="16"/>
                    </g>
                    <text id="sovCenterPct" x="60" y="60" dominant-baseline="middle" text-anchor="middle" font-size="16" font-weight="800" fill="var(--ink)">50%</text>
                </svg>
                <div class="sov-donut-cap"><strong id="sovDonutName"></strong><div id="sovDonutCap"></div></div>
            `;
        }

        document.getElementById('sovDonutName').textContent = brand.name;
        document.getElementById('sovDonutCap').textContent =
            `${M.formatCompact(overall.brandCount)} / ${M.formatCompact(overall.total)} ${unit}`;

        const updateDonutDOM = () => {
            let off = 0;
            for (let i = 0; i < 2; i++) {
                const ring = document.getElementById('sovRing' + i);
                const sharePct = Math.max(0, chartSprings.sovShares[i].value);
                const len = (sharePct / 100) * c;
                ring.setAttribute('stroke', colors[i].hex);
                ring.setAttribute('stroke-dasharray', sharePct <= 0.1 ? `0 ${c}` : `${len} ${c}`);
                ring.setAttribute('stroke-dashoffset', String(-off));
                ring.onmousemove = ev => showTip(ev, `${names[i]}: ${Math.round(sharePct)}% share`);
                ring.onmouseleave = hideTip;
                off += len;
            }
            document.getElementById('sovCenterPct').textContent = `${Math.round(chartSprings.sovShares[0].value)}%`;
        };

        [overall.brand, overall.competitor].forEach((target, i) => {
            chartSprings.sovShares[i].animateTo(target, { damping: 0.92, response: 0.36, onUpdate: updateDonutDOM });
        });

        renderExtraCompareBars(table, unit);

        // Channel bars: brand vs competitors, with spring width interpolation
        const platBox = document.getElementById('sovPlatBarsBox');
        if (!platBox.querySelector('.p-track')) {
            chartSprings.platShares = {};
            SOV_CHANNELS.forEach(([pk]) => {
                chartSprings.platShares[pk] = [new SpringValue(0), new SpringValue(0)];
            });
            platBox.innerHTML = SOV_CHANNELS.map(([pk]) => `
                <div>
                    <div class="p-row-lbl"><span id="platLbl_${pk}"></span></div>
                    <div class="p-track" id="platTrack_${pk}">
                        <div class="p-seg" id="platSeg_${pk}_0"></div>
                        <div class="p-seg" id="platSeg_${pk}_1"></div>
                    </div>
                </div>
            `).join('');
        }

        rows.forEach(row => {
            document.getElementById(`platLbl_${row.key}`).innerHTML =
                `${row.label} <small>(${M.formatCompact(row.total)} ${unit})</small>`;
            [row.brand, row.competitor].forEach((target, i) => {
                const segEl = document.getElementById(`platSeg_${row.key}_${i}`);
                segEl.style.background = colors[i].hex;
                chartSprings.platShares[row.key][i].animateTo(target, {
                    damping: 0.94,
                    response: 0.36,
                    onUpdate: v => {
                        const clamped = Math.max(0, v);
                        segEl.style.width = `${clamped}%`;
                        segEl.textContent = M.segmentLabel(clamped);
                    }
                });
            });
        });

        /* The focal brand is whoever was named first, so it may well be behind.
           The leader comes off the same table as the ring, so this banner and the
           verdict card can never name different brands. */
        const ahead = rivals.every(e => valueOf(brand) >= valueOf(e));
        const tied = ahead && rivals.some(e => valueOf(brand) === valueOf(e));
        const leader = table.ranked[0];
        /* A positive share needs counted positive / neutral / negative posts; the
           sample data has only a net score, so the banner shows that instead. */
        const pos = M.positivePct(brand);
        const detail = pos != null
            ? `${pos}% positive sentiment`
            : `net sentiment ${M.signed(M.netSentiment(brand))} on -100 to +100`;
        const tag = ahead ? (tied ? 'Level on share of voice' : 'Most talked about') : 'Share of voice';
        const behind = ahead ? '' : `, behind <strong>${esc(leader.e.name)}</strong> on <strong>${leader.pct}%</strong>`;
        document.getElementById('sovTakeawayLine').innerHTML = `
            <b class="k-tag">${tag}</b>
            <span><strong>${esc(brand.name)}</strong> takes <strong>${overall.brand}%</strong> of all ${isEng ? 'engagement' : 'talk'} in ${CHART_WINDOWS.sov} (${M.formatCompact(overall.brandCount)} ${unit} &bull; ${detail})${behind}.</span>
        `;
    }

    /* Every rival the second ring merged, listed on its own. The percentages are
       the ring's own table rows, so the rivals here add up to its slice exactly. */
    function renderExtraCompareBars(table, unit) {
        const box = document.getElementById('extraCompareBars');
        if (!box) return;
        const rivals = table.shares.slice(1);
        // One rival is already the whole competitor side of Share of Voice; list rivals only when there are several.
        if (rivals.length < 2) { box.hidden = true; box.innerHTML = ''; return; }

        box.hidden = false;
        box.innerHTML = `
            <div class="xb-head">
                <strong style="font-size:13px;">Also compared</strong>
                <span class="xb-note">each rival's share of all ${unit}</span>
            </div>
            ${rivals.map(({ e, pct }) => `
                <div>
                    <div class="xb-head">
                        <span class="xb-name" style="color:${e.color.text}">${esc(e.name)}</span>
                        <span class="xb-pct">${pct}%</span>
                    </div>
                    <div class="xb-track"><div class="xb-fill" style="width:${pct}%; background:${e.color.hex}"></div></div>
                </div>`).join('')}
        `;
    }

    /* Sentiment vs Velocity: X is net sentiment on a fixed -100..+100, Y is the
       sample velocity score on a fixed 0..100. Neither axis is a measured
       percentage, so neither is drawn as one. */
    /* W narrows on phones so 11px chart text stays readable once scaled down. */
    const SCATTER = { W: 600, H: 362, L: 70, R: 18, T: 34, B: 77 };
    const BUBBLE_MAX_R = 30;
    const PILL_H = 22;
    let scatterPlot = null;

    /* Text width for SVG; a hidden section measures 0, so estimate from length. */
    function svgTextWidth(el, fontSize) {
        let w = 0;
        try { w = el.getComputedTextLength(); } catch (_) { w = 0; }
        return w || el.textContent.length * fontSize * 0.58;
    }

    function renderScatterNode(i) {
        const M = chartMath();
        const e = state.activeProfiles[i];
        const g = document.getElementById(`scatterNode_${i}`);
        if (!g) return;
        if (!e || i >= ANIMATED_CHARTS || !scatterPlot) { g.style.display = 'none'; return; }
        g.style.display = 'block';

        const ns = chartSprings.scatterNodes[i];
        const anchorX = ns.cx.value, anchorY = ns.cy.value;
        const r = Math.max(0, ns.r.value);
        const inset = r + 2;
        const { x, y, w, h } = scatterPlot;
        const px = Math.max(x + inset, Math.min(x + w - inset, anchorX + ns.pullX.value));
        const py = Math.max(y + inset, Math.min(y + h - inset, anchorY + ns.pullY.value));

        const cEl = document.getElementById(`scatterCircle_${i}`);
        cEl.setAttribute('cx', px.toFixed(2));
        cEl.setAttribute('cy', py.toFixed(2));
        cEl.setAttribute('r', r.toFixed(2));
        cEl.setAttribute('fill', e.color.hex);

        const tEl = document.getElementById(`scatterLabel_${i}`);
        const rect = document.getElementById(`scatterPill_${i}`);
        const text = M.calloutText(e);
        if (tEl.textContent !== text) {
            tEl.textContent = text;
            tEl.removeAttribute('textLength');
            const width = svgTextWidth(tEl, 11);
            const maxWidth = SCATTER.W - 20;
            if (width > maxWidth) tEl.setAttribute('textLength', maxWidth);
            tEl.dataset.w = String(Math.min(width, maxWidth));
        }
        const pillW = Number(tEl.dataset.w) + 16;

        // Beside the bubble by default; near an edge the pill flips inward.
        const a = M.calloutAnchor(px, py, scatterPlot);
        let x0, y0;
        if (a.vert === 'middle') {
            x0 = a.side === 'right' ? px + r + 6 : px - r - 6 - pillW;
            y0 = py - PILL_H / 2;
        } else {
            x0 = a.side === 'right' ? px - 12 : px + 12 - pillW;
            y0 = a.vert === 'below' ? py + r + 6 : py - r - 6 - PILL_H;
        }
        x0 = Math.max(2, Math.min(SCATTER.W - pillW - 2, x0));
        y0 = Math.max(2, Math.min(SCATTER.H - PILL_H - 2, y0));
        rect.setAttribute('x', x0.toFixed(2));
        rect.setAttribute('y', y0.toFixed(2));
        rect.setAttribute('width', pillW.toFixed(2));
        tEl.setAttribute('x', (x0 + 8).toFixed(2));
        tEl.setAttribute('y', (y0 + 15).toFixed(2));

        const tether = document.getElementById(`scatterTether_${i}`);
        const dist = Math.hypot(px - anchorX, py - anchorY);
        tether.setAttribute('x1', anchorX.toFixed(2));
        tether.setAttribute('y1', anchorY.toFixed(2));
        tether.setAttribute('x2', px.toFixed(2));
        tether.setAttribute('y2', py.toFixed(2));
        tether.setAttribute('opacity', dist > 1.5 ? '0.85' : '0');

        g.setAttribute('aria-label', text);
        // SVG has no z-index: re-append so the hovered callout draws above the other bubbles.
        g.onpointerenter = g.onfocus = () => { if (g.nextSibling) g.parentNode.appendChild(g); };
        // A tap keeps the callout open on touch screens, where there is no hover.
        g.onclick = () => g.classList.toggle('show-callout');
    }

    function drawSentimentScatter() {
        const M = chartMath();
        const list = state.activeProfiles.slice(0, ANIMATED_CHARTS);
        SCATTER.W = isMobileLayout() ? 420 : 600;
        SCATTER.L = isMobileLayout() ? 52 : 70;
        const { W, H, L, R, T, B } = SCATTER;
        const plot = { x: L, y: T, w: W - L - R, h: H - T - B };
        const vels = list.map(M.velocityScore);
        const dom = M.VELOCITY_SCALE;
        const thr = M.median(vels);
        const x = s => plot.x + ((s + 100) / 200) * plot.w;
        const y = v => plot.y + (1 - (v - dom[0]) / (dom[1] - dom[0])) * plot.h;
        scatterPlot = plot;

        const vols = list.map(e => e.mentions);
        const vMax = Math.max(...vols);
        const radius = v => M.bubbleRadius(v, vMax, BUBBLE_MAX_R);

        const mapBox = document.getElementById('sentimentMapBox');
        if (mapBox.querySelector('svg')?.getAttribute('viewBox') !== `0 0 ${W} ${H}`) {
            mapBox.innerHTML = `
                <svg id="scatterSvg" viewBox="0 0 ${W} ${H}" width="100%" height="100%">
                    <g id="scatterAxes"></g>
                    <g id="scatterNodesLayer">
                        ${CHART_SLOTS.map(i => `
                            <g class="scatter-node-group" id="scatterNode_${i}" data-idx="${i}" tabindex="0" role="img">
                                <line id="scatterTether_${i}" x1="0" y1="0" x2="0" y2="0" stroke="var(--line-bright)" stroke-width="1.5" stroke-dasharray="3 3" opacity="0"/>
                                <circle id="scatterCircle_${i}" cx="${W / 2}" cy="${H / 2}" r="0" fill="var(--c${i})" fill-opacity="0.85" stroke="var(--surface)" stroke-width="2.2"/>
                                <rect id="scatterPill_${i}" class="scatter-pill" x="0" y="0" width="0" height="${PILL_H}" rx="${PILL_H / 2}"/>
                                <text id="scatterLabel_${i}" class="scatter-pill-text" x="0" y="0"></text>
                            </g>
                        `).join('')}
                    </g>
                </svg>
            `;
            initScatterRubberBandDrag();
        }

        const xTicks = [-100, -50, 0, 50, 100];
        const yTicks = M.niceTicks(dom[0], dom[1]).filter(t => t >= dom[0] && t <= dom[1]);
        const q = M.QUADRANTS;
        const pills = [
            [q.topLeft, plot.x + 8, plot.y - 26, 'start'],
            [q.topRight, plot.x + plot.w - 8, plot.y - 26, 'end'],
            [q.bottomLeft, plot.x + 8, plot.y + plot.h + 24, 'start'],
            [q.bottomRight, plot.x + plot.w - 8, plot.y + plot.h + 24, 'end']
        ];
        const axisY = H - 12;
        document.getElementById('scatterAxes').innerHTML = `
            <rect x="${plot.x}" y="${plot.y}" width="${plot.w}" height="${plot.h}" rx="8" fill="var(--surface)" stroke="var(--line)"/>
            ${yTicks.map(t => `
                <line x1="${plot.x}" y1="${y(t)}" x2="${plot.x + plot.w}" y2="${y(t)}" stroke="var(--line)" stroke-opacity="0.35"/>
                <text x="${plot.x - 8}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${Math.round(t)}</text>`).join('')}
            ${xTicks.map(t => `<text x="${x(t)}" y="${plot.y + plot.h + 16}" text-anchor="middle" font-size="11" fill="var(--muted)">${M.signed(t)}</text>`).join('')}
            <line x1="${x(0)}" y1="${plot.y}" x2="${x(0)}" y2="${plot.y + plot.h}" stroke="var(--line-bright)" stroke-dasharray="4 4"/>
            <line x1="${plot.x}" y1="${y(thr)}" x2="${plot.x + plot.w}" y2="${y(thr)}" stroke="var(--line-bright)" stroke-dasharray="4 4"/>
            ${pills.map(([label, px, py, anchor], i) => `
                <g class="quad-pill" data-anchor="${anchor}" data-x="${px}">
                    <rect id="quadPill_${i}" x="${px}" y="${py}" width="0" height="20" rx="10"/>
                    <text x="${anchor === 'start' ? px + 9 : px - 9}" y="${py + 14}" text-anchor="${anchor}">${label}</text>
                </g>`).join('')}
            <text transform="translate(16 ${plot.y + plot.h / 2}) rotate(-90)" text-anchor="middle" font-size="11" font-weight="700" fill="var(--muted)">Velocity score (sample, 0-100)</text>
            <text x="${plot.x}" y="${axisY}" font-size="11" font-weight="700" fill="var(--muted)">&larr; Negative</text>
            <text x="${plot.x + plot.w / 2}" y="${axisY}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--muted)">Net Sentiment Score (-100 to +100)</text>
            <text x="${plot.x + plot.w}" y="${axisY}" text-anchor="end" font-size="11" font-weight="700" fill="var(--muted)">Positive &rarr;</text>
        `;
        document.querySelectorAll('#scatterAxes .quad-pill').forEach(g => {
            const rect = g.querySelector('rect');
            const w = svgTextWidth(g.querySelector('text'), 10) + 18;
            const px = Number(g.dataset.x);
            rect.setAttribute('width', w.toFixed(1));
            rect.setAttribute('x', (g.dataset.anchor === 'start' ? px : px - w).toFixed(1));
        });

        /* Velocity is a 0-100 sample score with no measured time window, so the
           subtitle names the score, not a period or a % growth. */
        document.getElementById('mapWindowLine').textContent =
            `Net sentiment against velocity score (both sample, not % growth) • dashed line: median velocity ${Math.round(thr)}/100 • bubble size: posts`;
        document.getElementById('mapLegend').innerHTML = list.map(e => `
            <li><span class="l-dot" style="background:${e.color.hex}"></span>
                <strong>${esc(e.name)}</strong>
                <small>sentiment ${M.signed(M.netSentiment(e))} · velocity ${Math.round(M.velocityScore(e))}/100 · ${M.formatCompact(e.mentions)} posts</small></li>`).join('');

        for (let i = 0; i < ANIMATED_CHARTS; i++) {
            const e = list[i];
            const ns = chartSprings.scatterNodes[i];
            if (!e) { renderScatterNode(i); continue; }
            const onUpdate = () => renderScatterNode(i);
            ns.cx.animateTo(x(M.netSentiment(e)), { damping: 0.86, response: 0.38, onUpdate });
            ns.cy.animateTo(y(vels[i]), { damping: 0.86, response: 0.38, onUpdate });
            ns.r.animateTo(radius(e.mentions), { damping: 0.82, response: 0.36, onUpdate });
        }

        const bestS = [...list].sort((a, b) => M.netSentiment(b) - M.netSentiment(a))[0];
        document.getElementById('mapTakeawayLine').innerHTML = `
            <b class="k-tag">How people feel</b>
            <span><strong>${esc(bestS.name)}</strong> has the friendliest talk: net sentiment <strong>${M.signed(M.netSentiment(bestS))}</strong> on -100 to +100, velocity score ${Math.round(M.velocityScore(bestS))}/100.</span>
        `;
    }

    /**
     * Direct Manipulation & Rubber-Banding on Sentiment Scatter Bubbles
     */
    function initScatterRubberBandDrag() {
        const svg = document.getElementById('scatterSvg');
        CHART_SLOTS.forEach(i => {
            const group = document.getElementById(`scatterNode_${i}`);
            let dragging = false;
            let startClientX = 0, startClientY = 0;
            let lastDx = 0, lastDy = 0, lastT = 0;
            let vx = 0, vy = 0;

            group.addEventListener('pointerdown', e => {
                if (!state.activeProfiles[i]) return;
                dragging = true;
                group.setPointerCapture(e.pointerId);
                startClientX = e.clientX;
                startClientY = e.clientY;
                lastDx = 0;
                lastDy = 0;
                lastT = performance.now();
                vx = 0;
                vy = 0;
                e.stopPropagation();
            });

            group.addEventListener('pointermove', e => {
                if (!dragging) return;
                const rect = svg.getBoundingClientRect();
                const scaleX = SCATTER.W / Math.max(1, rect.width);
                const scaleY = SCATTER.H / Math.max(1, rect.height);
                const rawDx = (e.clientX - startClientX) * scaleX;
                const rawDy = (e.clientY - startClientY) * scaleY;

                // Apply Apple Rubber-Band Resistance (constant = 0.55, dimension = 65 SVG units)
                const rbX = rubberband(rawDx, 65, 0.55);
                const rbY = rubberband(rawDy, 65, 0.55);

                const now = performance.now();
                const dt = Math.max(1, now - lastT) / 1000;
                vx = (rbX - lastDx) / dt;
                vy = (rbY - lastDy) / dt;
                lastDx = rbX;
                lastDy = rbY;
                lastT = now;

                const ns = chartSprings.scatterNodes[i];
                ns.pullX.setImmediate(rbX);
                ns.pullY.setImmediate(rbY);

                // Re-render position immediately (1:1 tracking with rubber-band curve)
                renderScatterNode(i);
            });

            const endDrag = e => {
                if (!dragging) return;
                dragging = false;
                try { group.releasePointerCapture(e.pointerId); } catch (_) {}

                const ns = chartSprings.scatterNodes[i];
                const updateDOM = () => renderScatterNode(i);

                // Spring back to true OSINT coordinate with velocity handoff (damping: 0.72, response: 0.38)
                ns.pullX.animateTo(0, { damping: 0.72, response: 0.38, initialVelocity: vx, onUpdate: updateDOM });
                ns.pullY.animateTo(0, { damping: 0.72, response: 0.38, initialVelocity: vy, onUpdate: updateDOM });
            };

            group.addEventListener('pointerup', endDrag);
            group.addEventListener('pointercancel', endDrag);
        });
    }

    function drawRadarAndDrivers() {
        const list = state.activeProfiles;
        const axes = [
            ['commentRatio', 'Comment Ratio'],
            ['shareAmp', 'Share Virality'],
            ['velocity', 'Velocity Score'],
            ['sentiment', 'Brand Love'],
            ['ugc', 'Creator UGC'],
            ['reach', 'Platform Reach']
        ];

        const M = chartMath();
        const W = 380, H = 260, cx = W / 2, cy = H / 2, R = 92;
        const pt = (i, v) => M.radarPoint(i, axes.length, v, cx, cy, R);

        const radarBox = document.getElementById('radarSvgBox');
        if (!radarBox.querySelector('svg')) {
            const rings = [25, 50, 75, 100];
            const grids = rings.map(lv => `<polygon points="${axes.map((_, i) => pt(i, lv).join(',')).join(' ')}" fill="none" stroke="var(--line)"/>`).join('');
            // Scale markers ride the vertical (first) axis.
            const scale = rings.map(lv => {
                const [sx, sy] = pt(0, lv);
                return `<text x="${sx + 4}" y="${sy + 10}" font-size="9" fill="var(--muted)">${lv}</text>`;
            }).join('');
            const spokes = axes.map((a, i) => {
                const [ex, ey] = pt(i, 100), [lx, ly] = M.radarPoint(i, axes.length, 100, cx, cy, R * 1.2);
                const dx = lx - cx;
                const anc = dx > R * 0.25 ? 'start' : dx < -R * 0.25 ? 'end' : 'middle';
                return `<line x1="${cx}" y1="${cy}" x2="${ex}" y2="${ey}" stroke="var(--line)"/><text x="${lx}" y="${ly + 4}" text-anchor="${anc}" font-size="12" font-weight="700" fill="var(--ink)">${a[1]}</text>`;
            }).join('');
            const polys = CHART_SLOTS.map(bIdx => `<polygon id="radarPoly_${bIdx}" points="" fill="var(--c${bIdx}-soft)" stroke="var(--c${bIdx})" stroke-width="2.2"/>`).join('');
            radarBox.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="250">${grids}${spokes}${polys}${scale}</svg>`;
        }
        document.getElementById('radarLegend').innerHTML =
            legendItems(list.slice(0, ANIMATED_CHARTS).map(e => [e.color, e.name]));

        const updateRadarPoly = (bIdx) => {
            const polyEl = document.getElementById(`radarPoly_${bIdx}`);
            const e = state.activeProfiles[bIdx];
            if (!e) {
                polyEl.setAttribute('points', '');
                return;
            }
            const pts = axes.map((_, axisIdx) => pt(axisIdx, chartSprings.radarValues[bIdx][axisIdx].value));
            polyEl.setAttribute('points', pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' '));
        };

        for (let bIdx = 0; bIdx < ANIMATED_CHARTS; bIdx++) {
            const e = list[bIdx];
            const polyEl = document.getElementById(`radarPoly_${bIdx}`);
            if (!e) {
                polyEl.style.display = 'none';
                continue;
            }
            polyEl.style.display = 'block';
            axes.forEach((a, axisIdx) => {
                chartSprings.radarValues[bIdx][axisIdx].animateTo(e[a[0]], {
                    damping: 0.88,
                    response: 0.36,
                    onUpdate: () => updateRadarPoly(bIdx)
                });
            });
        }

        // 5-Driver Bars with Interruptible Spring Widths
        const drivers = [
            ['speed', 'Speed & Convenience'],
            ['aesthetic', 'Aesthetic & Packaging'],
            ['value', 'Price-to-Value (Sulit)'],
            ['quality', 'Product / Taste Quality'],
            ['service', 'Community Experience']
        ];

        document.getElementById('driverBarsBox').innerHTML = drivers.map(([dk, dl]) => {
            const lead = M.rowLeader(list.map(e => ({ name: e.name, score: e.drivers[dk] })));
            const rows = list.map((e, i) => `
                <div class="drv-line">
                    <span class="drv-name" title="${esc(e.name)}" style="color:${e.color.text}">${esc(e.name)}</span>
                    <div class="drv-track"><div class="drv-fill" id="drvFill_${dk}_${i}" style="width:0%; background:${e.color.hex}"></div></div>
                    <span class="drv-val" id="drvVal_${dk}_${i}">${e.drivers[dk]}</span>
                </div>
            `).join('');
            return `<div class="drv-item"><div class="drv-head"><span>${dl}</span><span style="color:var(--muted); font-size:12px;">${esc(lead.label)}</span></div>${rows}</div>`;
        }).join('');

        drivers.forEach(([dk]) => {
            list.forEach((e, i) => {
                const key = `${dk}_${i}`;
                if (!chartSprings.driverValues[key]) {
                    chartSprings.driverValues[key] = new SpringValue(e.drivers[dk]);
                }
                const fillEl = document.getElementById(`drvFill_${dk}_${i}`);
                const valEl = document.getElementById(`drvVal_${dk}_${i}`);
                chartSprings.driverValues[key].animateTo(e.drivers[dk], {
                    damping: 0.92,
                    response: 0.35,
                    onUpdate: v => {
                        if (fillEl) fillEl.style.width = `${Math.max(0, Math.min(100, v)).toFixed(1)}%`;
                        if (valEl) valEl.textContent = String(Math.round(v));
                    }
                });
            });
        });

        const gap = M.biggestGap(list, drivers);
        const wins = M.driverWins(list, drivers);
        const winLine = wins.leader
            ? `<strong>${esc(wins.leader)}</strong> leads ${wins.count} of ${drivers.length} reasons to buy${wins.ties ? ` (${wins.ties} tied)` : ''}. `
            : `No one leads most reasons to buy${wins.ties ? ` (${wins.ties} tied)` : ''}. `;
        document.getElementById('radarTakeawayLine').innerHTML = gap.delta > 0 ? `
            <b class="k-tag">Reasons to buy</b>
            <span>${winLine}Widest gap: <strong>${esc(gap.leader)}</strong> leads ${esc(gap.trailer)} on <strong>${esc(gap.label)}</strong> by ${gap.delta} points (${gap.leadScore} vs ${gap.trailScore}).</span>
        ` : `
            <b class="k-tag">Dead even</b>
            <span>All five reasons to buy score the same for ${list.map(e => esc(e.name)).join(' and ')}.</span>
        `;
    }

    /* ==================== 8. DRAGGABLE & FLICKABLE SIDEBAR WITH RUBBER-BANDING + MOMENTUM ==================== */
    const sidebarEl = document.getElementById('sidebar');
    const sidebarHandle = document.getElementById('sidebarGrabHandle');
    const sidebarSpring = new SpringValue(268);
    let isSidebarCollapsed = false;

    function applySidebarWidth(w) {
        const clamped = Math.max(52, Math.min(330, w));
        sidebarEl.style.width = `${clamped.toFixed(1)}px`;
        const shouldCollapse = clamped < 136;
        if (shouldCollapse !== isSidebarCollapsed) {
            isSidebarCollapsed = shouldCollapse;
            sidebarEl.classList.toggle('collapsed', isSidebarCollapsed);
        }
    }

    function snapSidebarTo(open, initialVelocity = 0) {
        const target = open ? 268 : 64;
        sidebarSpring.animateTo(target, {
            damping: 0.82,
            response: 0.32,
            initialVelocity,
            onUpdate: applySidebarWidth,
            onComplete: () => {
                sidebarEl.style.width = `${target}px`;
                isSidebarCollapsed = !open;
                sidebarEl.classList.toggle('collapsed', !open);
            }
        });
    }

    (() => {
        let dragging = false;
        let startX = 0;
        let startWidth = 268;
        let lastX = 0;
        let lastTime = 0;
        let velocityX = 0;

        sidebarHandle.addEventListener('pointerdown', e => {
            dragging = true;
            sidebarEl.classList.add('is-dragging');
            sidebarHandle.setPointerCapture(e.pointerId);
            startX = e.clientX;
            startWidth = sidebarSpring.value;
            lastX = e.clientX;
            lastTime = performance.now();
            velocityX = 0;
            e.preventDefault();
        });

        sidebarHandle.addEventListener('pointermove', e => {
            if (!dragging) return;
            const now = performance.now();
            const dt = Math.max(1, now - lastTime);
            velocityX = ((e.clientX - lastX) / dt) * 1000; // px/s
            lastX = e.clientX;
            lastTime = now;

            const rawW = startWidth + (e.clientX - startX);
            let effectiveW = rawW;
            // Rubber-band resistance past open (268px) or collapsed (64px) limits
            if (rawW > 268) {
                effectiveW = 268 + rubberband(rawW - 268, 80, 0.55);
            } else if (rawW < 64) {
                effectiveW = 64 - rubberband(64 - rawW, 40, 0.55);
            }
            sidebarSpring.setImmediate(effectiveW);
            applySidebarWidth(effectiveW);
        });

        const finishSidebarDrag = e => {
            if (!dragging) return;
            dragging = false;
            sidebarEl.classList.remove('is-dragging');
            try { sidebarHandle.releasePointerCapture(e.pointerId); } catch (_) {}

            // Apple Momentum Projection: project where the sidebar would land at rest
            const projectedEnd = sidebarSpring.value + project(velocityX, 0.996);
            const open = projectedEnd > 166;
            snapSidebarTo(open, velocityX);
        };

        sidebarHandle.addEventListener('pointerup', finishSidebarDrag);
        sidebarHandle.addEventListener('pointercancel', finishSidebarDrag);
    })();

    /* ==================== 9. SPRING SEGMENTED CONTROLS & SCROLL-EDGE TOPBAR ==================== */
    const modeThumbSpring = new SpringValue(0);
    const sovThumbSpring = new SpringValue(0);

    // Dynamic Scroll-Edge Topbar Blur Listener
    const mainViewport = document.getElementById('mainViewport');
    const mainTopbar = document.getElementById('mainTopbar');
    mainViewport.addEventListener('scroll', () => {
        mainTopbar.classList.toggle('is-scrolled', mainViewport.scrollTop > 10);
    }, { passive: true });

    /* ==================== 10. INTERACTIVE CONTROLLERS ==================== */
    function updateHeroTransformOrigin(ev) {
        if (ev && typeof ev.clientX === 'number') {
            const ox = Math.round((ev.clientX / window.innerWidth) * 100);
            const oy = Math.round((ev.clientY / window.innerHeight) * 100);
            document.documentElement.style.setProperty('--hero-origin-x', `${ox}%`);
            document.documentElement.style.setProperty('--hero-origin-y', `${oy}%`);
        } else {
            document.documentElement.style.setProperty('--hero-origin-x', '50%');
            document.documentElement.style.setProperty('--hero-origin-y', '58%');
        }
    }

    window.enterWorkspace = function(targetView, ev) {
        updateHeroTransformOrigin(ev);
        const hero = document.getElementById('heroLanding');
        if (hero) hero.classList.add('is-hidden');
        const shell = document.getElementById('appShell');
        if (shell) shell.inert = false;
        if (targetView) switchView(targetView);
        if (targetView === 'compare') {
            setTimeout(() => {
                const inp = document.getElementById('compareInput');
                if (inp) inp.focus();
            }, 220);
        }
    };

    window.showHeroLanding = function(ev) {
        updateHeroTransformOrigin(ev);
        /* Going home from the phone drawer: close the drawer too, otherwise it
           stays open on top of the welcome page. */
        if (window.closeMobileSidebar) window.closeMobileSidebar();
        const hero = document.getElementById('heroLanding');
        if (hero) { hero.classList.remove('is-hidden'); hero.scrollTop = 0; }
        const shell = document.getElementById('appShell');
        if (shell) shell.inert = true;
    };

    window.switchView = function(view) {
        if (view !== 'settings') state.lastView = view;
        document.querySelectorAll('.view-page').forEach(p => p.classList.remove('active'));
        const el = document.getElementById('view-' + view);
        if (el) el.classList.add('active');

        document.querySelectorAll('.nav-item').forEach(b => {
            b.classList.toggle('active', b.dataset.nav === view);
        });

        const newChatBtn = document.getElementById('btnNewChat');
        if (newChatBtn) {
            newChatBtn.classList.toggle('active', view === 'compare');
        }
        mainViewport.scrollTop = 0;
        if (isMobileLayout()) setMobileSidebar(false);
    };

    /* ---- Phone layout: the sidebar is a drawer, not a squeezed rail ----
       On a phone a narrow 64px rail left too little room and clipped its own
       buttons, so the whole sidebar slides in over the page instead. Closing it
       hides it completely and leaves one small button in the top bar. */
    const MOBILE_MQ = window.matchMedia('(max-width: 768px)');
    function isMobileLayout() { return MOBILE_MQ.matches; }
    function drawerScrim() { return document.getElementById('sidebarScrim'); }

    function setMobileSidebar(open) {
        if (!isMobileLayout()) return;
        const on = !!open;
        sidebarEl.classList.toggle('is-drawer-open', on);
        sidebarEl.classList.remove('collapsed');
        sidebarEl.style.width = '';
        const scrim = drawerScrim();
        if (scrim) scrim.classList.toggle('is-open', on);
    }
    window.closeMobileSidebar = function() { setMobileSidebar(false); };

    window.toggleSidebar = function() {
        if (isMobileLayout()) {
            setMobileSidebar(!sidebarEl.classList.contains('is-drawer-open'));
            return;
        }
        snapSidebarTo(isSidebarCollapsed, 0);
    };

    /* Crossing the phone breakpoint (rotate, resize): drop the mode that no
       longer applies, so a phone drawer never leaves a desktop rail behind. */
    function syncSidebarLayout() {
        if (isMobileLayout()) {
            isSidebarCollapsed = false;
            setMobileSidebar(false);
        } else {
            sidebarEl.classList.remove('is-drawer-open');
            const scrim = drawerScrim();
            if (scrim) scrim.classList.remove('is-open');
            applySidebarWidth(sidebarSpring.value || 268);
        }
    }
    // The matrix picks its width per layout, so crossing the breakpoint redraws it.
    MOBILE_MQ.addEventListener?.('change', () => {
        if (state.activeProfiles?.length >= 2 && sectionOpen('resultsSectionMore')) drawSentimentScatter();
    });
    if (MOBILE_MQ.addEventListener) MOBILE_MQ.addEventListener('change', syncSidebarLayout);
    else if (MOBILE_MQ.addListener) MOBILE_MQ.addListener(syncSidebarLayout);

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && isMobileLayout() && sidebarEl.classList.contains('is-drawer-open')) setMobileSidebar(false);
    });

    window.startNewComparison = function() {
        researchRequest++;
        document.getElementById('guardrailCard').classList.remove('visible');
        switchView('compare');
        const inp = document.getElementById('compareInput');
        inp.value = '';
        inp.focus();
    };

    window.setCompareCategory = function(cat) {
        state.category = cat;
        document.getElementById('pillModeBrand').classList.toggle('active', cat === 'brand');
        document.getElementById('pillModeProduct').classList.toggle('active', cat === 'product');

        const thumb = document.getElementById('modeSegmentedThumb');
        modeThumbSpring.animateTo(cat === 'brand' ? 0 : 100, {
            damping: 1.0,
            response: 0.30,
            onUpdate: v => {
                if (thumb) thumb.style.transform = `translateX(${v}%)`;
            }
        });

        const inp = document.getElementById('compareInput');
        inp.placeholder = window.mqAccount?.() ? samplePrompt : cat === 'brand'
            ? 'Compare up to 4 brands, e.g. Jollibee vs McDo or KKOPI vs BigBrew vs JustCoffee...'
            : 'Compare up to 4 products, e.g. iPhone 16 Pro vs Galaxy S24 Ultra...';

        document.getElementById('guardrailCard').classList.remove('visible');
        renderCompareSuggestions();
    };

    const promptInput = document.getElementById('compareInput');
    /* The markup's placeholder promises research; this one is used whenever
       research is off or not open to the account. */
    const samplePrompt = 'Compare up to 4 brands or products, e.g. Jollibee vs McDo';
    /* What the server offers, including whether research is open to the account
       signed in right now. That last part changes with the session, so the
       answer is re-read whenever the signed-in account changes. */
    let sourceInfoRequest = null;
    function sourceInfo(refresh) {
        if (refresh || !sourceInfoRequest) sourceInfoRequest = window.WST.sourceInfo.info().catch(() => null);
        return sourceInfoRequest;
    }
    let researchRequest = 0;
    let pendingResearch = null;

    window.openSavedResearch = async function(runId) {
        const account = window.mqAccount?.();
        if (!account) return;
        const request = ++researchRequest;
        try {
            const { question, result } = await accountDoor().openResearch(runId);
            if (window.mqAccount() === account && request === researchRequest) {
                renderResearchAnswer(question, result);
            }
        } catch (error) {
            if (window.mqAccount() === account && request === researchRequest) {
                toast(error.data?.reason || 'Could not open saved research');
            }
        }
    };

    /* ===== AI USAGE: one shared /api/usage poll (every 10 s while the tab
       is visible) feeds the sidebar gauge, the prompt meter, the research
       quota line and Settings → Data. Measured numbers only come from here;
       the meter's token figure is a labelled estimate of the typed text. ===== */
    const usageMath = () => window.WSTDomain.usageMeter;
    const usageStorage = (() => {
        try { return window.localStorage; } catch (_) { return { getItem: () => null, setItem() {} }; }
    })();
    let usageUi = usageMath().loadUsageUi(usageStorage);
    const usageStore = {
        usage: null, research: null, ok: null, polling: false, inFlight: 0,
        seq: 0, pending: null, listeners: new Set(),
        emit() { this.listeners.forEach(fn => fn()); },
        /* A refresh asked for while one is on the way shares it. */
        refresh() {
            if (this.pending) return this.pending;
            const request = ++this.seq;
            this.pending = fetch('/api/usage', { credentials: 'same-origin', cache: 'no-store' })
                .then(res => { if (!res.ok) throw new Error('usage ' + res.status); return res.json(); })
                .then(body => {
                    if (request !== this.seq) return;
                    this.usage = body.usage || null;
                    this.research = body.research || null;
                    this.ok = true;
                })
                .catch(() => { if (request === this.seq) this.ok = false; })
                .finally(() => { this.pending = null; this.emit(); });
            return this.pending;
        },
        /* Marks a model request in flight (gauge dot pulses), then refreshes. */
        async during(promise) {
            this.inFlight++;
            this.emit();
            try { return await promise; } finally { this.inFlight--; this.refresh(); }
        }
    };
    let usagePollTimer = null;
    function setUsagePolling() {
        clearInterval(usagePollTimer);
        usagePollTimer = null;
        usageStore.polling = !document.hidden;
        if (usageStore.polling) {
            usageStore.refresh();
            usagePollTimer = setInterval(() => usageStore.refresh(), 10000);
        } else {
            usageStore.emit();
        }
    }
    document.addEventListener('visibilitychange', setUsagePolling);

    function setUsageUi(key, on) {
        usageUi = usageMath().saveUsageUi(usageStorage, { ...usageUi, [key]: on });
        paintPromptMeter();
        paintUsageGauge();
    }

    /* Prompt meter under the search bar */
    let questionMax = 2000; // replaced by /api/source questionMaxLength once it answers
    let researchOn = true;
    const promptRun = { phase: 'idle', started: 0, tick: null, back: null, text: '' };
    function paintPromptMeter() {
        const box = document.getElementById('promptMeter');
        const line = document.getElementById('researchPromptLimit');
        if (!box || !line) return;
        box.hidden = !usageUi.meter;
        line.hidden = usageUi.meter;
        if (!usageUi.meter) return;
        const U = usageMath();
        const n = promptInput.value.length;
        document.getElementById('promptMeterCount').textContent =
            `${n.toLocaleString('en-US')} / ${questionMax.toLocaleString('en-US')}`;
        document.getElementById('promptMeterFill').style.transform = `scaleX(${Math.min(1, n / questionMax)})`;
        box.classList.toggle('is-near', U.nearLimit(n, questionMax, usageUi.warn));
        const tokens = document.getElementById('promptMeterTokens');
        tokens.textContent = `≈ ${U.estimateTokens(promptInput.value).toLocaleString('en-US')} prompt tokens`;
        tokens.hidden = !researchOn;
        const u = usageStore.usage;
        const today = document.getElementById('promptMeterToday');
        today.textContent = u ? `Today ${u.total.toLocaleString('en-US')} tokens · ${u.calls.toLocaleString('en-US')} calls` : '';
        today.hidden = !researchOn || !u;
        box.dataset.phase = promptRun.phase;
        document.getElementById('promptMeterRun').textContent = promptRun.phase === 'idle' ? '' : promptRun.text;
    }
    promptInput.addEventListener('input', paintPromptMeter);

    /* The research call reports no progress events, so the running state is
       honest: "Researching…" and the elapsed time, nothing staged. */
    function startResearchRun() {
        clearTimeout(promptRun.back);
        clearInterval(promptRun.tick);
        const before = usageStore.usage ? usageStore.usage.total : null;
        const beforeDate = usageStore.usage?.date;
        promptRun.phase = 'running';
        promptRun.started = Date.now();
        const secs = () => Math.max(0, Math.round((Date.now() - promptRun.started) / 1000));
        const show = () => { promptRun.text = `Researching… ${secs()}s`; paintPromptMeter(); };
        show();
        promptRun.tick = setInterval(show, 1000);
        return {
            async finish(ok) {
                clearInterval(promptRun.tick);
                const took = secs();
                await usageStore.refresh();
                const u = usageStore.usage;
                // A delta only means something within the same UTC day.
                const used = u && before !== null && u.date === beforeDate && u.total >= before ? u.total - before : null;
                promptRun.phase = ok ? 'done' : 'failed';
                promptRun.text = (ok ? `Done in ${took}s` : `Stopped after ${took}s`)
                    + (used !== null ? ` · ${used.toLocaleString('en-US')} tokens` : '');
                paintPromptMeter();
                promptRun.back = setTimeout(() => { promptRun.phase = 'idle'; paintPromptMeter(); }, 6000);
            }
        };
    }

    /* Sidebar gauge above the account row */
    function paintUsageGauge() {
        const gauge = document.getElementById('usageGauge');
        if (!gauge) return;
        const u = usageStore.usage;
        gauge.hidden = !usageUi.gauge || !u;
        if (gauge.hidden) return;
        document.getElementById('usageGaugeTokens').textContent = u.total.toLocaleString('en-US');
        document.getElementById('usageGaugeCalls').textContent = `tokens · ${u.calls.toLocaleString('en-US')} ${u.calls === 1 ? 'call' : 'calls'}`;
        document.getElementById('usageGaugeDot').classList.toggle('is-live', usageStore.inFlight > 0);
        const calls = Array.isArray(u.callHours) ? u.callHours : [];
        const max = Math.max(1, ...calls);
        const nowHour = new Date().getUTCHours();
        const spark = document.getElementById('usageGaugeSpark');
        spark.hidden = !calls.length;
        spark.innerHTML = calls.map((v, h) => `<i class="${!v ? 'is-zero' : h === nowHour ? 'is-now' : ''}" style="transform:scaleY(${v ? Math.max(0.12, v / max) : 0.12})"></i>`).join('');
        gauge.title = `${u.total.toLocaleString('en-US')} tokens and ${u.calls.toLocaleString('en-US')} model calls today (UTC). Open usage settings.`;
    }

    usageStore.listeners.add(paintUsageGauge);
    usageStore.listeners.add(paintPromptMeter);
    usageStore.listeners.add(() => {
        const line = document.getElementById('researchQuota');
        line.textContent = window.WST.domain.limitNotice.questionsUsedText(window.mqAccount?.() ? usageStore.research : null);
        line.hidden = !line.textContent;
    });

    async function updatePromptOffer(refresh) {
        const pending = sourceInfo(refresh);
        const info = await pending;
        /* Signing out and in quickly starts a newer read; the older answer must
           not paint over it. */
        if (pending !== sourceInfoRequest) return;
        /* An account outside the research pilot is not promised a research
           question it cannot ask; comparing is still offered. */
        const researchOff = Boolean(info?.researchRestricted) && info?.researchEligible === false;
        promptInput.placeholder = info?.questionAnswering && !researchOff && window.mqAccount?.()
            ? 'Ask a research question or compare brands or products…' : samplePrompt;
        refreshResearchQuota();
    }

    /* "3 of 5 questions used today" under the prompt, for signed-in accounts
       on a server with a daily limit. Hidden otherwise. Painted by the shared
       usage store's listener above, so it rides the same request. */
    function refreshResearchQuota() {
        return usageStore.refresh();
    }

    /* The limit pop-up: the daily account limit or the app-wide model quota. */
    function showLimitDialog(notice, suggestion) {
        const dialog = document.getElementById('limitDialog');
        document.getElementById('limitDialogHeading').textContent = notice.heading;
        document.getElementById('limitDialogText').textContent = notice.text;
        document.getElementById('limitDialogDemo').innerHTML = sampleComparisonButton(suggestion || 'Jollibee vs McDo', 'fix-chip');
        dialog.querySelector('#limitDialogDemo button')?.addEventListener('click', () => dialog.close());
        if (!dialog.open) dialog.showModal();
    }
    updatePromptOffer();
    setUsagePolling();

    window.executeComparison = function(queryStr, forcedMode) {
        researchRequest++;
        if (forcedMode) setCompareCategory(forcedMode);
        document.getElementById('compareInput').value = queryStr;
        paintPromptMeter();

        const card = document.getElementById('guardrailCard');
        const result = window.WST.compare.run(queryStr, state.category);

        if (result.kind === 'tooMany') {
            document.getElementById('guardrailHeading').textContent = `Too many to compare at once`;
            document.getElementById('guardrailText').textContent = `Compare up to ${result.max} ${state.category}s at a time, separated by "vs".`;
            document.getElementById('guardrailButtons').innerHTML = `
                <button type="button" class="fix-chip" onclick="executeComparison(${jsq(result.keep.join(' vs '))})">Compare ${esc(result.keep.join(' vs '))}</button>
            `;
            card.classList.add('visible');
            switchView('compare');
            return;
        }

        if (result.kind === 'needTwo') {
            document.getElementById('guardrailHeading').textContent = 'At least Two Equal Entities Required';
            document.getElementById('guardrailText').textContent = `Enter at least two competing ${state.category}s separated by "vs" (up to ${result.max}).`;
            document.getElementById('guardrailButtons').innerHTML = `
                <button type="button" class="fix-chip" onclick="executeComparison(${jsq(result.first + ' vs ' + result.rival)})">Compare ${esc(result.first)} vs ${esc(result.rival)}</button>
            `;
            card.classList.add('visible');
            switchView('compare');
            return;
        }

        /* A name the demo has no record for gets clearly labeled sample values. */
        if (result.kind === 'unknown') {
            const names = window.WST.domain.parsePromptEntities(queryStr);
            const profiles = window.WST.source.sampleProfiles(names, state.category);
            if (profiles.length >= 2 && new Set(profiles.map(p => p.type)).size === 1) {
                card.classList.remove('visible');
                openSampleDashboard(profiles);
                return;
            }
        }
        if (result.kind === 'unknown') {
            const unknown = result.unknown;
            const heading = unknown.length === 1
                ? `No data for "${unknown[0].name}"`
                : `No data for ${unknown.map(p => `"${p.name}"`).join(' or ')}`;
            document.getElementById('guardrailHeading').textContent = heading;
            document.getElementById('guardrailText').textContent = `This demo only knows a fixed set of ${state.category}s, and it will not invent numbers for a name it has never seen. Compare one of these instead (up to ${result.max} at once):`;
            document.getElementById('guardrailButtons').innerHTML = result.suggestions.map(item => `
                <button type="button" class="fix-chip" onclick="executeComparison(${jsq(item.q)})">${esc(item.q)}</button>
            `).join('');
            card.classList.add('visible');
            switchView('compare');
            return;
        }

        if (result.kind === 'mixedKinds') {
            const brandItem = result.brandItem;
            const prodItem = result.prodItem;
            document.getElementById('guardrailHeading').textContent = `Not a fair comparison: "${brandItem.name}" is a brand, "${prodItem.name}" is one product`;
            document.getElementById('guardrailText').textContent = `A whole brand and a single product can't be compared fairly. Pick two of the same kind:`;
            document.getElementById('guardrailButtons').innerHTML = `
                <button type="button" class="fix-chip" onclick="executeComparison(${jsq(brandItem.name + ' vs ' + result.brandPeer)}, 'brand')">Brands: ${esc(brandItem.name)} vs ${esc(result.brandPeer)}</button>
                <button type="button" class="fix-chip" onclick="executeComparison(${jsq(result.skuPeer + ' vs ' + prodItem.name)}, 'product')">Products: ${esc(result.skuPeer)} vs ${esc(prodItem.name)}</button>
            `;
            card.classList.add('visible');
            switchView('compare');
            return;
        }

        card.classList.remove('visible');
        openSampleDashboard(result.profiles);
    };

    /* The sample dashboard for any set of profiles: same cards, same badge. */
    function openSampleDashboard(profiles) {
        state.activeQuery = profiles.map(p => p.name).join(' vs ').slice(0, 120);
        state.activeProfiles = profiles;

        if (!state.recentHistory.some(r => !r.runId && r.query.toLowerCase() === state.activeQuery.toLowerCase())) {
            state.recentHistory.unshift({ query: state.activeQuery, cat: profiles[0].type, pinned: false });
            renderSidebarRecents();
            rememberComparison(state.activeQuery, profiles[0].type);
        }

        switchView('results');
        renderVisualResults();
    }

    /* Demo mode: a prompt opens the sample dashboard only when every name it
       compares has a demo record. Anything else is for live research. */
    function dashboardQuery(question) {
        if (window.WST.compare.run(question, state.category).kind === 'ok') return question;
        const known = window.WST.source.findKnownNames(question);
        const joined = known.join(' vs ');
        return known.length >= 2 && window.WST.compare.run(joined, state.category).kind === 'ok' ? joined : null;
    }

    /* "Taco Bell vs Chipotle": short names joined by vs. Used only when live
       research cannot run, to fall back to values generated from the names. */
    function typedMatchup(question) {
        const names = window.WST.domain.parsePromptEntities(question);
        return /\b(?:vs|versus)\b/i.test(question) && names.length >= 2
            && names.every(name => name.split(/\s+/).length <= 4 && !/[?]/.test(name));
    }

    /* A sample matchup to offer next to a question: the names it mentions, or
       one known name against its usual rival. Never the question itself. */
    function sampleSuggestion(question) {
        const routed = dashboardQuery(question);
        if (routed) return routed;
        const known = window.WST.source.findKnownNames(question);
        if (known.length !== 1) return null;
        const peer = window.WST.source.getProfiles(known, state.category)[0]?.peer;
        return peer ? `${known[0]} vs ${peer}` : null;
    }

    function sampleComparisonButton(query, className) {
        return query ? `<button type="button" class="${className}" onclick="executeComparison(${jsq(query)})">Open sample comparison: ${esc(query)}</button>` : '';
    }

    document.getElementById('compareForm').addEventListener('submit', async e => {
        e.preventDefault();
        const question = promptInput.value;
        const account = window.mqAccount?.();
        const card = document.getElementById('guardrailCard');
        const showPromptMessage = (heading, message) => {
            document.getElementById('guardrailHeading').textContent = heading;
            document.getElementById('guardrailText').textContent = message;
            document.getElementById('guardrailButtons').replaceChildren();
            card.classList.add('visible');
            switchView('compare');
        };
        if (!question.trim()) {
            showPromptMessage('Enter a prompt', 'Type or paste a question, then select Submit.');
            return;
        }
        /* A matchup of demo brands ("Jollibee vs McDo") opens demo mode right
           away. Anything else goes to live research, and a question is never
           charted as if the whole sentence were a brand name. */
        const routed = dashboardQuery(question);
        if (routed && !window.WST.domain.looksLikeQuestion(question)) {
            executeComparison(routed);
            return;
        }
        const info = await sourceInfo();
        if (window.mqAccount() !== account) return;
        const researchUsable = info?.questionAnswering && info.researchEligible !== false;
        // Guests only ever see predefined demo data, never values generated from a name.
        if (account && !researchUsable && !window.WST.domain.looksLikeQuestion(question) && typedMatchup(question)) {
            executeComparison(question);
            return;
        }
        const suggestion = sampleSuggestion(question);
        const offerSample = () => {
            document.getElementById('guardrailButtons').innerHTML = sampleComparisonButton(suggestion, 'fix-chip');
        };
        const offerSignUp = () => {
            document.getElementById('guardrailButtons').innerHTML = `
                <button type="button" class="fix-chip" onclick="mqOpenAuth('signup')">Sign up</button>
                <button type="button" class="fix-chip" onclick="mqOpenAuth('signin')">Sign in</button>
                ${sampleComparisonButton(suggestion, 'fix-chip')}`;
        };
        if (!info) {
            showPromptMessage('Research unavailable', 'The server could not be reached, so this question cannot be researched right now. Try again shortly.');
            offerSample();
            return;
        }
        if (!info.questionAnswering) {
            showPromptMessage('Research is off in this version',
                'This reads as a question, and answering questions from sources is turned off here. Sample comparisons of named brands or products still work, for example "Jollibee vs McDo".');
            offerSample();
            return;
        }
        if (!account) {
            showPromptMessage('Sign up for live research',
                'Live research is for signed-in accounts, so each account can track its own usage. As a guest you can open the demo use cases.');
            offerSignUp();
            return;
        }
        if (info.researchEligible === false) {
            showPromptMessage('Research is not available for this account',
                'Research is limited to pilot accounts right now. Sample comparisons and your saved research still work.');
            offerSample();
            return;
        }
        const button = e.target.querySelector('[type="submit"]');
        if (button.disabled) return;
        const category = state.category;
        if (pendingResearch?.account !== account || pendingResearch?.question !== question
            || pendingResearch?.category !== category) {
            pendingResearch = { account, question, category, id: globalThis.crypto?.randomUUID?.() };
        }
        const pending = pendingResearch;
        const request = ++researchRequest;
        button.disabled = true;
        document.getElementById('guardrailHeading').textContent = 'Researching';
        document.getElementById('guardrailText').textContent = 'Searching sources and preparing a cited answer…';
        document.getElementById('guardrailButtons').replaceChildren();
        card.classList.add('visible');
        const run = startResearchRun();
        let runOk = false;
        try {
            const answer = await usageStore.during(window.WST.sourceInfo.askQuestion(question, category, pending.id));
            runOk = true;
            refreshResearchQuota();
            if (pendingResearch === pending && !answer.historyUnavailable) pendingResearch = null;
            if (answer.runId && window.mqAccount() === account) window.mqLoadHistory();
            if (window.mqAccount() === account && request === researchRequest) {
                card.classList.remove('visible');
                renderResearchAnswer(question, answer);
                if (answer.historyUnavailable) toast('Research completed. History was unavailable.');
            }
        } catch (error) {
            if (error.status && error.status !== 429 && pendingResearch === pending) pendingResearch = null;
            refreshResearchQuota();
            if (window.mqAccount() === account && request === researchRequest) {
                const notice = window.WST.domain.limitNotice.limitNotice(error.data, error.retryAfter);
                if (notice) {
                    card.classList.remove('visible');
                    showLimitDialog(notice, suggestion);
                    return;
                }
                const heading = error.status === 413 ? 'Question too long'
                    : error.status === 401 ? 'Sign in to use research'
                        : error.status === 403 ? 'Research is not available for this account'
                            : 'Research unavailable';
                /* A refused account may have just left the pilot list, so what
                   the page offers is brought back in line with the server. */
                if (error.status === 403) updatePromptOffer(true);
                const message = error.data?.reason || 'Could not reach research. Try again shortly.';
                showPromptMessage(heading, message);
                if (error.data?.signInRequired) offerSignUp(); else offerSample();
            }
        } finally {
            button.disabled = false;
            run.finish(runOk);
        }
    });

    promptInput.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing) return;
        event.preventDefault();
        promptInput.form.requestSubmit();
    });

    let sampleIdx = 0;
    window.cycleSamplePrompt = function() {
        const list = MATCHUP_SUGGESTIONS[state.category];
        const pick = list[sampleIdx % list.length];
        sampleIdx++;
        document.getElementById('compareInput').value = pick.q;
        paintPromptMeter();
        document.getElementById('compareInput').focus();
    };

    window.filterPulseCat = function(cat) {
        state.pulseCat = cat;
        syncPulseControls();
        renderPulseFeed();
    };

    /* Platform filter: a small "Select platforms" panel with Cancel / Okay */
    function setPlatPopover(open, returnFocus) {
        const pop = document.getElementById('platPop');
        const trigger = document.getElementById('platTrigger');
        if (!pop || !trigger) return;
        if (open) {
            pop.querySelectorAll('input[type="checkbox"]').forEach(c => { c.checked = state.pulsePlats.includes(c.value); });
        }
        pop.hidden = !open;
        trigger.setAttribute('aria-expanded', String(open));
        if (open) {
            const first = pop.querySelector('input[type="checkbox"]');
            if (first) first.focus();
        } else if (returnFocus) {
            trigger.focus();
        }
    }

    window.togglePlatPopover = function() {
        const pop = document.getElementById('platPop');
        setPlatPopover(pop.hidden, true);
    };

    window.cancelPlatPopover = function() { setPlatPopover(false, true); };

    window.applyPlatPopover = function() {
        const pop = document.getElementById('platPop');
        state.pulsePlats = [...pop.querySelectorAll('input[type="checkbox"]:checked')].map(c => c.value);
        syncPulseControls();
        renderPulseFeed();
        setPlatPopover(false, true);
    };

    window.searchPulse = function(value) {
        state.pulseQuery = String(value || '');
        renderPulseFeed();
    };

    window.setPulseSort = function(value) {
        state.pulseSort = value;
        renderPulseFeed();
    };

    window.resetPulseFilters = function() {
        state.pulseQuery = '';
        state.pulseCat = 'all';
        state.pulsePlats = [];
        syncPulseControls();
        renderPulseFeed();
    };

    /* Is this chart section open on screen right now? */
    function sectionOpen(id) {
        const box = document.getElementById(id);
        return !!box && !box.hidden;
    }

    /* Show / hide chart sections so the verdict card comes first */
    window.toggleResultsSection = function(which, btn) {
        const map = {
            more: { id: 'resultsSectionMore', label: 'More detail', hideLabel: 'Hide more detail', note: 'three charts, six things measured, 5 reasons people buy', redraw: () => { drawSovVisual(); drawSentimentScatter(); drawRadarAndDrivers(); } }
        };
        const cfg = map[which];
        if (!cfg) return;
        const box = document.getElementById(cfg.id);
        if (!box) return;

        const willShow = box.hidden;
        box.hidden = !willShow;
        if (btn) {
            btn.innerHTML = willShow
                ? `${cfg.hideLabel} <small>(${cfg.note})</small>`
                : `${cfg.label} <small>(${cfg.note})</small>`;
            btn.setAttribute('aria-expanded', String(willShow));
        }
        // Charts need a visible box to size themselves, so redraw once it is on screen
        if (willShow && state.activeProfiles && state.activeProfiles.length >= 2) {
            requestAnimationFrame(() => cfg.redraw());
        }
    };

    window.switchSovMode = function(mode) {
        state.sovMode = mode;
        document.getElementById('btnSovMentions').classList.toggle('active', mode === 'mentions');
        document.getElementById('btnSovEngage').classList.toggle('active', mode === 'engagement');

        const sovThumb = document.getElementById('sovSegmentedThumb');
        sovThumbSpring.animateTo(mode === 'mentions' ? 0 : 100, {
            damping: 1.0,
            response: 0.30,
            onUpdate: v => {
                if (sovThumb) sovThumb.style.transform = `translateX(${v}%)`;
            }
        });

        drawSovVisual();
    };

    window.toggleTheme = function() {
        const root = document.documentElement;
        const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', next);
        toast(`Switched to ${next === 'dark' ? 'Botanical Dark' : 'Botanical Light'} theme`);
        const settingsPage = document.getElementById('view-settings');
        if (settingsPage && settingsPage.classList.contains('active')) renderSettings();
    };

    window.bookmarkCurrentComparison = function() {
        if (!state.activeProfiles || state.activeProfiles.length < 2) return;
        const q = state.activeQuery;
        if (isBookmarked()) {
            state.bookmarks = state.bookmarks.filter(b => b.query.toLowerCase() !== q.toLowerCase());
            toast(`Bookmark removed for "${q}"`);
        } else {
            state.bookmarks.push({ query: q, cat: state.activeProfiles[0].type });
            toast(`Bookmarked "${q}" for this visit`);
        }
        updateBookmarkBtn();
    };

    window.downloadNormalizedCSV = function() {
        if (!state.activeProfiles || state.activeProfiles.length < 2) return;
        /* Column names use the units the report shows. Text cells are quoted, and
           a leading = + - @ is neutralised so a typed name cannot run as a formula. */
        const cell = v => typeof v === 'number' ? String(v)
            : `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
        const rows = [['Entity', 'Category', 'Data', 'Posts_30d', 'Share_Of_Posts_Pct', 'Estimated_Reactions_30d', 'Net_Sentiment_-100_to_100',
            'Comment_Ratio_0_100', 'Velocity_Score_0_100', 'Speed_Convenience', 'Aesthetic_Packaging', 'Price_Value', 'Product_Taste_Quality', 'Community_Experience']];
        const shares = window.WSTDomain.rankShares(state.activeProfiles).shares;
        state.activeProfiles.forEach((e, i) => rows.push([e.name, e.type, e.generated ? 'Sample (generated from name)' : 'Sample (illustrative)',
            e.mentions, shares[i].pct, e.weightedEngage, e.sentiment, e.commentRatio, e.velocity,
            e.drivers.speed, e.drivers.aesthetic, e.drivers.value, e.drivers.quality, e.drivers.service]));
        const blob = new Blob([rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `Marqueuette_${state.activeQuery.replace(/\s+/g, '_')}.csv`;
        a.click();
        toast('Exported the 30-day sample data as a CSV file');
    };

    /* Export the report as a PDF (or an image via the browser's print dialog).
       Only the sections already open on screen go on the paper: a collapsed
       section stays collapsed, so the export matches what the user is seeing.
       Charts are redrawn first, because a canvas only sizes itself while visible. */
    window.exportPitchReport = function() {
        if (!state.activeProfiles || state.activeProfiles.length < 2) {
            toast('Run a comparison first, then export the report');
            return;
        }

        // Charts only draw correctly while visible, so only touch open sections
        const drawn = () => {
            if (sectionOpen('resultsSectionMore')) { drawSovVisual(); drawSentimentScatter(); drawRadarAndDrivers(); }
        };

        const printedFrom = document.title;

        const restore = () => {
            document.body.classList.remove('print-report');
            document.title = printedFrom;
            // Put the charts back the way they were, once the paper is gone
            drawn();
        };

        drawn();

        document.title = `Marqueuette \u2014 ${state.activeQuery}`;
        document.body.classList.add('print-report');

        window.removeEventListener('afterprint', restore);
        window.addEventListener('afterprint', restore);

        // Let the charts finish their first frame, then print
        setTimeout(() => {
            window.print();
            toast('Choose "Save as PDF" to keep the report as a PDF file');
            // Some browsers skip afterprint, so restoring after a delay keeps them right
            setTimeout(restore, 800);
        }, 380);
    };

    const tip = document.getElementById('chartTooltip');
    window.showTip = function(e, txt) {
        tip.textContent = txt;
        tip.style.opacity = '1';
        tip.style.left = (e.clientX + 12) + 'px';
        tip.style.top = (e.clientY - 28) + 'px';
    };
    window.hideTip = function() { tip.style.opacity = '0'; };

    let toastTimer = null;
    function toast(msg) {
        const el = document.getElementById('toastBanner');
        document.getElementById('toastMsg').textContent = msg;
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
    }

    /* ==================== 11. SETTINGS: PROFILE · PREFERENCES · DATA · ACCOUNT ==================== */
    const SET_ICONS = {
        user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
        sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
        db: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
        shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'
    };
    const setIcon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${SET_ICONS[k]}</svg>`;
    const SET_TABS = [
        ['Your account', [['Profile', 'user'], ['Preferences', 'sliders']]],
        ['Workspace', [['Data', 'db'], ['Account', 'shield']]]
    ];
    const settingsRoot = document.getElementById('settingsRoot');

    const profileName = p => `${p.first} ${p.last}`.trim();
    const profileInitial = p => ((p.first || p.last || 'G').charAt(0) || 'G').toUpperCase();
    const avatarHTML = (p, cls) => `<span class="${cls}" aria-hidden="true">${p.img ? `<img alt="" src="${attr(p.img)}">` : esc(profileInitial(p))}</span>`;
    const catLabel = c => (c === 'product' ? 'Products' : 'Brands');
    const currentTheme = () => (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');

    /* The sidebar account chip always shows the saved profile. When someone is
       signed in with a local account, their account name wins over the default
       "Guest" placeholder, so the name they signed up with is what they see. */
    function accountName() {
        const u = window.mqAccount && window.mqAccount();
        if (!u) return '';
        return u.name || u.email || '';
    }

    /* The signed-in account is the source of truth for the profile fields; the
       visit profile only overrides it once the person actually saved a name in
       Settings. Before any save, an account holder sees their own name; anyone
       browsing without an account keeps the "Guest" name. */
    /* A guest has no account on the server, so their name and picture are kept
       on this device. Without this, a reload or a sign-out wiped them back to
       "Guest" even though Settings said "Profile saved". */
    const GUEST_PROFILE_KEY = 'marqueuette_guest_profile';
    const EMPTY_PROFILE = { first: 'Guest', last: '', email: '', img: '' };
    function guestProfile() {
        try {
            const g = JSON.parse(localStorage.getItem(GUEST_PROFILE_KEY) || 'null');
            if (!g || typeof g !== 'object') return { ...EMPTY_PROFILE };
            return {
                first: (typeof g.first === 'string' && g.first) ? g.first : 'Guest',
                last: typeof g.last === 'string' ? g.last : '',
                email: typeof g.email === 'string' ? g.email : '',
                img: typeof g.img === 'string' ? g.img : ''
            };
        } catch (_) {
            return { ...EMPTY_PROFILE };
        }
    }
    function keepGuestProfile(p) {
        try {
            localStorage.setItem(GUEST_PROFILE_KEY, JSON.stringify({
                first: p.first || '', last: p.last || '', email: p.email || '', img: p.img || ''
            }));
        } catch (_) {}
    }
    function dropGuestProfile() {
        try { localStorage.removeItem(GUEST_PROFILE_KEY); } catch (_) {}
    }

    function profileFields() {
        const p = state.profile;
        const u = (window.mqAccount && window.mqAccount()) || null;
        if (!u) return guestProfile();
        if (state.profileSet) {
            return { first: p.first, last: p.last, email: p.email || u.email, img: p.img };
        }
        if (u.first || u.last || u.img) {
            return { first: u.first || '', last: u.last || '', email: u.email || '', img: u.img || '' };
        }
        const parts = String(u.name || '').trim().split(/\s+/);
        return {
            first: parts[0] || '',
            last: parts.slice(1).join(' '),
            email: u.email || '',
            img: ''
        };
    }

    function paintProfile() {
        const p = profileFields();
        const badge = document.querySelector('.user-mini .avatar-badge');
        const name = document.querySelector('.user-mini .user-meta strong');
        const label = profileName(p) || accountName();
        if (badge) {
            badge.innerHTML = p.img
                ? `<img alt="" src="${attr(p.img)}">`
                : esc((label || 'G').charAt(0).toUpperCase());
        }
        if (name) name.textContent = label || 'Guest';
        paintWelcome();
    }

    /* The pill above "Where should we start?". Only a signed-in account sees it,
       with their own first and last name, so it follows whatever they saved in
       Settings. A guest sees nothing there. */
    function paintWelcome() {
        const pill = document.getElementById('welcomePill');
        if (!pill) return;
        const u = window.mqAccount && window.mqAccount();
        if (!u) {
            pill.hidden = true;
            return;
        }
        const p = profileFields();
        const full = profileName(p) || accountName();
        const text = document.getElementById('welcomePillText');
        if (text) text.textContent = full ? `Welcome back, ${full}` : 'Welcome back';
        pill.hidden = false;
    }
    window.paintAccount = paintProfile;
    /* Signing out drops the visit profile, so the next person sees Guest. */
    window.mqResetProfile = function() {
        state.profile = { first: 'Guest', last: '', email: '', img: '' };
        state.profileSet = false;
        dropGuestProfile();
        paintProfile();
    };

    function listHTML(items, emptyText) {
        if (!items.length) return `<p class="stg-empty">${emptyText}</p>`;
        return `<ul class="stg-list">${items.map(it => `
            <li><button type="button" class="stg-list-btn" data-act="open-cmp" data-q="${attr(it.query)}" data-cat="${attr(it.cat)}" data-run="${attr(it.runId || '')}">
                <span>${esc(it.query)}</span><small>${it.runId ? 'Research' : catLabel(it.cat)}</small>
            </button>${it.runId ? `<button type="button" class="btn-res" data-act="remove-research"
                data-run="${attr(it.runId)}" aria-label="Remove saved research: ${attr(it.query)}">Remove</button>` : ''}</li>`).join('')}</ul>`;
    }

    /* ---------------------------- password --------------------------------- */
    /* Turns any chosen picture into a small square JPEG under about 100 KB,
       so it fits in the account save and loads fast in the sidebar. */
    function shrinkImage(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('read'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('decode'));
                img.onload = () => {
                    try {
                        const side = 320;
                        const canvas = document.createElement('canvas');
                        canvas.width = side;
                        canvas.height = side;
                        const ctx = canvas.getContext('2d');
                        /* Centre-crop to a square first, so a tall photo is not
                           squeezed out of shape. */
                        const s = Math.min(img.width, img.height);
                        ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, side, side);
                        resolve(canvas.toDataURL('image/jpeg', 0.85));
                    } catch (_) {
                        reject(new Error('draw'));
                    }
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }
    /* Only a real account has a password to change; a guest has no account at
       all, so the section tells them how to get one instead of failing. */
    function pwAccount() {
        return (window.mqAccount && window.mqAccount()) || null;
    }

    function pwNote() {
        if (!pwAccount()) return 'Sign in with your own account to set a password.';
        if (state.pwOpen) return 'Type your current password, then the new one. At least 8 characters.';
        return 'Change the password you sign in with.';
    }

    function pwButton() {
        if (!pwAccount()) return '';
        if (state.pwOpen) return '';
        return '<button type="button" class="btn-res" data-act="pw-open">Change password</button>';
    }

    /* The eye button switches a password box between hidden and visible text. */
    const PW_EYE_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
    const PW_EYE_SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 20 20 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

    function pwEye(id) {
        return `<span class="stg-pw-wrap">
                    <input class="stg-input" id="${id}" type="password" autocomplete="new-password" placeholder="At least 8 characters">
                    <button type="button" class="stg-eye" data-act="pw-eye" data-eye="${id}" aria-label="Show password" aria-pressed="false">${PW_EYE_OPEN}</button>
                </span>`;
    }

    function togglePwEye(btn) {
        const input = document.getElementById(btn.dataset.eye);
        if (!input) return;
        const shown = input.type === 'text';
        input.type = shown ? 'password' : 'text';
        btn.innerHTML = shown ? PW_EYE_OPEN : PW_EYE_SHUT;
        btn.setAttribute('aria-pressed', String(!shown));
        btn.setAttribute('aria-label', shown ? 'Show password' : 'Hide password');
        btn.title = shown ? 'Show password' : 'Hide password';
        input.focus();
    }

    function pwMatchHint() {
        const nw = document.getElementById('stgPwNew');
        const cf = document.getElementById('stgPwConfirm');
        const hint = document.getElementById('stgPwConfirmHint');
        if (!nw || !cf || !hint) return;
        if (!cf.value) { hint.textContent = ''; hint.className = 'stg-hint'; return; }
        const same = nw.value === cf.value;
        hint.textContent = same ? 'Both passwords match.' : 'These passwords do not match yet.';
        hint.className = 'stg-hint ' + (same ? 'is-good' : 'is-bad');
    }

    function pwForm() {
        return `
            <div class="stg-sec stg-pw">
                <label class="stg-field">Current password
                    <span class="stg-pw-wrap">
                        <input class="stg-input" id="stgPwCurrent" type="password" autocomplete="current-password" placeholder="Your password now">
                        <button type="button" class="stg-eye" data-act="pw-eye" data-eye="stgPwCurrent" aria-label="Show password" aria-pressed="false">${PW_EYE_OPEN}</button>
                    </span>
                </label>
                <label class="stg-field">New password
                    ${pwEye('stgPwNew')}
                </label>
                <label class="stg-field">Confirm new password
                    <span class="stg-pw-wrap">
                        <input class="stg-input" id="stgPwConfirm" type="password" autocomplete="new-password" placeholder="Type the new password again">
                        <button type="button" class="stg-eye" data-act="pw-eye" data-eye="stgPwConfirm" aria-label="Show password" aria-pressed="false">${PW_EYE_OPEN}</button>
                    </span>
                </label>
                <div class="stg-hint" id="stgPwConfirmHint"></div>
                <div class="stg-err" id="stgPwErr" role="alert"></div>
                <div class="stg-row">
                    <button type="button" class="btn-res primary" data-act="pw-save">Save password</button>
                    <button type="button" class="btn-res" data-act="pw-cancel">Cancel</button>
                </div>
            </div>`;
    }

    function pwError(msg) {
        const el = document.getElementById('stgPwErr');
        if (el) el.textContent = msg || '';
    }

    async function savePassword(t) {
        const cur = document.getElementById('stgPwCurrent');
        const nw = document.getElementById('stgPwNew');
        const cf = document.getElementById('stgPwConfirm');
        if (!cur || !nw || !cf) return;
        const currentPassword = cur.value;
        const newPassword = nw.value;
        if (newPassword.length < 8) { pwError('Use at least 8 characters for your new password.'); return; }
        if (newPassword !== cf.value) {
            pwError(cf.value ? 'The two new passwords do not match.' : 'Type the new password again to confirm it.');
            cf.focus();
            return;
        }
        t.disabled = true;
        pwError('');
        try {
            await accountDoor().changePassword(currentPassword, newPassword);
            state.pwOpen = false;
            renderSettings();
            toast('Password changed');
        } catch (err) {
            const reason = (err && (err.message || (err.data && err.data.reason))) || '';
            if (reason && reason !== 'Request failed') { pwError(reason); return; }
            pwError('Cannot reach the server. Start it with npm start and try again.');
        } finally {
            t.disabled = false;
        }
    }

    /* A guest has no account, so their name, email and picture cannot be
       changed. Fields show as plain read-only values. */
    function isGuest() {
        return !(window.mqAccount && window.mqAccount());
    }

    function profileBody() {
        const p = profileFields();
        const d = state.settingsDraft || (state.settingsDraft = { first: p.first, last: p.last, email: p.email, img: p.img });
        const guest = isGuest();
        return `
            <div class="stg-sec">
                <div class="stg-pic">
                    ${avatarHTML(d, 'stg-av stg-av--lg')}
                    <div>
                        <b>Profile picture</b>
                        <div class="stg-row">
                            <button type="button" class="btn-res primary" data-act="upload" ${guest ? 'disabled' : ''}>Upload image</button>
                            <button type="button" class="btn-res" data-act="rm-img" ${(!guest && d.img) ? '' : 'disabled'}>Remove</button>
                        </div>
                        <div class="stg-note">${guest
                            ? 'Sign in to add a profile picture.'
                            : 'PNG, JPEG or GIF under 10 MB. Kept with your account when you press Save.'}</div>
                        <div class="stg-err" id="stgUploadErr" role="alert"></div>
                    </div>
                    <input type="file" id="stgFile" accept="image/png,image/jpeg,image/gif" hidden>
                </div>
                <div class="stg-two">
                    <label class="stg-field">First name<input class="stg-input" id="stgFirst" value="${attr(d.first)}" maxlength="40" ${guest ? 'readonly disabled' : ''}></label>
                    <label class="stg-field">Last name<input class="stg-input" id="stgLast" value="${attr(d.last)}" maxlength="40" ${guest ? 'readonly disabled' : ''}></label>
                </div>
                <label class="stg-field">Email
                    <input class="stg-input${guest ? ' is-locked' : ''}" id="stgEmail" type="email" value="${attr(d.email)}" placeholder="you@example.com" readonly ${guest ? 'disabled tabindex="-1"' : ''}>
                </label>
                <div class="stg-note">${guest
                    ? 'You are browsing as a guest. Sign in to edit your name, email and picture.'
                    : 'Shown in this workspace only.'}</div>
            </div>
            <div class="stg-sec stg-sec--row">
                <div><h3>Password</h3><div class="stg-note">${pwNote()}</div></div>
                ${pwButton()}
            </div>
            ${state.pwOpen ? pwForm() : ''}
            <div class="stg-foot">
                <span class="stg-err" id="stgFormErr" role="alert"></span>
                <button type="button" class="btn-res" data-act="cancel">${guest ? 'Close' : 'Cancel'}</button>
                ${guest
                    ? '<button type="button" class="btn-res primary" data-act="signin">Sign in</button>'
                    : '<button type="button" class="btn-res primary" data-act="save">Save</button>'}
            </div>`;
    }

    function preferencesBody() {
        const mode = currentTheme();
        const platOpts = [['all', 'All platforms'], ['tiktok', 'TikTok'], ['instagram', 'Instagram'], ['facebook', 'Facebook']];
        return `
            <div class="stg-sec">
                <h3>Appearance</h3>
                <div class="stg-seg" role="group" aria-label="Color mode">
                    ${['dark', 'light'].map(m => `<button type="button" class="f-pill ${mode === m ? 'active' : ''}" aria-pressed="${mode === m}" data-act="theme" data-val="${m}">${m === 'dark' ? 'Dark' : 'Light'} mode</button>`).join('')}
                </div>
                <h3 style="margin-top:22px">Defaults</h3>
                <label class="stg-field">Comparison type
                    <select class="stg-input stg-select" id="stgCmp">
                        <option value="brand" ${state.category === 'brand' ? 'selected' : ''}>Brands</option>
                        <option value="product" ${state.category === 'product' ? 'selected' : ''}>Products</option>
                    </select>
                </label>
                <label class="stg-field">Trending platform
                    <select class="stg-input stg-select" id="stgPlat">
                        ${platOpts.map(([v, l]) => `<option value="${v}" ${state.prefs.platform === v ? 'selected' : ''}>${l}</option>`).join('')}
                    </select>
                </label>
            </div>`;
    }

    function dataBody() {
        const nb = state.bookmarks.length;
        const nr = state.recentHistory.length;
        return `
            <div class="stg-sec">
                <div class="stg-sec-head">
                    <div><h3 class="ai-usage-h">AI usage today <span class="live-pill" id="aiUsageLive" hidden>Live</span></h3><div class="stg-note">Groq tokens used by research for this account (UTC day). Updates every 10 seconds while open. Counts reset when the server restarts.</div></div>
                </div>
                <div id="aiUsageBox" aria-live="polite"><p class="stg-note">Loading…</p></div>
                ${usageSwitchesHTML()}
            </div>
            <div class="stg-sec">
                <div class="stg-sec-head">
                    <div><h3>Bookmarks</h3><div class="stg-note">${nb} saved in this visit</div></div>
                    <button type="button" class="btn-res" data-act="clear-bm" ${nb ? '' : 'disabled'}>Clear bookmarks</button>
                </div>
                ${listHTML(state.bookmarks, 'No bookmarks yet. Use Bookmark on a result to save it here.')}
            </div>
            <div class="stg-sec">
                <div class="stg-sec-head">
                    <div><h3>Recent comparisons</h3><div class="stg-note">${nr} in this visit</div></div>
                    <button type="button" class="btn-res" data-act="clear-recent" ${nr ? '' : 'disabled'}>Clear recent</button>
                </div>
                ${listHTML(state.recentHistory, 'Nothing yet. Run a comparison to see it here.')}
            </div>
            <div class="stg-sec">
                <div class="stg-sec-head">
                    <div><h3>Your data</h3><div class="stg-note">Copy your profile, preferences, bookmarks and recents, or clear the saved lists. Clearing keeps your profile and preferences.</div></div>
                </div>
                <div class="stg-row">
                    <button type="button" class="btn-res" data-act="copy">Copy my data</button>
                    ${state.settingsConfirm === 'cd'
                        ? `<button type="button" class="btn-res danger" data-act="cd-yes">Yes, clear data</button><button type="button" class="btn-res" data-act="cd-no">Keep data</button>`
                        : `<button type="button" class="btn-res danger" data-act="cd" ${nb || nr ? '' : 'disabled'}>Clear data</button>`}
                </div>
            </div>`;
    }

    function accountBody() {
        return `
            <div class="stg-sec">
                <h3>Deactivate account</h3>
                <p class="stg-note">Signs you out of this profile and clears your name, email and picture. Your preferences and bookmarks stay for this visit.</p>
                <div class="stg-row">
                    ${state.settingsConfirm === 'da'
                        ? `<button type="button" class="btn-res danger" data-act="da-yes">Yes, deactivate</button><button type="button" class="btn-res" data-act="da-no">Keep account</button>`
                        : `<button type="button" class="btn-res" data-act="da">Deactivate account</button>`}
                </div>
            </div>
            <div class="stg-sec">
                <h3>Delete account and data</h3>
                <p class="stg-note">Removes your profile, preferences, bookmarks and recent comparisons from this visit. Type DELETE to confirm.</p>
                <div class="stg-row">
                    <input class="stg-input stg-input--pill" id="stgDel" aria-label="Type DELETE to confirm" autocomplete="off" placeholder="DELETE">
                    <button type="button" class="btn-res danger" id="stgDelBtn" data-act="del-all" disabled>Delete everything</button>
                </div>
            </div>`;
    }

    function renderSettings() {
        if (!settingsRoot) return;
        const tab = state.settingsTab;
        const body = tab === 'Profile' ? profileBody()
            : tab === 'Preferences' ? preferencesBody()
            : tab === 'Data' ? dataBody()
            : accountBody();
        settingsRoot.innerHTML = `
            <div class="stg-card">
                <nav class="stg-nav" aria-label="Settings">
                    <div class="stg-who">${avatarHTML(profileFields(), 'stg-av')}<b>${esc(profileName(profileFields()) || 'Guest')}</b></div>
                    ${SET_TABS.map(([group, items]) => `<small>${group}</small>${items.map(([k, ic]) =>
                        `<button type="button" data-act="tab" data-tab="${k}" aria-current="${tab === k}">${setIcon(ic)}${k}</button>`).join('')}`).join('')}
                </nav>
                <section class="stg-panel">
                    <div class="stg-head">
                        <button type="button" class="btn-res" data-act="back">&larr; Back</button>
                        <h1>${tab}</h1>
                        <button type="button" class="btn-res" data-act="close" aria-label="Close settings">&times;</button>
                    </div>
                    ${body}
                </section>
            </div>`;
        if (state.pwOpen) pwMatchHint();
        watchAiUsage(tab === 'Data');
    }

    /* Live token monitor: paints from the shared usage store while the Data
       tab is on screen; the store's 10-second poll keeps it current. */
    let aiUsageOn = false;
    function watchAiUsage(on) {
        aiUsageOn = on;
        if (on) { paintAiUsageBox(); usageStore.refresh(); }
    }
    function paintAiUsageBox() {
        const box = document.getElementById('aiUsageBox');
        if (!aiUsageOn || !box || !box.isConnected) return;
        const live = document.getElementById('aiUsageLive');
        if (live) {
            live.hidden = usageStore.ok === null;
            const on = usageStore.polling && usageStore.ok !== false;
            live.classList.toggle('is-on', on);
            live.textContent = usageStore.ok === false ? 'Offline' : usageStore.polling ? 'Live' : 'Paused';
        }
        if (usageStore.ok === null) return;
        if (usageStore.ok === false && !usageStore.usage) {
            box.innerHTML = '<p class="stg-note">Could not load usage right now.</p>';
            return;
        }
        const questions = window.WST.domain.limitNotice.questionsUsedText(usageStore.research);
        box.innerHTML = (questions ? `<p class="stg-note"><b>${esc(questions)}</b> (your account, research questions)</p>` : '')
            + (usageStore.usage ? aiUsageHTML(usageStore.usage) : '<p class="stg-note">Usage is not tracked on this server.</p>');
    }
    usageStore.listeners.add(paintAiUsageBox);

    const USAGE_SWITCHES = [
        ['meter', 'Live meter under the search bar', 'Character count, estimated prompt tokens and run status while research works'],
        ['gauge', 'Usage gauge in the sidebar', "Today's tokens and calls above your name, with a live dot while a query runs"],
        ['warn', 'Warn near the character limit', 'The meter turns amber past 1,800 of 2,000 characters']
    ];
    function usageSwitchesHTML() {
        return `<div class="sw-list">${USAGE_SWITCHES.map(([key, title, desc]) => `
            <div class="sw-row">
                <label class="sw-text" for="sw-${key}"><b id="sw-${key}-t">${title}</b><span id="sw-${key}-d">${desc}</span></label>
                <button type="button" class="ios-switch" id="sw-${key}" role="switch" aria-checked="${usageUi[key]}"
                    aria-labelledby="sw-${key}-t" aria-describedby="sw-${key}-d" data-act="usage-ui" data-key="${key}"><i></i></button>
            </div>`).join('')}</div>`;
    }

    function aiUsageHTML(u) {
        const calls = Array.isArray(u.callHours) ? u.callHours : Array(24).fill(0);
        const max = Math.max(0, ...calls);
        const busiest = calls.indexOf(max);
        const nowHour = new Date().getUTCHours();
        const hh = h => String(h).padStart(2, '0') + ':00';
        const level = window.WSTDomain.usageMeter.heatLevel;
        const cells = calls.map((v, h) => `<i class="hg-cell hg-l${level(v, max)}${h === nowHour ? ' is-now' : ''}"
            title="${hh(h)} UTC · ${v.toLocaleString('en-US')} ${v === 1 ? 'call' : 'calls'} · ${(u.hours?.[h] || 0).toLocaleString('en-US')} tokens"></i>`);
        return `
            <div class="stg-row" style="gap:24px;flex-wrap:wrap">
                <div><b style="font-size:22px">${u.total.toLocaleString()}</b><div class="stg-note">tokens today</div></div>
                <div><b style="font-size:22px">${u.calls.toLocaleString()}</b><div class="stg-note">model calls</div></div>
                <div><b style="font-size:22px">${u.failed.toLocaleString()}</b><div class="stg-note">failed or limited</div></div>
            </div>
            ${u.dailyLimit ? `
            <div style="margin:14px 0 6px">
                <div class="stg-note" style="display:flex;justify-content:space-between;gap:12px">
                    <span><b>${u.remaining.toLocaleString()}</b> of ${u.dailyLimit.toLocaleString()} tokens left today (all accounts on this key)</span>
                    <span>${Math.round(u.keyTotal / u.dailyLimit * 100)}% used</span>
                </div>
                <div role="meter" aria-label="Daily Groq tokens used" aria-valuemin="0" aria-valuemax="${u.dailyLimit}" aria-valuenow="${u.keyTotal}"
                    style="height:10px;border-radius:999px;background:var(--line);overflow:hidden;margin-top:6px">
                    <div style="height:100%;width:${Math.min(100, u.keyTotal / u.dailyLimit * 100)}%;background:${u.remaining / u.dailyLimit < 0.15 ? 'var(--c2)' : 'var(--c0)'}"></div>
                </div>
            </div>` : ''}
            <div class="heat-grid" role="img" aria-label="Model calls per hour today, UTC. ${u.calls.toLocaleString('en-US')} ${u.calls === 1 ? 'call' : 'calls'}${max ? `, busiest hour ${hh(busiest)}` : ''}.">
                <div class="hg-row">${cells.slice(0, 12).join('')}</div>
                <span class="hg-label">00:00</span>
                <div class="hg-row">${cells.slice(12).join('')}</div>
                <span class="hg-label">12:00 UTC</span>
            </div>
            <div class="hg-legend" aria-hidden="true">Less ${[0, 1, 2, 3, 4].map(l => `<i class="hg-cell hg-l${l}"></i>`).join('')} More</div>`;
    }

    window.openSettings = function(tab) {
        state.settingsTab = tab || 'Profile';
        state.settingsDraft = null;
        state.settingsConfirm = null;
        renderSettings();
        switchView('settings');
    };

    function closeSettings() {
        state.settingsDraft = null;
        state.settingsConfirm = null;
        switchView(state.lastView || 'compare');
    }

    function syncDraft() {
        const d = state.settingsDraft;
        if (!d) return;
        const val = id => { const el = document.getElementById(id); return el ? el.value : null; };
        if (val('stgFirst') !== null) d.first = val('stgFirst');
        if (val('stgLast') !== null) d.last = val('stgLast');
        if (val('stgEmail') !== null) d.email = val('stgEmail');
    }

    function exportData() {
        const p = profileFields();
        return {
            profile: { first: p.first, last: p.last, email: p.email },
            preferences: { comparisonType: state.category, trendingPlatform: state.prefs.platform, theme: currentTheme(), usageUi: { ...usageUi } },
            bookmarks: state.bookmarks.map(b => b.query),
            recent: state.recentHistory.map(r => r.query)
        };
    }

    /* Plain readable text of what "Copy my data" puts on the clipboard */
    function exportText() {
        const p = profileFields();
        const d = exportData();
        const name = [p.first, p.last].filter(Boolean).join(' ') || 'Guest';
        const lines = [];
        lines.push('MY DATA');
        lines.push('=======');
        lines.push('');
        lines.push('PROFILE');
        lines.push('Name: ' + name);
        lines.push('Email: ' + (p.email || 'Not set'));
        lines.push('');
        lines.push('PREFERENCES');
        lines.push('Comparison type: ' + (d.preferences.comparisonType === 'product' ? 'Products' : 'Brands'));
        const platNames = { all: 'All platforms', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };
        lines.push('Trending platform: ' + (platNames[d.preferences.trendingPlatform] || d.preferences.trendingPlatform));
        lines.push('Color mode: ' + (d.preferences.theme === 'light' ? 'Light' : 'Dark'));
        USAGE_SWITCHES.forEach(([key, title]) => lines.push(title + ': ' + (d.preferences.usageUi[key] ? 'On' : 'Off')));
        lines.push('');
        lines.push('BOOKMARKS (' + d.bookmarks.length + ')');
        if (d.bookmarks.length) d.bookmarks.forEach((q, i) => lines.push((i + 1) + '. ' + q));
        else lines.push('None');
        lines.push('');
        lines.push('RECENT COMPARISONS (' + d.recent.length + ')');
        if (d.recent.length) d.recent.forEach((q, i) => lines.push((i + 1) + '. ' + q));
        else lines.push('None');
        return lines.join('\n');
    }

    /* Back to a clean first-visit state, then to the welcome page */
    function resetEverything(deleteAll) {
        state.profile = { first: 'Guest', last: '', email: '', img: '' };
        state.profileSet = false;
        dropGuestProfile();
        state.settingsDraft = null;
        state.pwOpen = false;
        state.settingsConfirm = null;
        if (deleteAll) {
            state.bookmarks = [];
            state.recentHistory = [];
            state.prefs = { platform: 'all' };
            usageUi = usageMath().saveUsageUi(usageStorage, usageMath().USAGE_UI_DEFAULTS);
            paintPromptMeter();
            paintUsageGauge();
            state.activeProfiles = [];
            state.activeQuery = '';
            document.documentElement.setAttribute('data-theme', 'dark');
            setCompareCategory('brand');
            renderSidebarRecents();
            resetPulseFilters();
            setResultsEmpty(true);
            updateBookmarkBtn();
        }
        paintProfile();
        state.settingsTab = 'Profile';
        switchView('compare');
        showHeroLanding();
        toast(deleteAll ? 'Account and data deleted' : 'Account deactivated');
    }

    if (settingsRoot) {
        settingsRoot.addEventListener('click', async e => {
            const t = e.target.closest('[data-act]');
            if (!t || t.disabled) return;
            const d = state.settingsDraft;

            switch (t.dataset.act) {
                case 'tab':
                    state.settingsTab = t.dataset.tab;
                    state.settingsDraft = null;
                    state.settingsConfirm = null;
                    state.pwOpen = false;
                    renderSettings();
                    break;
                case 'back':
                case 'close':
                    closeSettings();
                    break;
                case 'upload': {
                    /* A guest cannot upload a picture */
                    if (isGuest()) {
                        const err = document.getElementById('stgUploadErr');
                        if (err) err.textContent = 'Sign in to upload a profile picture.';
                        break;
                    }
                    const f = document.getElementById('stgFile');
                    if (f) f.click();
                    break;
                }
                case 'rm-img':
                    if (isGuest()) break;
                    syncDraft();
                    d.img = '';
                    renderSettings();
                    break;
                case 'cancel':
                    state.settingsDraft = null;
                    renderSettings();
                    break;
                case 'signin':
                    closeSettings();
                    if (window.mqOpenAuth) window.mqOpenAuth('signin');
                    break;
                case 'pw-open':
                    state.pwOpen = true;
                    renderSettings();
                    setTimeout(() => {
                        const f = document.getElementById('stgPwCurrent');
                        if (f) f.focus();
                    }, 30);
                    break;
                case 'pw-cancel':
                    state.pwOpen = false;
                    renderSettings();
                    break;
                case 'pw-eye':
                    togglePwEye(t);
                    break;
                case 'pw-save':
                    savePassword(t);
                    break;
                case 'save': {
                    if (isGuest()) {
                        const err = document.getElementById('stgFormErr');
                        if (err) err.textContent = 'Sign in to change your name, email or picture.';
                        break;
                    }
                    syncDraft();
                    const err = document.getElementById('stgFormErr');
                    if (!d.first.trim()) { err.textContent = 'Enter a first name.'; break; }
                    if (d.email.trim() && !/^\S+@\S+\.\S+$/.test(d.email.trim())) { err.textContent = 'Enter a valid email address.'; break; }
                    const saved = { first: d.first.trim(), last: d.last.trim(), email: d.email.trim(), img: d.img };
                    state.profile = saved;
                    state.profileSet = true;
                    state.settingsDraft = null;
                    const acct = window.mqAccount && window.mqAccount();
                    /* A guest keeps the saved name and picture on this device, so
                       it is still there after a reload or a sign-out. */
                    if (!acct) {
                        keepGuestProfile(saved);
                        paintProfile();
                        renderSettings();
                        toast('Profile saved on this device');
                        break;
                    }
                    paintProfile();
                    renderSettings();
                    /* A signed-in profile is kept with the account, so it comes
                       back after signing out and in again. */
                    t.disabled = true;
                    accountDoor().saveProfile({ first: saved.first, last: saved.last, img: saved.img })
                        .then(r => {
                            if (window.mqSetProfile && r && r.user) window.mqSetProfile(r.user);
                            paintProfile();
                            toast('Profile saved');
                        })
                        .catch(ex => {
                            const why = (ex && (ex.data && ex.data.reason || ex.message)) || '';
                            toast(why || 'Could not reach the server. Profile saved on this device only.');
                        })
                        .then(() => { t.disabled = false; renderSettings(); });
                    break;
                }
                case 'theme':
                    document.documentElement.setAttribute('data-theme', t.dataset.val);
                    toast(`Switched to ${t.dataset.val === 'dark' ? 'Botanical Dark' : 'Botanical Light'} theme`);
                    renderSettings();
                    break;
                case 'clear-bm':
                    state.bookmarks = [];
                    updateBookmarkBtn();
                    toast('Bookmarks cleared');
                    renderSettings();
                    break;
                case 'clear-recent':
                    try { if (!await window.mqClearServerHistory()) break; } catch { toast('Could not clear saved comparisons'); break; }
                    state.recentHistory = [];
                    renderSidebarRecents();
                    toast('Recent comparisons cleared');
                    renderSettings();
                    break;
                case 'copy': {
                    const text = exportText();
                    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject())
                        .then(() => toast('Data copied to clipboard'), () => toast('Copy blocked in this browser'));
                    break;
                }
                case 'cd':
                    state.settingsConfirm = 'cd';
                    renderSettings();
                    break;
                case 'cd-no':
                    state.settingsConfirm = null;
                    renderSettings();
                    break;
                case 'cd-yes':
                    try { if (!await window.mqClearServerHistory()) break; } catch { toast('Could not clear saved comparisons'); break; }
                    state.bookmarks = [];
                    state.recentHistory = [];
                    state.settingsConfirm = null;
                    updateBookmarkBtn();
                    renderSidebarRecents();
                    toast('Bookmarks and recent comparisons cleared');
                    renderSettings();
                    break;
                case 'open-cmp':
                    if (t.dataset.run) window.openSavedResearch(t.dataset.run);
                    else executeComparison(t.dataset.q, t.dataset.cat);
                    break;
                case 'remove-research': {
                    const account = window.mqAccount?.();
                    t.disabled = true;
                    try {
                        await accountDoor().removeResearch(t.dataset.run);
                        if (window.mqAccount() === account) {
                            await window.mqLoadHistory();
                            renderSettings();
                            toast('Saved research removed');
                        }
                    } catch (error) {
                        toast(error.data?.reason || 'Could not remove saved research');
                    } finally {
                        t.disabled = false;
                    }
                    break;
                }
                case 'usage-ui': {
                    const on = t.getAttribute('aria-checked') !== 'true';
                    t.setAttribute('aria-checked', String(on));
                    setUsageUi(t.dataset.key, on);
                    break;
                }
                case 'da':
                    state.settingsConfirm = 'da';
                    renderSettings();
                    break;
                case 'da-no':
                    state.settingsConfirm = null;
                    renderSettings();
                    break;
                case 'da-yes':
                    resetEverything(false);
                    break;
                case 'del-all':
                    resetEverything(true);
                    break;
            }
        });

        settingsRoot.addEventListener('change', e => {
            const el = e.target;
            if (el.id === 'stgCmp') {
                setCompareCategory(el.value);
                toast('Preference updated');
            } else if (el.id === 'stgPlat') {
                state.prefs.platform = el.value;
                state.pulsePlats = el.value === 'all' ? [] : [el.value];
                syncPulseControls();
                renderPulseFeed();
                toast('Preference updated');
            } else if (el.id === 'stgFile') {
                const f = el.files && el.files[0];
                const err = document.getElementById('stgUploadErr');
                if (!f) return;
                if (!/^image\/(png|jpeg|gif)$/.test(f.type)) { err.textContent = 'Choose a PNG, JPEG or GIF image.'; return; }
                if (f.size > 10 * 1048576) { err.textContent = 'That image is over 10 MB. Choose a smaller one.'; return; }
                if (err) err.textContent = '';
                /* A phone photo is many megapixels wide; the account keeps a
                   small square instead, so the save always fits. */
                shrinkImage(f)
                    .then(dataUrl => { syncDraft(); state.settingsDraft.img = dataUrl; renderSettings(); })
                    .catch(() => { err.textContent = 'That file could not be read. Try another image.'; });
            }
        });

        settingsRoot.addEventListener('input', e => {
            if (e.target.id === 'stgDel') {
                const btn = document.getElementById('stgDelBtn');
                if (btn) btn.disabled = e.target.value !== 'DELETE';
            }
            if (e.target.id === 'stgPwConfirm' || e.target.id === 'stgPwNew') pwMatchHint();
        });
    }

    // Initialize All Views
    renderCompareSuggestions();
    renderSidebarRecents();
    renderHomePulse();
    setResultsEmpty(true);   // no chart until the user runs a comparison

    /* Close the platform panel on outside click or Escape */
    const platWrap = document.getElementById('pulsePlatGroup');
    document.addEventListener('mousedown', e => {
        const pop = document.getElementById('platPop');
        if (pop && !pop.hidden && platWrap && !platWrap.contains(e.target)) setPlatPopover(false, false);
    });
    if (platWrap) {
        platWrap.addEventListener('keydown', e => {
            if (e.key === 'Escape') { e.stopPropagation(); setPlatPopover(false, true); }
        });
    }

    /* Tell the reader, honestly, whether these numbers are sample data. */
    sourceInfoRequest.then(info => {
        if (Number.isInteger(info?.questionMaxLength)) {
            document.getElementById('researchPromptLimit').textContent =
                `Research limit: ${info.questionMaxLength.toLocaleString('en-US')} characters.`;
            questionMax = info.questionMaxLength;
        }
        researchOn = Boolean(info?.questionAnswering);
        paintPromptMeter();
        document.querySelectorAll('.demo-badge').forEach(badge => {
            if (info && info.sample) {
                badge.textContent = 'Sample data';
                badge.title = 'Numbers on this screen are sample data for the demo, not measured';
            } else {
                badge.textContent = 'Live data';
                badge.title = 'Numbers on this screen come from a live source';
            }
        });
    }).catch(() => {});
})();
