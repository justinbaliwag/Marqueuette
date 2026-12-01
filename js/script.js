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
        { hex: '#7C5CFF', soft: '#EDE9FF', text: '#3B2A85' },
        { hex: '#E8A33D', soft: '#FDF2DF', text: '#7A5214' }
    ];
    const MAX_COMPARE = 5;      // how many entities can be compared at once
    const ANIMATED_CHARTS = 3;  // the spring-driven charts animate the top 3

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
    window.mqLoadHistory = function() {
        if (!window.mqAccount || !window.mqAccount()) return Promise.resolve(false);
        return accountDoor().history()
            .then(data => {
                if (!data || !data.signedIn) return false;
                const saved = (data.history || [])
                    .filter(item => item && item.query)
                    .map(item => ({ query: String(item.query), cat: item.cat === 'product' ? 'product' : 'brand', pinned: false }));
                state.recentHistory = saved;
                renderSidebarRecents();
                return saved.length > 0;
            })
            .catch(() => false);
    };

    /* Signing out, or clearing the list on purpose, also clears it on the server. */
    window.mqClearServerHistory = function() {
        if (!window.mqAccount || !window.mqAccount()) return;
        accountDoor().clearHistory();
    };

    /* Back to the visit list when the signed-in account leaves: the saved rows
       are gone from the screen, and the demo seeds come back. */
    window.mqResetHistory = function() {
        state.recentHistory = [];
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
            <button type="button" class="recent-chat-row" onclick="executeComparison(${jsq(item.query)}, ${jsq(item.cat)})">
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
        radarValues: [
            [new SpringValue(70), new SpringValue(70), new SpringValue(70), new SpringValue(70), new SpringValue(70), new SpringValue(70)],
            [new SpringValue(60), new SpringValue(60), new SpringValue(60), new SpringValue(60), new SpringValue(60), new SpringValue(60)],
            [new SpringValue(50), new SpringValue(50), new SpringValue(50), new SpringValue(50), new SpringValue(50), new SpringValue(50)]
        ],
        driverValues: {},
        scatterNodes: [
            { cx: new SpringValue(240), cy: new SpringValue(100), r: new SpringValue(20), pullX: new SpringValue(0), pullY: new SpringValue(0) },
            { cx: new SpringValue(240), cy: new SpringValue(100), r: new SpringValue(20), pullX: new SpringValue(0), pullY: new SpringValue(0) },
            { cx: new SpringValue(240), cy: new SpringValue(100), r: new SpringValue(20), pullX: new SpringValue(0), pullY: new SpringValue(0) }
        ]
    };

    /* Visual Results stays empty until the user actually runs a comparison. */
    function setResultsEmpty(empty) {
        const box = document.getElementById('resultsEmpty');
        const body = document.getElementById('resultsBody');
        if (box) box.hidden = !empty;
        if (body) body.hidden = empty;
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

    function renderVisualResults() {
        const list = state.activeProfiles;
        if (!list || list.length < 2) return;
        setResultsEmpty(false);
        updateBookmarkBtn();

        list.forEach((e, i) => {
            e.color = PALETTE[i];
            e.weightedEngage = Math.round(e.mentions * e.avgLikes * (0.09 + (e.commentRatio / 100) * 0.11));
        });

        const totMentions = list.reduce((s, e) => s + e.mentions, 0);
        document.getElementById('resMatchupTitle').textContent = list.map(e => e.name).join(' vs ');
        document.getElementById('resEntityBadge').textContent = `${list[0].type === 'product' ? 'Products (product vs product)' : 'Brands (brand vs brand)'} • ${list.length} compared • last 30 days`;
        document.getElementById('resLegendItems').innerHTML = list.map(e => `
            <div class="l-chip">
                <span class="l-dot" style="background:${e.color.hex}"></span>
                <span>${esc(e.name)}</span>
                <small>${e.mentions.toLocaleString()} posts &bull; ${Math.round(e.mentions / totMentions * 100)}% of the talk</small>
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

    /* ===== VERDICT: one plain answer built from the same numbers the charts use ===== */
    function buildVerdict() {
        const list = state.activeProfiles;
        if (!list || list.length < 2) return;

        const data = window.WST.domain.summarise(list);
        document.getElementById('verdictLine').textContent = data.sentence;
        const where = document.getElementById('verdictWhere');
        if (where) where.textContent = data.where || '';
        renderVerdictShares(data.ranked);

        document.getElementById('verdictFresh').textContent =
            `${data.total.toLocaleString()} public posts, last 30 days`;
    }

    /* Two entities keep one clean bar. Three or more get a bar each, so
       nobody is left out of the answer. */
    function renderVerdictShares(ranked) {
        const split = document.getElementById('verdictSplit');
        const rails = document.getElementById('verdictRails');
        const barA = document.getElementById('verdictBarA');
        if (!split || !rails || !barA) return;

        if (ranked.length <= 2) {
            split.hidden = false;
            rails.hidden = true;
            rails.innerHTML = '';
            barA.style.width = `${ranked[0].pct}%`;
            barA.style.background = ranked[0].e.color.hex;
            return;
        }

        split.hidden = true;
        rails.hidden = false;
        rails.innerHTML = ranked.map(r => `
            <div class="verdict-rail">
                <div class="verdict-rail-head">
                    <span style="color:${r.e.color.text}">${r.e.name}</span>
                    <span>${r.pct}%</span>
                </div>
                <div class="verdict-rail-track">
                    <span class="verdict-rail-fill" style="width:${r.pct}%; background:${r.e.color.hex}"></span>
                </div>
            </div>
        `).join('');
    }

    function drawSovVisual() {
        const list = state.activeProfiles;
        const isEng = state.sovMode === 'engagement';
        const val = e => isEng ? e.weightedEngage : e.mentions;
        const tot = list.reduce((s, e) => s + val(e), 0) || 1;

        const r = 44, c = 2 * Math.PI * r;
        const donutBox = document.getElementById('sovDonutBox');

        // Ensure SVG structure exists once for interruptible morphing
        if (!donutBox.querySelector('svg')) {
            donutBox.innerHTML = `
                <svg viewBox="0 0 120 120" width="128" height="128">
                    <g transform="rotate(-90 60 60)" id="sovRingsGroup">
                        <circle id="sovRing0" cx="60" cy="60" r="${r}" fill="none" stroke="var(--c0)" stroke-width="16"/>
                        <circle id="sovRing1" cx="60" cy="60" r="${r}" fill="none" stroke="var(--c1)" stroke-width="16"/>
                        <circle id="sovRing2" cx="60" cy="60" r="${r}" fill="none" stroke="var(--c2)" stroke-width="16"/>
                    </g>
                    <text id="sovCenterPct" x="60" y="57" text-anchor="middle" font-size="16" font-weight="800" fill="var(--ink)">50%</text>
                    <text id="sovCenterName" x="60" y="73" text-anchor="middle" font-size="12" font-weight="700" fill="var(--muted)">Brand</text>
                </svg>
            `;
        }

        const win = [...list].sort((a, b) => val(b) - val(a))[0];
        const winIdx = list.indexOf(win);
        const winPctTarget = Math.round(val(win) / tot * 100);
        document.getElementById('sovCenterName').textContent = win.name;

        const updateDonutDOM = () => {
            let off = 0;
            for (let i = 0; i < ANIMATED_CHARTS; i++) {
                const ring = document.getElementById('sovRing' + i);
                const e = list[i];
                const sharePct = Math.max(0, chartSprings.sovShares[i].value);
                const len = (sharePct / 100) * c;
                if (!e || sharePct <= 0.1) {
                    ring.setAttribute('stroke-dasharray', `0 ${c}`);
                } else {
                    ring.setAttribute('stroke', e.color.hex);
                    ring.setAttribute('stroke-dasharray', `${len} ${c}`);
                    ring.setAttribute('stroke-dashoffset', String(-off));
                    ring.onmousemove = ev => showTip(ev, `${e.name}: ${Math.round(sharePct)}% Share`);
                    ring.onmouseleave = hideTip;
                    off += len;
                }
            }
            const leadVal = Math.round(chartSprings.sovShares[winIdx] ? chartSprings.sovShares[winIdx].value : winPctTarget);
            document.getElementById('sovCenterPct').textContent = `${leadVal}%`;
        };

        for (let i = 0; i < ANIMATED_CHARTS; i++) {
            const targetPct = list[i] ? (val(list[i]) / tot) * 100 : 0;
            chartSprings.sovShares[i].animateTo(targetPct, {
                damping: 0.92,
                response: 0.36,
                onUpdate: updateDonutDOM
            });
        }

        renderExtraCompareBars();

        // Platform Split Bars with Spring Width Interpolation
        const plats = [['tiktok', 'TikTok'], ['instagram', 'Instagram'], ['facebook', 'Facebook']];
        const platBox = document.getElementById('sovPlatBarsBox');
        const segs = Math.max(3, list.length);
        if (platBox.querySelector('.p-track') && platBox.dataset.segs !== String(segs)) {
            platBox.innerHTML = '';
        }
        if (!platBox.querySelector('.p-track')) {
            platBox.dataset.segs = String(segs);
            chartSprings.platShares = {};
            plats.forEach(([pk]) => {
                chartSprings.platShares[pk] = Array.from({ length: segs }, () => new SpringValue(0));
            });
            platBox.innerHTML = plats.map(([pk, pl]) => `
                <div>
                    <div class="p-row-lbl"><span>${pl}</span></div>
                    <div class="p-track" id="platTrack_${pk}">
                        ${Array.from({ length: segs }, (_, i) => `<div class="p-seg" id="platSeg_${pk}_${i}" style="background:var(--c${Math.min(i, 2)})"></div>`).join('')}
                    </div>
                </div>
            `).join('');
        }

        plats.forEach(([pk]) => {
            const ptot = list.reduce((s, e) => s + val(e) * (e.platforms[pk] / 100), 0) || 1;
            for (let i = 0; i < segs; i++) {
                const targetSh = list[i] ? ((val(list[i]) * (list[i].platforms[pk] / 100)) / ptot) * 100 : 0;
                const segEl = document.getElementById(`platSeg_${pk}_${i}`);
                if (!segEl) continue;
                chartSprings.platShares[pk][i].animateTo(targetSh, {
                    damping: 0.94,
                    response: 0.36,
                    onUpdate: v => {
                        const clamped = Math.max(0, v);
                        segEl.style.width = `${clamped}%`;
                        segEl.textContent = clamped >= 18 ? `${Math.round(clamped)}%` : '';
                    }
                });
            }
        });

        document.getElementById('sovTakeawayLine').innerHTML = `
            <b class="k-tag">Most talked about</b>
            <span><strong>${win.name}</strong> takes <strong>${winPctTarget}%</strong> of all talk in the last 30 days (${isEng ? 'counting reactions' : 'counting posts'}).</span>
        `;
    }

    /* Bars for entities 4 and 5, which the 3-ring donut cannot show. */
    function renderExtraCompareBars() {
        const box = document.getElementById('extraCompareBars');
        if (!box) return;
        const list = state.activeProfiles;
        const rest = list.slice(ANIMATED_CHARTS);
        if (!rest.length) { box.hidden = true; box.innerHTML = ''; return; }

        const val = e => state.sovMode === 'engagement' ? e.weightedEngage : e.mentions;
        const tot = list.reduce((s, e) => s + val(e), 0) || 1;

        box.hidden = false;
        box.innerHTML = `
            <div class="xb-head">
                <strong style="font-size:13px;">Also compared</strong>
                <span class="xb-note">${state.sovMode === 'engagement' ? 'share of reactions' : 'share of posts'}</span>
            </div>
            ${rest.map(e => {
                const pct = Math.round((val(e) / tot) * 100);
                return `
                <div>
                    <div class="xb-head">
                        <span class="xb-name" style="color:${e.color.text}">${e.name}</span>
                        <span class="xb-pct">${pct}%</span>
                    </div>
                    <div class="xb-track"><div class="xb-fill" style="width:${pct}%; background:${e.color.hex}"></div></div>
                </div>`;
            }).join('')}
        `;
    }

    function drawSentimentScatter() {
        const list = state.activeProfiles.slice(0, ANIMATED_CHARTS);
        const W = 480, H = 210, L = 40, R = 20, T = 20, B = 30;
        const pw = W - L - R, ph = H - T - B;
        const x = s => L + (Math.max(10, Math.min(98, s)) / 100) * pw;
        const y = v => T + (1 - (Math.max(40, Math.min(98, v)) - 40) / 60) * ph;
        const maxM = Math.max(...list.map(e => e.mentions), 1);

        const mapBox = document.getElementById('sentimentMapBox');
        if (!mapBox.querySelector('svg')) {
            mapBox.innerHTML = `
                <svg id="scatterSvg" viewBox="0 0 ${W} ${H}" width="100%" height="100%">
                    <rect x="${L}" y="${T}" width="${pw}" height="${ph}" rx="8" fill="var(--surface)"/>
                    <line x1="${L + pw / 2}" y1="${T}" x2="${L + pw / 2}" y2="${T + ph}" stroke="var(--line)" stroke-dasharray="4 4"/>
                    <line x1="${L}" y1="${T + ph / 2}" x2="${L + pw}" y2="${T + ph / 2}" stroke="var(--line)" stroke-dasharray="4 4"/>
                    <text x="${L + 10}" y="${T + 16}" font-size="12" font-weight="700" fill="var(--muted)">TALKING A LOT, BUT MIXED</text>
                    <text x="${L + pw - 10}" y="${T + 16}" text-anchor="end" font-size="12" font-weight="700" fill="var(--ok)">LEADER (LOVED AND GROWING)</text>
                    <text x="${L + pw / 2}" y="${H - 6}" text-anchor="middle" font-size="12" font-weight="700" fill="var(--muted)">How positive the talk is &rarr;</text>
                    <g id="scatterNodesLayer">
                        ${[0, 1, 2].map(i => `
                            <g class="scatter-node-group" id="scatterNode_${i}" data-idx="${i}">
                                <line id="scatterTether_${i}" x1="0" y1="0" x2="0" y2="0" stroke="var(--line-bright)" stroke-width="1.5" stroke-dasharray="3 3" opacity="0"/>
                                <circle id="scatterCircle_${i}" cx="240" cy="100" r="0" fill="var(--c${i})" fill-opacity="0.90" stroke="var(--surface)" stroke-width="2.2"/>
                                <text id="scatterLabel_${i}" x="240" y="104" text-anchor="middle" fill="#05130E" font-size="12" font-weight="800"></text>
                            </g>
                        `).join('')}
                    </g>
                </svg>
            `;
            initScatterRubberBandDrag();
        }

        const renderNodeIndex = (i) => {
            const e = state.activeProfiles[i];
            const g = document.getElementById(`scatterNode_${i}`);
            const cEl = document.getElementById(`scatterCircle_${i}`);
            const tEl = document.getElementById(`scatterLabel_${i}`);
            const tether = document.getElementById(`scatterTether_${i}`);
            const ns = chartSprings.scatterNodes[i];

            if (!e) {
                g.style.display = 'none';
                return;
            }
            g.style.display = 'block';
            const anchorX = ns.cx.value;
            const anchorY = ns.cy.value;
            const px = anchorX + ns.pullX.value;
            const py = anchorY + ns.pullY.value;

            cEl.setAttribute('cx', px.toFixed(2));
            cEl.setAttribute('cy', py.toFixed(2));
            cEl.setAttribute('r', Math.max(0, ns.r.value).toFixed(2));
            cEl.setAttribute('fill', e.color.hex);

            tEl.setAttribute('x', px.toFixed(2));
            tEl.textContent = e.name;

            /* Shrink the label until it fits inside the bubble, so a long name
               never spills over the circle edge. */
            const bubbleR = Math.max(0, ns.r.value);
            const maxLabelW = bubbleR * 1.5;
            let labelSize = 12;
            tEl.setAttribute('font-size', labelSize.toFixed(1));
            let labelW = 0;
            try { labelW = tEl.getComputedTextLength(); } catch (_) { labelW = 0; }
            if (labelW > maxLabelW && labelW > 0) {
                labelSize = Math.max(6.5, labelSize * (maxLabelW / labelW));
                tEl.setAttribute('font-size', labelSize.toFixed(1));
                try { labelW = tEl.getComputedTextLength(); } catch (_) { labelW = 0; }
            }
            if (labelW > maxLabelW * 1.05 && e.name.length > 4) {
                let short = e.name;
                while (short.length > 4) {
                    short = short.slice(0, -1);
                    tEl.textContent = short + '…';
                    try { labelW = tEl.getComputedTextLength(); } catch (_) { labelW = maxLabelW; }
                    if (labelW <= maxLabelW * 1.05) break;
                }
            }
            tEl.setAttribute('font-size', labelSize.toFixed(1));
            tEl.setAttribute('y', (py + labelSize * 0.34).toFixed(2));

            const dist = Math.hypot(ns.pullX.value, ns.pullY.value);
            if (dist > 1.5) {
                tether.setAttribute('x1', anchorX.toFixed(2));
                tether.setAttribute('y1', anchorY.toFixed(2));
                tether.setAttribute('x2', px.toFixed(2));
                tether.setAttribute('y2', py.toFixed(2));
                tether.setAttribute('opacity', '0.85');
            } else {
                tether.setAttribute('opacity', '0');
            }

            g.onmousemove = ev => showTip(ev, `${e.name} • Sentiment: +${e.sentiment}% • Velocity: ${e.velocity}/100 (Drag bubble)`);
            g.onmouseleave = hideTip;
        };

        for (let i = 0; i < 3; i++) {
            const e = list[i];
            const ns = chartSprings.scatterNodes[i];
            if (!e) {
                ns.r.animateTo(0, { damping: 0.9, response: 0.3, onUpdate: () => renderNodeIndex(i) });
                continue;
            }
            const targetX = x(e.sentiment);
            const targetY = y(e.velocity);
            const targetR = 16 + 12 * Math.sqrt(e.mentions / maxM);

            ns.cx.animateTo(targetX, { damping: 0.86, response: 0.38, onUpdate: () => renderNodeIndex(i) });
            ns.cy.animateTo(targetY, { damping: 0.86, response: 0.38, onUpdate: () => renderNodeIndex(i) });
            ns.r.animateTo(targetR, { damping: 0.82, response: 0.36, onUpdate: () => renderNodeIndex(i) });
        }

        const bestS = [...list].sort((a, b) => b.sentiment - a.sentiment)[0];
        document.getElementById('mapTakeawayLine').innerHTML = `
            <b class="k-tag">How people feel</b>
            <span><strong>${bestS.name}</strong> has the friendliest talk: <strong>+${bestS.sentiment}%</strong> more positive than negative.</span>
        `;
    }

    /**
     * Direct Manipulation & Rubber-Banding on Sentiment Scatter Bubbles
     */
    function initScatterRubberBandDrag() {
        const svg = document.getElementById('scatterSvg');
        [0, 1, 2].forEach(i => {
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
                const scaleX = 480 / Math.max(1, rect.width);
                const scaleY = 210 / Math.max(1, rect.height);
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
                const cEl = document.getElementById(`scatterCircle_${i}`);
                const tEl = document.getElementById(`scatterLabel_${i}`);
                const tether = document.getElementById(`scatterTether_${i}`);
                const px = ns.cx.value + rbX;
                const py = ns.cy.value + rbY;
                cEl.setAttribute('cx', px.toFixed(2));
                cEl.setAttribute('cy', py.toFixed(2));
                tEl.setAttribute('x', px.toFixed(2));
                tEl.setAttribute('y', (py + 4).toFixed(2));
                tether.setAttribute('x1', ns.cx.value.toFixed(2));
                tether.setAttribute('y1', ns.cy.value.toFixed(2));
                tether.setAttribute('x2', px.toFixed(2));
                tether.setAttribute('y2', py.toFixed(2));
                tether.setAttribute('opacity', '0.85');
            });

            const endDrag = e => {
                if (!dragging) return;
                dragging = false;
                try { group.releasePointerCapture(e.pointerId); } catch (_) {}

                const ns = chartSprings.scatterNodes[i];
                const updateDOM = () => {
                    const cEl = document.getElementById(`scatterCircle_${i}`);
                    const tEl = document.getElementById(`scatterLabel_${i}`);
                    const tether = document.getElementById(`scatterTether_${i}`);
                    const px = ns.cx.value + ns.pullX.value;
                    const py = ns.cy.value + ns.pullY.value;
                    cEl.setAttribute('cx', px.toFixed(2));
                    cEl.setAttribute('cy', py.toFixed(2));
                    tEl.setAttribute('x', px.toFixed(2));
                    tEl.setAttribute('y', (py + 4).toFixed(2));
                    const dist = Math.hypot(ns.pullX.value, ns.pullY.value);
                    tether.setAttribute('x2', px.toFixed(2));
                    tether.setAttribute('y2', py.toFixed(2));
                    tether.setAttribute('opacity', dist > 1.2 ? '0.85' : '0');
                };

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
            ['velocity', '24h Velocity'],
            ['sentiment', 'Brand Love'],
            ['ugc', 'Creator UGC'],
            ['reach', 'Platform Reach']
        ];

        const W = 360, H = 222, cx = W / 2, cy = H / 2 + 2, R = 74;
        const ang = i => -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
        const pt = (i, v) => [cx + R * (v / 100) * Math.cos(ang(i)), cy + R * (v / 100) * Math.sin(ang(i))];

        const radarBox = document.getElementById('radarSvgBox');
        if (!radarBox.querySelector('svg')) {
            const grids = [35, 70, 100].map(lv => `<polygon points="${axes.map((_, i) => pt(i, lv).join(',')).join(' ')}" fill="none" stroke="var(--line)"/>`).join('');
            const spokes = axes.map((a, i) => {
                const [ex, ey] = pt(i, 100), [lx, ly] = pt(i, 122);
                const anc = Math.cos(ang(i)) > 0.25 ? 'start' : Math.cos(ang(i)) < -0.25 ? 'end' : 'middle';
                return `<line x1="${cx}" y1="${cy}" x2="${ex}" y2="${ey}" stroke="var(--line)"/><text x="${lx}" y="${ly + 4}" text-anchor="${anc}" font-size="12" font-weight="700" fill="var(--ink)">${a[1]}</text>`;
            }).join('');
            const polys = [0, 1, 2].map(bIdx => `<polygon id="radarPoly_${bIdx}" points="" fill="var(--c${bIdx}-soft)" stroke="var(--c${bIdx})" stroke-width="2.2"/>`).join('');
            radarBox.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="215">${grids}${spokes}${polys}</svg>`;
        }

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
            const top = [...list].sort((a, b) => b.drivers[dk] - a.drivers[dk])[0];
            const rows = list.map((e, i) => `
                <div class="drv-line">
                    <span class="drv-name" style="color:${e.color.text}">${e.name}</span>
                    <div class="drv-track"><div class="drv-fill" id="drvFill_${dk}_${i}" style="width:0%; background:${e.color.hex}"></div></div>
                    <span class="drv-val" id="drvVal_${dk}_${i}">${e.drivers[dk]}</span>
                </div>
            `).join('');
            return `<div class="drv-item"><div class="drv-head"><span>${dl}</span><span style="color:var(--muted); font-size:12px;">Lead: ${top.name}</span></div>${rows}</div>`;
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

        const depthWin = [...list].sort((a, b) => b.commentRatio - a.commentRatio)[0];
        document.getElementById('radarTakeawayLine').innerHTML = `
            <b class="k-tag">Most rounded support</b>
            <span><strong>${depthWin.name}</strong> has the liveliest community: people reply to it more than they just like it (${depthWin.commentRatio}/100 replies-to-likes).</span>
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
    if (MOBILE_MQ.addEventListener) MOBILE_MQ.addEventListener('change', syncSidebarLayout);
    else if (MOBILE_MQ.addListener) MOBILE_MQ.addListener(syncSidebarLayout);

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && isMobileLayout() && sidebarEl.classList.contains('is-drawer-open')) setMobileSidebar(false);
    });

    window.startNewComparison = function() {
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
        document.getElementById('scopeIndicatorChip').innerHTML = `${cat === 'brand' ? 'Brands' : 'Products'} 30d &#9662;`;

        const thumb = document.getElementById('modeSegmentedThumb');
        modeThumbSpring.animateTo(cat === 'brand' ? 0 : 100, {
            damping: 1.0,
            response: 0.30,
            onUpdate: v => {
                if (thumb) thumb.style.transform = `translateX(${v}%)`;
            }
        });

        const inp = document.getElementById('compareInput');
        inp.placeholder = cat === 'brand'
            ? 'Compare up to 5 brands, e.g. Jollibee vs McDo or KKOPI vs BigBrew vs JustCoffee...'
            : 'Compare up to 5 products, e.g. iPhone 16 Pro vs Galaxy S24 Ultra...';

        document.getElementById('guardrailCard').classList.remove('visible');
        renderCompareSuggestions();
    };

    window.executeComparison = function(queryStr, forcedMode) {
        if (forcedMode) setCompareCategory(forcedMode);
        document.getElementById('compareInput').value = queryStr;

        const card = document.getElementById('guardrailCard');
        const result = window.WST.compare.run(queryStr, state.category);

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

        /* A name this demo has no data for is refused, never filled with made-up numbers. */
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

        const profiles = result.profiles;
        card.classList.remove('visible');
        state.activeQuery = String(result.query).slice(0, 120);
        state.activeProfiles = profiles;

        if (!state.recentHistory.some(r => r.query.toLowerCase() === state.activeQuery.toLowerCase())) {
            state.recentHistory.unshift({ query: state.activeQuery, cat: profiles[0].type, pinned: false });
            renderSidebarRecents();
            rememberComparison(state.activeQuery, profiles[0].type);
        }

        switchView('results');
        renderVisualResults();
    };

    document.getElementById('compareForm').addEventListener('submit', e => {
        e.preventDefault();
        executeComparison(document.getElementById('compareInput').value);
    });

    let sampleIdx = 0;
    window.cycleSamplePrompt = function() {
        const list = MATCHUP_SUGGESTIONS[state.category];
        const pick = list[sampleIdx % list.length];
        sampleIdx++;
        document.getElementById('compareInput').value = pick.q;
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
        const rows = [['Entity', 'Category', 'Mentions_30d', 'Weighted_Engagement', 'Net_Sentiment', 'Comment_Ratio', 'Velocity_24h']];
        state.activeProfiles.forEach(e => rows.push([e.name, e.type, e.mentions, e.weightedEngage, e.sentiment, e.commentRatio, e.velocity]));
        const blob = new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `Marqueuette_${state.activeQuery.replace(/\s+/g, '_')}.csv`;
        a.click();
        toast('Exported the 30-day data as a CSV file');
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
            <li><button type="button" class="stg-list-btn" data-act="open-cmp" data-q="${attr(it.query)}" data-cat="${attr(it.cat)}">
                <span>${esc(it.query)}</span><small>${catLabel(it.cat)}</small>
            </button></li>`).join('')}</ul>`;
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
            preferences: { comparisonType: state.category, trendingPlatform: state.prefs.platform, theme: currentTheme() },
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
        settingsRoot.addEventListener('click', e => {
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
                    state.recentHistory = [];
                    renderSidebarRecents();
                    if (window.mqClearServerHistory) window.mqClearServerHistory();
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
                    state.bookmarks = [];
                    state.recentHistory = [];
                    if (window.mqClearServerHistory) window.mqClearServerHistory();
                    state.settingsConfirm = null;
                    updateBookmarkBtn();
                    renderSidebarRecents();
                    toast('Bookmarks and recent comparisons cleared');
                    renderSettings();
                    break;
                case 'open-cmp':
                    executeComparison(t.dataset.q, t.dataset.cat);
                    break;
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
    const srcInfo = window.WST && window.WST.sourceInfo;
    if (srcInfo) {
        srcInfo.info().then(info => {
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
    }
})();