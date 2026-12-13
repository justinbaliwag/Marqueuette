/* ====================================================================
   LOGIN ROUTER (HTTP edge for accounts)
   --------------------------------------------------------------------
   This file only translates web requests into calls on rules and services
   that composition hands in:

     sessions          who is signed in (edge/session-service.js)
     accountStore      the saved accounts
     checkEmail        the email rules (use-cases/email-rules.js)
     hashPassword      scrambling a password (use-cases/passwords.js)
     verifyPassword    checking a password (use-cases/passwords.js)
     sessionUser       the profile that rides along with a session
     google            Google sign-in settings, or {} when it is switched off

   It loads no settings file, no store and no crypto of its own. A test can
   start it with a fake store and nothing else.
   ==================================================================== */

const express = require('express');
const { validRunId: isResearchRunId, savedResearchResult } = require('../use-cases/research-snapshot');

/* ------------------------------ rate limiter ----------------------------- */
/* Sliding window buckets keyed by IP (spam) and by email (guessing).
   All in memory: restarting the server clears it, which is fine for a demo. */
const RULES = {
    checkEmail: { max: 12, windowMs: 60 * 1000 },
    signup: { max: 5, windowMs: 10 * 60 * 1000 },
    signin: { max: 8, windowMs: 10 * 60 * 1000 },
    password: { max: 5, windowMs: 10 * 60 * 1000 },
    google: { max: 10, windowMs: 10 * 60 * 1000 }
};

function createRateLimiter() {
    const buckets = new Map();

    function hit(kind, key) {
        const rule = RULES[kind] || { max: 10, windowMs: 60 * 1000 };
        const id = `${kind}:${key}`;
        const now = Date.now();
        const hits = (buckets.get(id) || []).filter(t => now - t < rule.windowMs);

        if (hits.length >= rule.max) {
            const retryAfter = Math.ceil((rule.windowMs - (now - hits[0])) / 1000);
            buckets.set(id, hits);
            return { blocked: true, retryAfter, left: 0 };
        }
        hits.push(now);
        buckets.set(id, hits);
        return { blocked: false, retryAfter: 0, left: rule.max - hits.length };
    }

    /* Housekeeping so the map cannot grow forever. */
    function startCleanup() {
        setInterval(() => {
            const now = Date.now();
            for (const [id, hits] of buckets) {
                const rule = RULES[id.split(':')[0]] || { windowMs: 10 * 60 * 1000 };
                const live = hits.filter(t => now - t < rule.windowMs);
                if (live.length) buckets.set(id, live);
                else buckets.delete(id);
            }
        }, 60 * 1000).unref();
    }

    return { hit, startCleanup, buckets };
}

const limiter = createRateLimiter();
limiter.startCleanup();

/* ---------------------------- Google id tokens ---------------------------- */
/* Checking the ID token Google hands back needs crypto, which the edge is
   allowed to speak. The token's shape is the identity provider's business,
   so it is verified here and nowhere else. */
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const STATE_COOKIE = 'mq_oauth_state';

/**
 * Build the login router.
 * @param {object} plugs every rule and service it needs, handed in by
 *   server/composition/app.js
 */
