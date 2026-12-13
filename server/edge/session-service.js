/* ====================================================================
   SESSION SERVICE (who is signed in, and what is filed under them)
   --------------------------------------------------------------------
   The one place that knows how a session is kept: an httpOnly cookie
   holding a random token, and the account store behind it. Nothing is
   chosen when this file loads - the account store arrives from the wiring
   file, so a test can hand in a fake one.

   The HTTP login router and the HTTP edge both ask this service instead
   of reading a store or a cookie themselves.
   ==================================================================== */

const crypto = require('node:crypto');

const COOKIE = 'mq_session';

/**
 * Build the session service.
 * @param {{ accountStore: object, sessionTtl: number }} plugs
 */
function createSessionService({ accountStore, sessionTtl } = {}) {
    if (!accountStore) throw new Error('createSessionService needs an account store.');

    /* The 'secure' flag means "send this cookie over HTTPS only". On a local
       demo the site runs on http://localhost, where a secure cookie would be
       dropped and login would break, so the flag turns on by itself once the
       request arrives over HTTPS (or when COOKIE_SECURE=true is set for a site
       hosted behind a proxy). */
    function cookieSecure(req) {
        if ((process.env.COOKIE_SECURE || '').trim().toLowerCase() === 'true') return true;
        if (!req) return false;
        if (req.secure) return true;
        const proto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
        return proto === 'https';
    }

    function readCookie(req, name) {
        const raw = (req && req.headers.cookie) || '';
        const found = raw.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
        return found ? decodeURIComponent(found.slice(name.length + 1)) : null;
    }

    async function createSession(req, res, user) {
        const token = crypto.randomBytes(32).toString('hex');
        await accountStore.saveSession(token, {
            id: user.id,
            email: user.email,
            name: user.name,
            createdAt: Date.now()
        });
        res.cookie(COOKIE, token, {
            httpOnly: true,
            secure: cookieSecure(req),
            sameSite: 'lax',
            maxAge: sessionTtl,
            path: '/'
        });
        return token;
    }

    async function currentUser(req) {
        const token = readCookie(req, COOKIE);
        if (!token) return null;
        try {
            return await accountStore.getSession(token);
        } catch (err) {
            console.error('Could not read the session:', err.message);
            return null;
        }
    }

    async function deleteSession(req) {
        const token = readCookie(req, COOKIE);
        if (!token) return null;
        try {
            await accountStore.deleteSession(token);
        } catch (err) {
            console.error('Could not delete the session:', err.message);
        }
        return token;
    }

    function clearSessionCookie(req, res) {
        res.clearCookie(COOKIE, { path: '/', secure: cookieSecure(req) });
    }

    /* History is keyed by the account's id, never by its email. A session made
       before that change carries no id, so look one up once and use it. */
    async function accountId(session) {
        if (!session) return null;
        if (session.id) return session.id;
        try {
            const user = await accountStore.findUser({ email: session.email });
            return user && user.id ? user.id : null;
        } catch (err) {
            console.error('Could not look up the account:', err.message);
            return null;
        }
    }

    async function getResearchRun(session, runId) {
        const row = await accountStore.getResearchRun(await accountId(session), runId);
        return row && row.snapshot && row.snapshot.version === 1 ? row : null;
    }

    async function saveResearchRun(session, entry) {
        return accountStore.saveResearchRun(await accountId(session), entry);
    }

    return {
        COOKIE,
        cookieSecure,
        readCookie,
        createSession,
        deleteSession,
        clearSessionCookie,
        currentUser,
        accountId,
        getResearchRun,
        saveResearchRun,
        countResearchAttempts: (id, since) => accountStore.countResearchAttempts(id, since),
        addResearchAttempt: id => accountStore.addResearchAttempt(id),
        /* Drop expired sessions once an hour. Called once by the wiring file. */
        startCleanup() {
            setInterval(() => {
                Promise.resolve()
                    .then(() => accountStore.pruneSessions(Date.now()))
                    .catch(err => console.error('Session cleanup:', err.message));
            }, 60 * 60 * 1000).unref();
        }
    };
}

module.exports = { createSessionService, COOKIE };
