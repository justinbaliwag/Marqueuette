/* ====================================================================
   HTTP EDGE (driving adapter)
   --------------------------------------------------------------------
   Translates web requests into calls on the use cases and back again.
   It is deliberately thin: parse, validate, delegate, reply. No TikTok
   URLs, no file paths and no business rules live here.
   ==================================================================== */

const express = require('express');

const settings = require('../config/settings');
const explainDecision = require('../use-cases/explain-decision');
const store = require('../store');

/* No request may ask for more saved posts than this. */
const MAX_POSTS_PER_REQUEST = 50;

function createRoutes(authRouter) {
    const router = express.Router();

    // Local accounts: sign up / sign in / guest. Everything stays on this machine.
    router.use('/auth', authRouter);

    router.get('/source', (req, res) => {
        res.json({
            success: true,
            source: settings.source,
            sample: true,
            note: 'Sample data: illustrative only, not measured numbers.'
        });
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
