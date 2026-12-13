/* ====================================================================
   SESSIONS (use case: who is signed in, and what is filed under them)
   --------------------------------------------------------------------
   The rules for keeping a session alive, with no cookie, no request and
   no crypto in sight. The account store and the token maker are handed
   in, so a test can run it with a fake of each.

   The HTTP edge turns a cookie into a token and calls this; it never
   reads a store itself.
   ==================================================================== */

/**
 * @param {object} deps
 * @param {object} deps.accountStore  the AccountStore port
 * @param {(bytes: number) => string} deps.newToken  a random hex string
 * @param {number} deps.sessionTtl  how long a session lives, in ms
 * @param {() => number} [deps.now]
 */
function createSessions({ accountStore, newToken, sessionTtl, now = Date.now } = {}) {
    if (!accountStore) throw new Error('createSessions needs an account store.');
    if (typeof newToken !== 'function') throw new Error('createSessions needs a newToken function.');

    /* Saves a session for the user and hands back its token. */
    async function open(user) {
        const token = newToken(32);
        await accountStore.saveSession(token, {
            id: user.id,
            email: user.email,
            name: user.name,
            createdAt: now()
        });
        return token;
    }

    /* The session behind a token, or null. A store that cannot answer means
       "nobody is signed in", never a crash. */
    async function find(token) {
        if (!token) return null;
        try {
            return await accountStore.getSession(token);
        } catch (err) {
            console.error('Could not read the session:', err.message);
            return null;
        }
    }

    async function close(token) {
        if (!token) return;
        try {
            await accountStore.deleteSession(token);
        } catch (err) {
            console.error('Could not delete the session:', err.message);
        }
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

    /* Drops expired sessions. Composition decides when to call it. */
    async function prune() {
        return accountStore.pruneSessions(now());
    }

    return {
        ttl: sessionTtl,
        open,
        find,
        close,
        accountId,
        getResearchRun,
        saveResearchRun,
        countResearchAttempts: (id, since) => accountStore.countResearchAttempts(id, since),
        addResearchAttempt: id => accountStore.addResearchAttempt(id),
        prune
    };
}

module.exports = { createSessions };
