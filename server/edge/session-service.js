/* ====================================================================
   SESSION SERVICE (HTTP edge: the cookie around the sessions use case)
   --------------------------------------------------------------------
   Turns a request's cookie into a token and a token back into a cookie.
   Every rule about the session itself (how it is made, found, closed and
   what is filed under it) lives in use-cases/sessions.js, which arrives
   from composition. This file has no store, no crypto and no timers.
   ==================================================================== */

const COOKIE = 'mq_session';

/**
 * @param {object} deps
 * @param {object} deps.sessions  the sessions use case
 * @param {boolean} [deps.forceSecure]  COOKIE_SECURE=true, read by composition
 */
function createSessionService({ sessions, forceSecure = false } = {}) {
    if (!sessions) throw new Error('createSessionService needs the sessions use case.');

    /* The 'secure' flag means "send this cookie over HTTPS only". On a local
       demo the site runs on http://localhost, where a secure cookie would be
       dropped and login would break, so the flag turns on by itself once the
       request arrives over HTTPS (or when composition forces it for a site
       hosted behind a proxy). */
    function cookieSecure(req) {
        if (forceSecure) return true;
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
        const token = await sessions.open(user);
        res.cookie(COOKIE, token, {
            httpOnly: true,
            secure: cookieSecure(req),
            sameSite: 'lax',
            maxAge: sessions.ttl,
            path: '/'
        });
        return token;
    }

    const currentUser = req => sessions.find(readCookie(req, COOKIE));

    async function deleteSession(req) {
        const token = readCookie(req, COOKIE);
        await sessions.close(token);
        return token;
    }

    function clearSessionCookie(req, res) {
        res.clearCookie(COOKIE, { path: '/', secure: cookieSecure(req) });
    }

    return {
        COOKIE,
        cookieSecure,
        readCookie,
        createSession,
        deleteSession,
        clearSessionCookie,
        currentUser,
        accountId: sessions.accountId,
        getResearchRun: sessions.getResearchRun,
        saveResearchRun: sessions.saveResearchRun,
        countResearchAttempts: sessions.countResearchAttempts,
        addResearchAttempt: sessions.addResearchAttempt
    };
}

module.exports = { createSessionService, COOKIE };
