/* ====================================================================
   APP WIRING (composition root)
   --------------------------------------------------------------------
   The only file that knows every piece: it picks the real stores, the
   real adapters and the use cases, joins them, and hands the result to
   the HTTP edge. Everything else stays unaware of the others.

   Nothing is built when this file is loaded. createApp() builds the
   whole server on demand, and every plug it builds can be replaced by
   passing a different one in, so a test can start the real app with a
   fake store, a fake model or a fake sign-in provider.
   ==================================================================== */

const express = require('express');
const path = require('path');
const { randomUUID } = require('node:crypto');

const settings = require('../config/settings');
const { assertPort } = require('../ports/ports');
const { createStore } = require('../store');
const { createAccountStore, SESSION_TTL } = require('../store/account-store');
const { buildIdentity } = require('./identity');
const routes = require('../edge/routes');
const webShell = require('../edge/web-shell');
const { createGroq, logCall } = require('../adapters/groq');
const { createGemini, logCall: logGeminiCall } = require('../adapters/gemini');
const { createFailover } = require('../adapters/model-failover');
const { createTokenUsage } = require('../use-cases/token-usage');
const { searchWikipedia, loadWikipediaExtracts, resolveWikipediaArticles, loadWikipediaPageviews } = require('../adapters/wikipedia');
const { searchRecentNews } = require('../adapters/gdelt');
const { loadEntityFacts } = require('../adapters/wikidata');
const { searchDiscussions } = require('../adapters/hacker-news');
const { loadUsageShare } = require('../adapters/statcounter');
const { createQuestionAnswer } = require('../use-cases/answer-question');
const { createResearchAccess } = require('../use-cases/research-access');
const { createResearchLimit } = require('../use-cases/research-limit');
const { createAttentionComparison } = require('../use-cases/compare-attention');
const { createExplainDecision } = require('../use-cases/explain-decision');
const { createPostQueries } = require('../use-cases/post-queries');

const ROOT_DIR = path.join(__dirname, '..', '..');

/* Which post store this deployment writes into is decided here, once, when
   the app is built, never by a file deciding for itself as it loads. */
function buildStore(databaseUrl) {
    return assertPort('PostStore', createStore({ databaseUrl }));
}

/* The account store, with the database driver loaded only when there really
   is a database to talk to, so a fresh clone needs no pg install here. */
function buildAccountStore(databaseUrl) {
    return assertPort('AccountStore', createAccountStore({
        databaseUrl,
        ...(databaseUrl ? { Pool: require('pg').Pool } : {})
    }));
}

/* One model call for every use case. With no Groq key there is no model, so
   research simply stays off. */
function buildModels(config, tokenUsage) {
    const groq = createGroq({ ...config.groq, onCall(call) { logCall(call); tokenUsage.record(call); } });
    const gemini = createGemini({ ...config.gemini, onCall(call) { logGeminiCall(call); tokenUsage.record(call); } });
    /* Groq first; on its 429 or 503 the same call is retried once on Gemini. */
    return createFailover({
        primary: groq && { generate: groq, label: 'Groq · ' + config.groq.model },
        backup: gemini && { generate: gemini, label: 'Gemini · ' + config.gemini.model }
    });
}

/* The outside places the research answer reads from, checked once at startup
   so a missing method is named now, not on the first visitor's question. */
function buildResearchSources() {
    return assertPort('ResearchSources', {
        search: searchWikipedia,
        loadExtracts: loadWikipediaExtracts,
        loadFacts: loadEntityFacts,
        searchNews: searchRecentNews,
        searchDiscussions,
        compareAttention: createAttentionComparison({
            resolveArticles: resolveWikipediaArticles,
            loadPageviews: loadWikipediaPageviews
        })
    });
}

/**
 * Build the whole server. Every argument is optional; each one replaces the
 * real plug that would otherwise be built from settings.
 */
function createApp({
    config = settings,
    store = buildStore(config.databaseUrl),
    accountStore = buildAccountStore(config.databaseUrl),
    identityProvider,
    usage = createTokenUsage({ dailyLimit: config.groq.dailyTokenLimit }),
    startTimers = true,
    answerQuestion,
    researchAccess = createResearchAccess(config.researchAccountIds),
    explain,
    researchLimit
} = {}) {
    const identity = buildIdentity({
        accountStore,
        sessionTtl: SESSION_TTL,
        google: config.google,
        cookieSecure: config.cookieSecure,
        identity: identityProvider,
        startTimers
    });
    const sessions = identity.sessions;

    /* Saved posts and their counts travel to the edge as use cases, so the edge
       itself never names a store. */
    const postQueries = createPostQueries({ postStore: store });
    const explainDecision = explain || createExplainDecision({ findPosts: (query, limit) => store.findPosts(query, limit) });
    const limit = researchLimit || createResearchLimit({
        limit: config.researchDailyLimit,
        count: sessions.countResearchAttempts,
        add: sessions.addResearchAttempt
    });

    /* Model calls are counted before the answer, so an empty or failed call
       still spends one of the day's questions. */
    let answer = answerQuestion;
    if (answer === undefined && config.questionAnsweringEnabled) {
        const models = buildModels(config, usage);
        if (models.generate) {
            assertPort('ModelGenerator', { generate: models.generate });
            const ask = createQuestionAnswer({
                generate: models.generate,
                ...buildResearchSources(),
                loadUsageShare
            });
            /* Each research answer records which model(s) wrote it. */
            answer = async question => {
                const { result, models: used } = await models.track(() => ask(question));
                return { ...result, models: used };
            };
        }
    }

    const app = express();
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
    app.use(webShell.securityHeaders());

    app.use('/api', routes.createRoutes(sessions, {
        answerQuestion: answer,
        explainDecision,
        researchAccess,
        usage,
        researchLimit: limit,
        postQueries,
        authRouter: identity.router,
        newRunId: randomUUID,
        /* Read once here: what this deployment's data is. The question cap
           keeps its default in the edge. */
        source: config.source
    }));

    webShell.mountPage(app, ROOT_DIR);
    app.use(webShell.notFound());

    /* Lets a test or a graceful shutdown stop the background timers. */
    app.locals.stop = identity.stop;
    return app;
}

module.exports = { createApp, settings, createStore, buildStore, buildAccountStore };
