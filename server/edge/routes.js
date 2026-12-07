/* ====================================================================
   HTTP EDGE (driving adapter)
   --------------------------------------------------------------------
   Translates web requests into calls on the use cases and back again.
   It is deliberately thin: parse, validate, delegate, reply. No TikTok
   URLs, no file paths and no business rules live here.
   ==================================================================== */

const express = require('express');
const { randomUUID } = require('node:crypto');

const settings = require('../config/settings');
const explainDecision = require('../use-cases/explain-decision');
const store = require('../store');
const { validRunId, captureResearch, savedResearchResult } = require('../use-cases/research-snapshot');
const { createResearchAccess } = require('../use-cases/research-access');
const { createResearchLimit } = require('../use-cases/research-limit');

/* No request may ask for more saved posts than this. */
const MAX_POSTS_PER_REQUEST = 50;
const MAX_RESEARCH_QUESTION_LENGTH = 2000;
/* Guests get the demo use cases only: live research spends a shared model
   allowance, and only an account can carry a usage count and history. */
const RESEARCH_NEEDS_ACCOUNT = 'Live research needs a free account. Sign up or sign in to ask your own questions. The demo use cases stay open to everyone.';
const RESEARCH_NOT_IN_PILOT = 'Research is limited to pilot accounts right now. Sample comparisons and your saved research still work.';

