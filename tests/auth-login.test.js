/* ====================================================================
   LOGIN TEST (the real sign-in path)
   --------------------------------------------------------------------
   This is the safety net for the login code. It starts the real login
   router on a free port and talks to it over HTTP, but every account and
   session is kept in memory by a fake store - nothing is written to
   server/.data, and no real account is touched.

   It covers what a person actually does: create an account, sign in with
   the right and the wrong password, change the password, save a profile,
   keep a comparison, sign out - plus the guests who must be turned away.

   Needs node 18+ for global fetch.
   ==================================================================== */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');

const { buildIdentity } = require('../server/composition/identity');

/* --------------------------- the fake store --------------------------- */
/* The same jobs as server/store/account-store.js, held in Maps instead of
   files, so a test can run without touching anything real. */
function fakeAccountStore() {
    const users = new Map();          // email -> user
    const sessions = new Map();       // token -> session
    const history = new Map();        // accountId -> rows
    const runs = new Map();           // accountId + '/' + runId -> row
    const attempts = new Map();       // accountId -> [ms, ...]

    const rowsFor = id => history.get(id) || [];
    const runsFor = id => runs;

    return {
        users, sessions, history, attempts,
        async findUser({ email, googleId }) {
            if (email && users.has(email)) return { ...users.get(email) };
            if (googleId) {
                for (const user of users.values()) {
                    if (user.googleId === googleId) return { ...user };
                }
            }
            return null;
        },
        async insertUser(user) {
            if (users.has(user.email)) {
                const error = new Error('That email is already saved.');
                error.code = 'DUPLICATE_EMAIL';
                throw error;
            }
            users.set(user.email, { ...user });
            return { ...user };
        },
        async updateUser(user) {
            if (!users.has(user.email)) throw new Error('No such account.');
            users.set(user.email, { ...user });
            return { ...user };
        },
        async getSession(token) { return sessions.get(token) || null; },
        async saveSession(token, session) { sessions.set(token, { ...session }); },
        async deleteSession(token) { sessions.delete(token); },
        async pruneSessions(now) {
            for (const [token, session] of sessions) {
                if (now - session.createdAt > 1000) sessions.delete(token);
            }
        },
        async listHistory(accountId, limit) { return rowsFor(accountId).slice(0, limit); },
        async addHistory(accountId, entry) {
            const rows = rowsFor(accountId);
            if (rows[0] && rows[0].query === entry.query) return rows[0];
            const row = { ...entry, at: new Date().toISOString() };
            history.set(accountId, [row, ...rows]);
            return row;
        },
        async clearHistory(accountId) { history.delete(accountId); },
        async getResearchRun(accountId, runId) { return runsFor(accountId).get(accountId + '/' + runId) || null; },
        async saveResearchRun(accountId, entry) {
            const key = accountId + '/' + entry.runId;
            if (runsFor(accountId).has(key)) return runsFor(accountId).get(key);
            const row = { ...entry, at: new Date().toISOString() };
            runsFor(accountId).set(key, row);
            return row;
        },
        async deleteResearchRun(accountId, runId) {
            return runsFor(accountId).delete(accountId + '/' + runId);
        },
        async countResearchAttempts(accountId, since) {
            return (attempts.get(accountId) || []).filter(t => t >= since).length;
        },
        async addResearchAttempt(accountId) {
            attempts.set(accountId, [...(attempts.get(accountId) || []), Date.now()]);
        }
    };
}

/* ---------------------------- a live server --------------------------- */
async function serve() {
    const store = fakeAccountStore();
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json({ limit: '3mb' }));
    const identity = buildIdentity({ accountStore: store, sessionTtl: 60 * 60 * 1000, startTimers: false });
    app.use('/api/auth', identity.router);
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;

    return {
        store,
        /* Sends one request and keeps the cookie the server hands back. */
        async request(path, { body, cookie, method } = {}) {
            const response = await fetch(base + path, {
                method: method || (body ? 'POST' : 'GET'),
                headers: {
                    'content-type': 'application/json',
                    ...(cookie ? { cookie } : {})
                },
                body: body ? JSON.stringify(body) : undefined,
                redirect: 'manual'
            });
            const setCookie = (response.headers.getSetCookie?.() || [])
                .concat(response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);
            const data = await response.json().catch(() => ({}));
            return {
                status: response.status,
                data,
                cookie: setCookie,
                /* The session token as a "cookie" header value, ready to send back. */
                cookieHeader: setCookie.filter(Boolean).map(s => s.split(';')[0]).join('; ')
            };
        },
        stop: () => new Promise(resolve => server.close(resolve))
    };
}

