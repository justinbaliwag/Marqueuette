/* ====================================================================
   LOGIN ROUTER (HTTP edge for accounts)
   --------------------------------------------------------------------
   This file only translates web requests into calls on use cases that
   composition hands in, and turns each answer into a status code:

     sessions    who is signed in (edge/session-service.js, the cookie)
     accounts    sign up, sign in, password, profile (use-cases/accounts.js)
     history     comparisons and saved research (use-cases/comparison-history.js)
     identity    the outside sign-in provider, e.g. Google (IdentityProvider port)
     rateLimiter per-address and per-email attempt limits (edge/rate-limiter.js)

   It holds no account rule, no store, no crypto and no timer. A test can
   start it with fakes and nothing else.
   ==================================================================== */

const express = require('express');
const { createRateLimiter, RULES } = require('./rate-limiter');

const STATE_COOKIE = 'mq_oauth_state';

/* What each use-case code means on the wire. */
const STATUS = {
    'weak-password': 400,
    'bad-email': 400,
    'name-required': 400,
    'bad-image': 400,
    'wrong-password': 400,
    'query-too-short': 400,
    'bad-credentials': 401,
    'account-missing': 401,
    'not-found': 404,
    'email-taken': 409,
    'image-too-large': 413,
    'store-unavailable': 503
};
const statusOf = result => STATUS[result.code] || 400;

/**
 * Build the login router.
 * @param {object} plugs everything it needs, handed in by composition
 */