function createRoutes(auth, {
    answerQuestion,
    /* No list given means no restriction, which is how a plain deployment runs. */
    researchAccess = createResearchAccess([]),
    /* No counter given means model calls are simply not tallied. */
    usage = { track: (account, fn) => fn(), today: () => null },
    /* No limit given means signed-in accounts may ask without a daily cap. */
    researchLimit = createResearchLimit()
}) {
    const router = express.Router();
    let answering = false;

    /* May this signed-in account use research? With no pilot list the answer is
       yes for everyone, and no account id is looked up at all. */
    async function researchAllowed(session) {
        if (!researchAccess.restricted) return true;
        try {
            return Boolean(session) && researchAccess.allows(await auth.accountId(session));
        } catch {
            return false;
        }
    }

    /* Model calls are counted against the signed-in account, or one shared
       guest bucket for visitors without an account. */
    async function usageKey(session) {
        try {
            return (session && await auth.accountId(session)) || 'guest';
        } catch {
            return 'guest';
        }
    }

    router.get('/usage', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const session = await auth.currentUser(req).catch(() => null);
        const key = await usageKey(session);
        /* The question count belongs to an account; guests get none. */
        const research = session && key !== 'guest' ? await researchLimit.status(key).catch(() => null) : null;
        res.json({ success: true, usage: usage.today(key), research });
    });

    // Local accounts: sign up / sign in / guest. Everything stays on this machine.
    router.use('/auth', auth.router);

    router.get('/source', async (req, res) => {
        /* This is the health check, so the answer is built from settings alone.
           The account store is read only when a pilot list exists, and a store
           that cannot answer leaves the reply a plain 200 that says research is
           not available for this caller — never a failure. */
        let researchEligible = true;
        if (answerQuestion && researchAccess.restricted) {
            /* The answer now differs per account, so no shared cache may keep it. */
            res.set('Cache-Control', 'no-store');
            const session = await auth.currentUser(req).catch(() => null);
            researchEligible = await researchAllowed(session);
        }
        res.json({
            success: true,
            source: settings.source,
            sample: true,
            questionAnswering: Boolean(answerQuestion),
            /* Booleans only: which accounts are in the pilot stays server-side. */
            researchRestricted: researchAccess.restricted,
            researchEligible,
            questionMaxLength: MAX_RESEARCH_QUESTION_LENGTH,
            note: 'Sample data: illustrative only, not measured numbers.'
        });
    });

    router.post('/questions', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        if (!answerQuestion) return res.status(404).json({ reason: 'Research answers are disabled.' });
        const session = await auth.currentUser(req);
        if (!session) return res.status(401).json({ signInRequired: true, reason: RESEARCH_NEEDS_ACCOUNT });
        /* The pilot check comes first: an account outside the list never reaches
           the model and never writes a line of history. Its own saved research
           still opens through /api/auth/history/research/:runId, and the sample
           comparisons are untouched. */
        if (!await researchAllowed(session)) return res.status(403).json({ reason: RESEARCH_NOT_IN_PILOT });
        const { question, requestId, category } = req.body || {};
        if (typeof question !== 'string' || !question.trim()) {
            return res.status(400).json({ reason: 'Enter a research question.' });
        }
        if (question.length > MAX_RESEARCH_QUESTION_LENGTH) {
            return res.status(413).json({ reason: 'Shorten your question to 2,000 characters or fewer and try again.' });
        }
        if (requestId !== undefined && !validRunId(requestId)) {
            return res.status(400).json({ reason: 'Invalid research request ID.' });
        }
        const query = question.trim();
        const runId = (requestId || randomUUID()).toLowerCase();
        if (answering) return res.status(429).json({ reason: 'Research is busy. Try again shortly.' });
        answering = true;
        try {
            if (requestId) {
                try {
                    const existing = await auth.getResearchRun(session, runId);
                    if (existing && existing.query !== query) {
                        return res.status(409).json({ reason: 'This research request ID is already in use.' });
                    }
                    if (existing) return res.json(savedResearchResult(existing));
                } catch {
                    return res.status(503).json({ reason: 'Saved research is unavailable right now.' });
                }
            }
            const account = await usageKey(session);
            /* Counted before the model runs, so an answer with no findings or a
               failed call still uses one of the day's questions. */
            let allowance;
            try {
                allowance = await researchLimit.take(account);
            } catch {
                return res.status(503).json({ reason: 'Your research allowance could not be checked. Try again shortly.' });
            }
            if (!allowance.allowed) {
                const { used, limit, resetsAt } = allowance;
                return res.status(429).json({
                    dailyLimit: true, used, limit, resetsAt,
                    reason: `You have used all ${limit} research questions for today. Demo use cases and your saved research still work.`
                });
            }
            const result = await usage.track(account, () => answerQuestion(query));
            if (!await auth.currentUser(req)) return res.status(401).json({ reason: 'Sign in to view your research.' });
            if (result.status === 'insufficient') return res.json(result);
            try {
                const saved = await auth.saveResearchRun(session, {
                    runId, query, cat: category === 'product' ? 'product' : 'brand', snapshot: captureResearch(result)
                });
                if (saved && saved.query !== query) {
                    return res.status(409).json({ reason: 'This research request ID is already in use.' });
                }
                return res.json(saved ? { ...result, runId: saved.runId } : { ...result, historyUnavailable: true });
            } catch {
                return res.json({ ...result, historyUnavailable: true });
            }
        } catch (err) {
            /* A spent model allowance is not an outage, and saying "unavailable"
               would hide what happened. The quota answer keeps its own status
               and says which parts of the app still work. */
            if (err?.quota) {
                if (err.retryAfter) res.set('Retry-After', String(err.retryAfter));
                return res.status(429).json({
                    quota: true,
                    reason: 'The research model has reached its plan limit, so no new answer could be generated. Sample comparisons and your saved research still work. Try again later.'
                });
            }
            return res.status(503).json({ reason: 'Research sources or the local model are unavailable. Try again.' });
        } finally {
            answering = false;
        }
    });

    router.get('/posts', async (req, res) => {
        /* A cap keeps one request from dumping the whole saved store. */
        const asked = Number(req.query.limit) || 20;
        const limit = Math.min(Math.max(Math.floor(asked), 1), MAX_POSTS_PER_REQUEST);
        try {
            const posts = await store.findPosts(String(req.query.q || ''), limit);
            res.json({ success: true, count: posts.length, data: posts });
        } catch (err) {
            console.error('Reading saved posts failed:', err.message);
            res.status(503).json({ success: false, error: 'The saved posts are unavailable right now.' });
        }
    });

    router.get('/store/stats', async (req, res) => {
        /* Counts only: the data file path stays private. */
        try {
            const s = await store.stats();
            res.json({ success: true, posts: s.posts, runs: s.runs, lastRun: s.lastRun, store: store.kind });
        } catch (err) {
            console.error('Store stats failed:', err.message);
            res.status(503).json({ success: false, error: 'The store is unavailable right now.' });
        }
    });

    router.post('/explain', async (req, res) => {
        const { query, profiles } = req.body || {};
        try {
            const result = await explainDecision.explain(String(query || ''), profiles);
            res.status(result.ok ? 200 : 400).json(result);
        } catch (err) {
            console.error('Explain failed:', err.message);
            res.status(503).json({ ok: false, chart: 'none', reason: 'The saved posts are unavailable right now.' });
        }
    });

    return router;
}

module.exports = { createRoutes };