function createAuthRouter({
    sessions,
    accountStore,
    checkEmail,
    hashPassword,
    verifyPassword,
    newAccountId,
    sessionUser,
    google = {},
    rateLimiter = limiter
} = {}) {
    if (!sessions) throw new Error('createAuthRouter needs a session service.');
    if (!accountStore) throw new Error('createAuthRouter needs an account store.');

    const router = express.Router();
    let certCache = null;   // Google's public keys, kept for an hour

    /* Only the real connection address: a visitor cannot pick their own key
       by sending a header, which would let them dodge the rate limit. */
    const clientKey = req => req.ip || 'local';

    const GOOGLE = google || {};
    const googleReady = () => !!(GOOGLE.clientId && GOOGLE.clientSecret);

    async function googleCerts() {
        if (certCache && Date.now() - certCache.at < 60 * 60 * 1000) return certCache.keys;
        const response = await fetch(GOOGLE_CERTS_URL);
        if (!response.ok) throw new Error('Could not load Google signing keys.');
        const keys = (await response.json()).keys || [];
        certCache = { at: Date.now(), keys };
        return keys;
    }

    /* Signature, issuer, audience and expiry: a token that fails any of these
       is never trusted. */
    async function verifyGoogleIdToken(idToken) {
        const { createPublicKey, verify } = require('node:crypto');
        const parts = String(idToken || '').split('.');
        if (parts.length !== 3) throw new Error('Bad ID token.');
        const [head, body, sig] = parts;
        const header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));

        if (header.alg !== 'RS256') throw new Error('Unexpected token algorithm.');
        const keys = await googleCerts();
        const jwk = keys.find(key => key.kid === header.kid);
        if (!jwk) throw new Error('Google key not found.');
        const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
        const good = verify('sha256', Buffer.from(`${head}.${body}`), publicKey, Buffer.from(sig, 'base64url'));
        if (!good) throw new Error('Token signature is not valid.');

        const now = Math.floor(Date.now() / 1000);
        const issuer = payload.iss;
        if (issuer !== 'accounts.google.com' && issuer !== 'https://accounts.google.com') {
            throw new Error('Token came from the wrong issuer.');
        }
        if (payload.aud !== GOOGLE.clientId) throw new Error('Token was minted for another app.');
        if (!payload.exp || payload.exp < now) throw new Error('Google sign-in expired. Try again.');
        if (payload.email_verified === false) throw new Error('That Google email is not verified.');
        if (!payload.email) throw new Error('Google did not share an email address.');

        return payload;
    }

    /* ------------------------------ the routes ------------------------------ */

    /* Live email check used as the user types. */
    router.post('/check-email', async (req, res) => {
        const limit = rateLimiter.hit('checkEmail', clientKey(req));
        if (limit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many checks. Try again in ${limit.retryAfter}s.` });
        }
        const result = await checkEmail(req.body && req.body.email);
        res.json({ ok: result.ok, reason: result.reason });
    });

    /* Create an account. */
    router.post('/signup', async (req, res) => {
        const ipLimit = rateLimiter.hit('signup', clientKey(req));
        if (ipLimit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many sign-up attempts. Try again in ${ipLimit.retryAfter}s.` });
        }

        const email = String((req.body && req.body.email) || '').trim().toLowerCase();
        const password = String((req.body && req.body.password) || '');
        const name = String((req.body && req.body.name) || '').trim().slice(0, 60);

        const emailLimit = rateLimiter.hit('signin', 'signup:' + email);
        if (emailLimit.blocked) {
            return res.status(429).json({ ok: false, reason: 'That email asked for too many accounts. Wait a few minutes.' });
        }

        if (password.length < 8) {
            return res.status(400).json({ ok: false, reason: 'Use at least 8 characters for your password.' });
        }
        const check = await checkEmail(email);
        if (!check.ok) return res.status(400).json({ ok: false, reason: check.reason });

        let user;
        try {
            const existing = await accountStore.findUser({ email });
            if (existing) {
                return res.status(409).json({ ok: false, reason: 'That email already has an account. Sign in instead.' });
            }
            user = await accountStore.insertUser({
                id: newAccountId(),
                email,
                name: name || email.split('@')[0],
                passwordHash: hashPassword(password),
                createdAt: new Date().toISOString()
            });
        } catch (err) {
            console.error('Could not create the account:', err.message);
            return res.status(503).json({ ok: false, reason: 'The account store is unavailable right now. Try again in a moment.' });
        }
        await sessions.createSession(req, res, user);

        res.status(201).json({ ok: true, user: await sessionUser({ email: user.email, name: user.name }) });
    });

    /* Sign in to an existing account. */
    router.post('/signin', async (req, res) => {
        const ipLimit = rateLimiter.hit('signin', clientKey(req));
        if (ipLimit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many tries. Try again in ${ipLimit.retryAfter}s.` });
        }

        const email = String((req.body && req.body.email) || '').trim().toLowerCase();
        const password = String((req.body && req.body.password) || '');

        const emailLimit = rateLimiter.hit('signin', 'email:' + email);
        if (emailLimit.blocked) {
            return res.status(429).json({ ok: false, reason: 'Too many tries for that email. Wait a few minutes.' });
        }

        let user = null;
        try {
            user = await accountStore.findUser({ email });
        } catch (err) {
            console.error('Could not read the account:', err.message);
            return res.status(503).json({ ok: false, reason: 'The account store is unavailable right now. Try again in a moment.' });
        }
        /* Same message for "no account" and "wrong password", so nobody can
           probe which emails have an account. */
        if (!user || !verifyPassword(password, user.passwordHash)) {
            return res.status(401).json({ ok: false, reason: 'Email or password is incorrect.' });
        }

        await sessions.createSession(req, res, user);
        res.json({ ok: true, user: await sessionUser({ email: user.email, name: user.name }) });
    });

    /* Change the password of the account signed in right now. */
    router.post('/password', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ ok: false, reason: 'Sign in to change your password.' });

        const limit = rateLimiter.hit('password', 'account:' + session.email);
        if (limit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many password tries. Try again in ${limit.retryAfter}s.` });
        }

        const current = String((req.body && req.body.currentPassword) || '');
        const next = String((req.body && req.body.newPassword) || '');
        if (next.length < 8) {
            return res.status(400).json({ ok: false, reason: 'Use at least 8 characters for your new password.' });
        }

        let user = null;
        try {
            user = await accountStore.findUser({ email: session.email });
        } catch (err) {
            console.error('Could not read the account:', err.message);
            return res.status(503).json({ ok: false, reason: 'The account store is unavailable right now. Try again in a moment.' });
        }
        if (!user) return res.status(401).json({ ok: false, reason: 'That account no longer exists.' });

        /* An account made with Google has no password yet: the first one can be
           set freely. Once a password exists, the current one must be right. */
        if (user.passwordHash && !verifyPassword(current, user.passwordHash)) {
            return res.status(400).json({ ok: false, reason: 'Your current password is incorrect.' });
        }

        try {
            user.passwordHash = hashPassword(next);
            await accountStore.updateUser(user);
        } catch (err) {
            console.error('Could not save the new password:', err.message);
            return res.status(503).json({ ok: false, reason: 'The account store is unavailable right now. Try again in a moment.' });
        }

        res.json({ ok: true });
    });

    /* Who am I? (used on page load to restore a session) */
    router.get('/me', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.json({ ok: true, user: null });
        res.json({ ok: true, user: await sessionUser(session) });
    });

    /* Save the name and picture of the account signed in right now. The picture
       is a small data URL, so it is capped instead of trusting the browser. */
    router.post('/profile', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ ok: false, reason: 'Sign in to save your profile.' });

        const first = String((req.body && req.body.first) || '').trim().slice(0, 40);
        const last = String((req.body && req.body.last) || '').trim().slice(0, 40);
        const img = String((req.body && req.body.img) || '');

        if (!first) return res.status(400).json({ ok: false, reason: 'Enter a first name.' });
        if (img && !/^data:image\/(png|jpeg|gif);base64,/.test(img)) {
            return res.status(400).json({ ok: false, reason: 'That picture is not a PNG, JPEG or GIF image.' });
        }
        if (img.length > 2 * 1024 * 1024) {
            return res.status(413).json({ ok: false, reason: 'That picture is too large. Choose a smaller one.' });
        }

        let user = null;
        try {
            user = await accountStore.findUser({ email: session.email });
        } catch (err) {
            console.error('Could not read the account:', err.message);
            return res.status(503).json({ ok: false, reason: 'The account store is unavailable right now. Try again in a moment.' });
        }
        if (!user) return res.status(401).json({ ok: false, reason: 'That account no longer exists.' });

        try {
            user.first = first;
            user.last = last;
            user.name = `${first} ${last}`.trim();
            user.avatar = img;
            user = await accountStore.updateUser(user);
        } catch (err) {
            console.error('Could not save the profile:', err.message);
            return res.status(503).json({ ok: false, reason: 'The account store is unavailable right now. Try again in a moment.' });
        }

        res.json({ ok: true, user: { email: user.email, name: user.name, first, last, img } });
    });

    /* Sign out. */
    router.post('/signout', async (req, res) => {
        await sessions.deleteSession(req);
        sessions.clearSessionCookie(req, res);
        res.json({ ok: true });
    });

    /* ------------------------- comparison history -------------------------
       What you compared, kept with your account: in the database when
       DATABASE_URL is set, otherwise in server/.data/history.json. Signing out
       and back in brings the list back; a guest has no history at all. */
    const HISTORY_CAP = 50;

    router.get('/history', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const session = await sessions.currentUser(req);
        if (!session) return res.json({ ok: true, signedIn: false, history: [] });
        try {
            const history = await accountStore.listHistory(await sessions.accountId(session), HISTORY_CAP);
            res.json({ ok: true, signedIn: true, history });
        } catch (err) {
            console.error('Could not read the comparison history:', err.message);
            res.status(503).json({ ok: false, reason: 'History is unavailable right now.' });
        }
    });

    router.get('/history/research/:runId', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ reason: 'Sign in to view your research.' });
        const runId = String(req.params.runId || '').toLowerCase();
        if (!isResearchRunId(runId)) return res.status(404).json({ reason: 'Saved research not found.' });
        try {
            const row = await sessions.getResearchRun(session, runId);
            if (!row) return res.status(404).json({ reason: 'Saved research not found.' });
            return res.json({ question: row.query, result: savedResearchResult(row) });
        } catch {
            return res.status(503).json({ reason: 'Saved research is unavailable right now.' });
        }
    });

    router.delete('/history/research/:runId', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ reason: 'Sign in to remove your research.' });
        const runId = String(req.params.runId || '').toLowerCase();
        if (!isResearchRunId(runId)) return res.status(404).json({ reason: 'Saved research not found.' });
        try {
            const deleted = await accountStore.deleteResearchRun(await sessions.accountId(session), runId);
            if (!deleted) return res.status(404).json({ reason: 'Saved research not found.' });
            return res.json({ ok: true });
        } catch {
            return res.status(503).json({ reason: 'Saved research is unavailable right now.' });
        }
    });

    router.post('/history', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ ok: false, reason: 'Sign in to keep your comparisons.' });
        const query = String((req.body && req.body.query) || '').trim().slice(0, 160);
        if (query.length < 2) return res.status(400).json({ ok: false, reason: 'Type something to compare first.' });
        const cat = String((req.body && req.body.cat) || 'brand') === 'product' ? 'product' : 'brand';
        try {
            await accountStore.addHistory(await sessions.accountId(session), { query, cat });
            res.json({ ok: true });
        } catch (err) {
            console.error('Could not save the comparison:', err.message);
            res.status(503).json({ ok: false, reason: 'History is unavailable right now.' });
        }
    });

    router.post('/history/clear', async (req, res) => {
        const session = await sessions.currentUser(req);
        if (!session) return res.status(401).json({ ok: false, reason: 'Sign in first.' });
        try {
            await accountStore.clearHistory(await sessions.accountId(session));
            res.json({ ok: true });
        } catch (err) {
            console.error('Could not clear the comparison history:', err.message);
            res.status(503).json({ ok: false, reason: 'History is unavailable right now.' });
        }
    });

    /* ---------------------------- Google sign-in ----------------------------
       Server-side OAuth 2.0 (authorization code flow). The client secret never
       reaches the browser. Without GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET the
       routes say so plainly instead of faking a login. */

    /* Is Google configured? The sign-in sheet asks before offering the button. */
    router.get('/google-status', (req, res) => {
        if (!googleReady()) {
            const missing = [];
            if (!GOOGLE.clientId) missing.push('GOOGLE_CLIENT_ID');
            if (!GOOGLE.clientSecret) missing.push('GOOGLE_CLIENT_SECRET');
            return res.json({
                ok: true,
                available: false,
                reason: `Google sign-in needs ${missing.join(' and ')} in the .env file. See the README, section 7.`
            });
        }
        res.json({ ok: true, available: true, reason: '' });
    });

    /* Step 1: send the browser to Google with a one-time state value. */
    router.get('/google/start', (req, res) => {
        const { randomBytes } = require('node:crypto');
        const limit = rateLimiter.hit('google', clientKey(req));
        if (limit.blocked) {
            return res.status(429).json({ ok: false, reason: `Too many Google attempts. Try again in ${limit.retryAfter}s.` });
        }
        if (!googleReady()) {
            return res.status(503).json({ ok: false, reason: 'Google sign-in is not set up yet.' });
        }

        const state = randomBytes(24).toString('hex');
        res.cookie(STATE_COOKIE, state, {
            httpOnly: true,
            secure: sessions.cookieSecure(req),
            sameSite: 'lax',
            maxAge: 10 * 60 * 1000,
            path: '/api/auth'
        });

        const url = new URL(GOOGLE_AUTH_URL);
        url.searchParams.set('client_id', GOOGLE.clientId);
        url.searchParams.set('redirect_uri', GOOGLE.redirectUri);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('scope', 'openid email profile');   // nothing beyond a name and an email
        url.searchParams.set('state', state);
        url.searchParams.set('prompt', 'select_account');

        res.redirect(url.toString());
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
            if (!googleReady()) return back('Google sign-in is not set up yet.');

            const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    code,
                    client_id: GOOGLE.clientId,
                    client_secret: GOOGLE.clientSecret,
                    redirect_uri: GOOGLE.redirectUri,
                    grant_type: 'authorization_code'
                })
            });
            const tokenJson = await tokenResponse.json().catch(() => ({}));
            if (!tokenResponse.ok || !tokenJson.id_token) {
                console.error('Google token exchange failed:', tokenJson.error || tokenResponse.status);
                return back('Google could not confirm the sign-in. Try again.');
            }

            const profile = await verifyGoogleIdToken(tokenJson.id_token);
            const email = String(profile.email || '').trim().toLowerCase();
            const domain = email.split('@')[1];

            let user;
            try {
                user = await accountStore.findUser({ email, googleId: profile.sub });
                if (user) {
                    /* Link the Google account to the existing local one, once. */
                    if (!user.googleId) user.googleId = profile.sub;
                    if (!user.name && profile.name) user.name = String(profile.name).slice(0, 60);
                    user = await accountStore.updateUser(user);
                } else {
                    user = await accountStore.insertUser({
                        id: newAccountId(),
                        email,
                        name: String(profile.name || email.split('@')[0]).slice(0, 60),
                        googleId: profile.sub,
                        provider: 'google',
                        createdAt: new Date().toISOString()
                    });
                }
            } catch (err) {
                console.error('Could not save the Google account:', err.message);
                return back('The account store is unavailable right now. Try again in a moment.');
            }

            /* The same email rules as the local sign up, so a blocked domain
               stays blocked. */
            const check = await checkEmail(email);
            if (!check.ok) return back(check.reason);

            await sessions.createSession(req, res, user);
            res.redirect('/?auth=google');
        } catch (err) {
            console.error('Google sign-in failed:', err.message);
            return back(err.message || 'Google sign-in failed. Try again.');
        }
    });

    return router;
}

module.exports = { createAuthRouter, RULES };
