/* ====================================================================
   APP WIRING (composition root)
   --------------------------------------------------------------------
   The only file that knows every piece: it picks the real auth router
   and the HTTP edge, then serves the page. Everything else stays
   unaware of Express.
   ==================================================================== */

const express = require('express');
const path = require('path');

const settings = require('../config/settings');
const { assertPort } = require('../ports/ports');
const { createStore } = require('../store');
const auth = require('../auth');
const routes = require('../edge/routes');
const { createGroq, logCall } = require('../adapters/groq');
const { createGemini, logCall: logGeminiCall } = require('../adapters/gemini');
const { createFailover } = require('../adapters/model-failover');
const { createTokenUsage } = require('../use-cases/token-usage');
const { searchWikipedia, loadWikipediaExtracts, resolveWikipediaArticles, loadWikipediaPageviews } = require('../adapters/wikipedia');
const { searchRecentNews } = require('../adapters/gdelt');
const { loadEntityFacts } = require('../adapters/wikidata');
const { searchDiscussions } = require('../adapters/hacker-news');
const { createQuestionAnswer } = require('../use-cases/answer-question');
const { createResearchAccess } = require('../use-cases/research-access');
const { createResearchLimit } = require('../use-cases/research-limit');
const { createAttentionComparison } = require('../use-cases/compare-attention');
const { createExplainDecision } = require('../use-cases/explain-decision');
const { createPostQueries } = require('../use-cases/post-queries');
/* Which store this deployment writes into is decided here, once, when the app
   is built — never by a file deciding for itself as it loads. */
function buildStore(databaseUrl) {
    return assertPort('PostStore', createStore({ databaseUrl }));
}
const store = buildStore(settings.databaseUrl);
const explainDecision = createExplainDecision({ findPosts: (query, limit) => store.findPosts(query, limit) });
/* Saved posts and their counts travel to the edge as a use case, so the edge
   itself never names a store. */
const postQueries = createPostQueries({ postStore: store });
/* The login router gets its account store from here too. createAuth hands
   back both the session service ("who is signed in?") and the HTTP router. */
const identity = auth.createAuth({
    accountStore: assertPort('AccountStore', require('../store/account-store').createAccountStore({
        databaseUrl: settings.databaseUrl,
        /* The driver is loaded only when there really is a database to talk to,
           so a fresh clone with no database needs no pg install here. */
        ...(settings.databaseUrl ? { Pool: require('pg').Pool } : {})
    }))
});
const authRouter = identity.router;
const sessions = identity.sessions;
const { loadUsageShare } = require('../adapters/statcounter');
/* One model call for every use case. With no Groq key this is undefined, so
   research simply stays off. */
const tokenUsage = createTokenUsage({ dailyLimit: settings.groq.dailyTokenLimit });
const groq = createGroq({ ...settings.groq, onCall(call) { logCall(call); tokenUsage.record(call); } });
const gemini = createGemini({ ...settings.gemini, onCall(call) { logGeminiCall(call); tokenUsage.record(call); } });
/* Groq first; on its 429 or 503 the same call is retried once on Gemini. */
const models = createFailover({
    primary: groq && { generate: groq, label: 'Groq · ' + settings.groq.model },
    backup: gemini && { generate: gemini, label: 'Gemini · ' + settings.gemini.model }
});
const generate = models.generate;
/* Each research answer records which model(s) wrote it. */
const withModels = answer => answer && (async question => {
    const { result, models: used } = await models.track(() => answer(question));
    return { ...result, models: used };
});
const compareAttention = createAttentionComparison({ resolveArticles: resolveWikipediaArticles, loadPageviews: loadWikipediaPageviews });

function createApp({
    /* Model calls are counted before the answer, so an empty or failed call
       still spends one of the day's questions. */
    answerQuestion = settings.questionAnsweringEnabled && generate
        ? withModels(createQuestionAnswer({ generate, search: searchWikipedia, loadExtracts: loadWikipediaExtracts, loadFacts: loadEntityFacts, searchNews: searchRecentNews, searchDiscussions, compareAttention, loadUsageShare })) : undefined,
    researchAccess = createResearchAccess(settings.researchAccountIds),
    usage = tokenUsage,
    /* One explain action for the whole app, built above from the store. */
    explain = explainDecision,
    researchLimit = createResearchLimit({
        limit: settings.researchDailyLimit, count: sessions.countResearchAttempts, add: sessions.addResearchAttempt
    })
} = {}) {
    const app = express();
    /* A plug that does not fit its port should stop the app now, with the
       missing method named, not on the first visitor's request. */
    if (settings.questionAnsweringEnabled && generate) assertPort('ModelGenerator', { generate });
    /* Hosted behind a proxy (Render, Heroku, any load balancer), the visitor's
       real address arrives in X-Forwarded-For. Trusting exactly one hop makes
       req.ip and req.secure correct there, so the rate limit is per visitor
       instead of per proxy. Local use is unaffected. */
    app.set('trust proxy', 1);
    /* No CORS on purpose: the page is served from this same address, so no
       other website can read these answers with the login cookie attached. */
    /* A profile picture travels as a data URL inside the JSON body, so the
       limit has to leave room for one. The /profile route still caps the
       picture itself at 2 MB. */
    app.use(express.json({ limit: '3mb' }));

    /* Safety headers on every answer: the page may only load itself and the
       things it needs, cannot be framed by another site, and browsers stop
       guessing what a file is. */
    app.use((req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'same-origin');
        res.setHeader('Content-Security-Policy', [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline'",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' https://fonts.gstatic.com",
            "img-src 'self' data:",
            "connect-src 'self'",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'"
        ].join('; '));
        next();
    });

    app.use('/api', routes.createRoutes(sessions, {
        answerQuestion, explainDecision: explain, researchAccess, usage, researchLimit,
        postQueries, authRouter,
        /* Read once here: what this deployment's data is. The question cap
           keeps its default in the edge. */
        source: settings.source
    }));

    // Serve the app itself so the login cookie works (file:// pages cannot keep one).
    // Only the folders the page needs are public: server code, node_modules,
    // docs and the saved posts stay private.
    const ROOT_DIR = path.join(__dirname, '..', '..');
    app.get('/', (req, res) => res.sendFile(path.join(ROOT_DIR, 'index.html')));
    app.get('/index.html', (req, res) => res.sendFile(path.join(ROOT_DIR, 'index.html')));
    app.use('/css', express.static(path.join(ROOT_DIR, 'css')));
    app.use('/js', express.static(path.join(ROOT_DIR, 'js')));
    app.use('/assets', express.static(path.join(ROOT_DIR, 'assets')));
    app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        res.status(404).type('text').send('Not found');
    });

    return app;
}

module.exports = { createApp, settings, createStore, buildStore };