function createAuthRouter({
    sessions,
    accounts,
    history,
    identity,
    rateLimiter = createRateLimiter()
} = {}) {
    if (!sessions) throw new Error('createAuthRouter needs a session service.');
    if (!accounts) throw new Error('createAuthRouter needs the accounts use case.');
    if (!history) throw new Error('createAuthRouter needs the comparison history use case.');
    if (!identity) throw new Error('createAuthRouter needs an identity provider.');

    const router = express.Router();

    /* Only the real connection address: a visitor cannot pick their own key
       by sending a header, which would let them dodge the rate limit. */
    const clientKey = req => req.ip || 'local';
    const body = req => req.body || {};
    const refuse = (res, result) => res.status(statusOf(result)).json({ ok: false, reason: result.reason });

    /* ------------------------------ the routes ------------------------------ */

    /* Live email check used as the user types. */
    router.post('/check-email', async (req, res) => {
        const limit = rateLimiter.hit('checkEmail', clientKey(req));
        if (limit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many checks. Try again in ${limit.retryAfter}s.` });
        }
        const result = await accounts.checkEmail(body(req).email);
        res.json({ ok: result.ok, reason: result.reason });
    });

    /* Create an account. */
    router.post('/signup', async (req, res) => {
        const ipLimit = rateLimiter.hit('signup', clientKey(req));
        if (ipLimit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many sign-up attempts. Try again in ${ipLimit.retryAfter}s.` });
        }
        const emailLimit = rateLimiter.hit('signin', 'signup:' + accounts.normaliseEmail(body(req).email));
        if (emailLimit.blocked) {
            return res.status(429).json({ ok: false, reason: 'That email asked for too many accounts. Wait a few minutes.' });
        }

        const result = await accounts.signUp(body(req));
        if (!result.ok) return refuse(res, result);

        await sessions.createSession(req, res, result.user);
        res.status(201).json({ ok: true, user: await accounts.profileOf(result.user) });
    });

    /* Sign in to an existing account. */
    router.post('/signin', async (req, res) => {
        const ipLimit = rateLimiter.hit('signin', clientKey(req));
        if (ipLimit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many tries. Try again in ${ipLimit.retryAfter}s.` });
        }
        const emailLimit = rateLimiter.hit('signin', 'email:' + accounts.normaliseEmail(body(req).email));
        if (emailLimit.blocked) {
            return res.status(429).json({ ok: false, reason: 'Too many tries for that email. Wait a few minutes.' });
        }

        const result = await accounts.signIn(body(req));
        if (!result.ok) return refuse(res, result);

        await sessions.createSession(req, res, result.user);
        res.json({ ok: true, user: await accounts.profileOf(result.user) });
    });

    /* Change the password of the account signed in right now. */
    router.post('/password', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ ok: false, reason: 'Sign in to change your password.' });

        const limit = rateLimiter.hit('password', 'account:' + session.email);
        if (limit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many password tries. Try again in ${limit.retryAfter}s.` });
        }

        const result = await accounts.changePassword({
            email: session.email,
            currentPassword: body(req).currentPassword,
            newPassword: body(req).newPassword
        });
        if (!result.ok) return refuse(res, result);
        res.json({ ok: true });
    });

    /* Who am I? (used on page load to restore a session) */
    router.get('/me', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.json({ ok: true, user: null });
        res.json({ ok: true, user: await accounts.profileOf(session) });
    });

    /* Save the name and picture of the account signed in right now. */
    router.post('/profile', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ ok: false, reason: 'Sign in to save your profile.' });

        const result = await accounts.updateProfile({ ...body(req), email: session.email });
        if (!result.ok) return refuse(res, result);
        res.json({ ok: true, user: result.user });
    });

    /* Sign out. */
    router.post('/signout', async (req, res) => {
        await sessions.deleteSession(req);
        sessions.clearSessionCookie(req, res);
        res.json({ ok: true });
    });

    /* ------------------------- comparison history -------------------------
       What you compared, kept with your account. Signing out and back in
       brings the list back; a guest has no history at all. */

    router.get('/history', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const session = await sessions.currentUser(req);
        if (!session) return res.json({ ok: true, signedIn: false, history: [] });
        const result = await history.list(session);
        if (!result.ok) return refuse(res, result);
        res.json({ ok: true, signedIn: true, history: result.history });
    });

    router.get('/history/research/:runId', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ reason: 'Sign in to view your research.' });
        const result = await history.getResearch(session, req.params.runId);
        if (!result.ok) return res.status(statusOf(result)).json({ reason: result.reason });
        res.json({ question: result.question, result: result.result });
    });

    router.delete('/history/research/:runId', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ reason: 'Sign in to remove your research.' });
        const result = await history.removeResearch(session, req.params.runId);
        if (!result.ok) return res.status(statusOf(result)).json({ reason: result.reason });
        res.json({ ok: true });
    });

    router.post('/history', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ ok: false, reason: 'Sign in to keep your comparisons.' });
        const result = await history.add(session, body(req));
        if (!result.ok) return refuse(res, result);
        res.json({ ok: true });
    });

    router.post('/history/clear', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ ok: false, reason: 'Sign in first.' });
        const result = await history.clear(session);
        if (!result.ok) return refuse(res, result);
        res.json({ ok: true });
    });

    /* ---------------------------- Google sign-in ----------------------------
       Server-side OAuth 2.0 (authorization code flow). The client secret never
       reaches the browser. Without the Google settings the routes say so
       plainly instead of faking a login. All Google specifics live behind the
       identity port. */

    /* Is Google configured? The sign-in sheet asks before offering the button. */
    router.get('/google-status', (req, res) => {
        if (!identity.ready()) {
            return res.json({
                ok: true,
                available: false,
                reason: `Google sign-in needs ${identity.missing().join(' and ')} in the .env file. See the README, section 7.`
            });
        }
        res.json({ ok: true, available: true, reason: '' });
    });

    /* Step 1: send the browser to Google with a one-time state value. */
    router.get('/google/start', (req, res) => {
        const limit = rateLimiter.hit('google', clientKey(req));
        if (limit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many Google attempts. Try again in ${limit.retryAfter}s.` });
        }
        if (!identity.ready()) {
            return res.status(503).json({ ok: false, reason: 'Google sign-in is not set up yet.' });
        }

        const state = identity.newState();
        res.cookie(STATE_COOKIE, state, {
            httpOnly: true,
            secure: sessions.cookieSecure(req),
            sameSite: 'lax',
            maxAge: 10 * 60 * 1000,
            path: '/api/auth'
        });
        res.redirect(identity.authorizationUrl(state));
    });

    /* Step 2: Google sends the browser back here with a code. */
    router.get('/google/callback', async (req, res) => {
        const back = reason => res.redirect('/?auth=error&reason=' + encodeURIComponent(reason));

        try {
            if (req.query.error) return back('Google sign-in was cancelled.');
            const code = String(req.query.code || '');
            const state = String(req.query.state || '');
            const expected = sessions.readCookie(req, STATE_COOKIE);
            res.clearCookie(STATE_COOKIE, { path: '/api/auth', secure: sessions.cookieSecure(req) });

            if (!code) return back('Google did not return a code. Try again.');
            if (!expected || state !== expected) return back('That sign-in link expired. Please try again.');
            if (!identity.ready()) return back('Google sign-in is not set up yet.');

            const person = await identity.profileFromCode(code);
            const result = await accounts.signInWithIdentity(person);
            if (!result.ok) return back(result.reason);

            await sessions.createSession(req, res, result.user);
            res.redirect('/?auth=google');
        } catch (err) {
            console.error('Google sign-in failed:', err.message);
            return back(err.message || 'Google sign-in failed. Try again.');
        }
    });

    return router;
}

module.exports = { createAuthRouter, RULES };