/* ------------------------------- tests -------------------------------- */
test('the whole login path works: sign up, sign in, password, profile, history, sign out', async () => {
    const app = await serve();
    try {
        /* A known-good domain, so the email check needs no internet. */
        const email = 'juan@gmail.com';
        const password = 'magandangUmaga1';

        const signedUp = await app.request('/api/auth/signup', { body: { email, password, name: 'Juan' } });
        assert.equal(signedUp.status, 201, 'sign up answers 201: ' + JSON.stringify(signedUp.data));
        assert.equal(signedUp.data.ok, true);
        assert.equal(signedUp.data.user.email, email);
        assert.equal(signedUp.data.user.name, 'Juan');
        assert.match(signedUp.cookieHeader, /mq_session=/, 'a session cookie is set');
        assert.ok(app.store.users.has(email), 'the account really landed in the store');
        assert.notEqual(app.store.users.get(email).passwordHash, password, 'the raw password is never stored');

        const meWithSession = await app.request('/api/auth/me', { cookie: signedUp.cookieHeader });
        assert.equal(meWithSession.data.user.email, email);

        /* The right password signs in and hands back a fresh session. */
        const signedIn = await app.request('/api/auth/signin', { body: { email, password } });
        assert.equal(signedIn.status, 200, 'the right password signs in');
        assert.equal(signedIn.data.user.email, email);

        /* The wrong password is refused with the same plain message. */
        const wrong = await app.request('/api/auth/signin', { body: { email, password: 'notThePassword1' } });
        assert.equal(wrong.status, 401);
        assert.equal(wrong.data.reason, 'Email or password is incorrect.');

        /* A signed-in account can change its own password, then use the new one. */
        const changed = await app.request('/api/auth/password', {
            body: { currentPassword: password, newPassword: 'bagongPassword2' },
            cookie: signedIn.cookieHeader
        });
        assert.equal(changed.status, 200);
        assert.equal(changed.data.ok, true);

        const withNew = await app.request('/api/auth/signin', { body: { email, password: 'bagongPassword2' } });
        assert.equal(withNew.status, 200, 'the new password works');

        /* The profile saved in Settings rides along with the session. */
        const picture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
        const profile = await app.request('/api/auth/profile', {
            body: { first: 'Juan', last: 'Dela Cruz', img: picture },
            cookie: signedIn.cookieHeader
        });
        assert.equal(profile.status, 200);
        assert.equal(profile.data.user.first, 'Juan');
        assert.equal(profile.data.user.last, 'Dela Cruz');
        assert.equal(profile.data.user.img, picture);

        const meAfterProfile = await app.request('/api/auth/me', { cookie: signedIn.cookieHeader });
        assert.equal(meAfterProfile.data.user.first, 'Juan', 'the saved profile comes back on /me');

        /* A comparison kept with the account shows up in its history. */
        const savedComparison = await app.request('/api/auth/history', {
            body: { query: 'Jollibee', cat: 'brand' },
            cookie: signedIn.cookieHeader
        });
        assert.equal(savedComparison.status, 200);
        assert.equal(savedComparison.data.ok, true);

        const history = await app.request('/api/auth/history', { cookie: signedIn.cookieHeader });
        assert.equal(history.data.signedIn, true);
        assert.equal(history.data.history[0].query, 'Jollibee');

        /* Signing out drops the session for good. */
        const signedOut = await app.request('/api/auth/signout', { body: {}, cookie: signedIn.cookieHeader });
        assert.equal(signedOut.status, 200);
        const meAfterSignOut = await app.request('/api/auth/me', { cookie: signedIn.cookieHeader });
        assert.equal(meAfterSignOut.data.user, null, 'the session is gone after signing out');
    } finally {
        await app.stop();
    }
});

test('a guest is turned away from the account-only routes', async () => {
    const app = await serve();
    try {
        const profile = await app.request('/api/auth/profile', { body: { first: 'Ana' } });
        assert.equal(profile.status, 401, 'no profile without a session');

        const password = await app.request('/api/auth/password', {
            body: { currentPassword: 'x', newPassword: 'magandangUmaga1' }
        });
        assert.equal(password.status, 401, 'no password change without a session');

        const comparison = await app.request('/api/auth/history', { body: { query: 'Jollibee' } });
        assert.equal(comparison.status, 401, 'no kept history without a session');

        const history = await app.request('/api/auth/history');
        assert.equal(history.data.signedIn, false);
        assert.deepEqual(history.data.history, [], 'a guest simply has no history');

        const me = await app.request('/api/auth/me');
        assert.equal(me.data.user, null);
    } finally {
        await app.stop();
    }
});
