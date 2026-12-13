/* ====================================================================
   ACCOUNT IDENTITY (one place that assembles the login)
   --------------------------------------------------------------------
   This file used to be one 600-line module holding the Express router,
   crypto, DNS lookups and account rules together. It is now the small
   assembly point, and each job lives where it belongs:

     use-cases/email-rules.js     is this a real inbox? (pure rules)
     use-cases/passwords.js       scramble and check a password (pure rules)
     edge/session-service.js      the signed-in session and its account
     edge/auth-router.js          the HTTP routes for accounts and login

   Nothing is chosen when a file loads: composition builds the account
   store once and hands it in here, and this file wires the parts
   together. createAuth(...) returns the session service (what the rest of
   the server asks "who is this?") and the router (what the web edge
   mounts).
   ==================================================================== */

const crypto = require('node:crypto');
const dns = require('node:dns').promises;

const settings = require('./config/settings');
const { assertPort } = require('./ports/ports');
const { createEmailPolicy } = require('./use-cases/email-rules');
const { createPasswords } = require('./use-cases/passwords');
const { createSessionService } = require('./edge/session-service');
const { createAuthRouter } = require('./edge/auth-router');

/* The real crypto and DNS jobs, kept to one line each so the rules above
   stay pure and easy to test. */
const realPlugs = {
    randomHex: bytes => crypto.randomBytes(bytes).toString('hex'),
    scryptHex: (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex'),
    timingSafeEqual: (a, b) => crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex')),
    resolveMx: domain => dns.resolveMx(domain),
    newAccountId: () => crypto.randomUUID()
};

/**
 * Build the whole login: the session service the rest of the server asks
 * "who is signed in?", and the HTTP router the web edge mounts under /auth.
 * @param {{ accountStore: object }} plugs handed in by composition
 */
function createAuth({ accountStore, sessionTtl, google = settings.google, plugs = {} } = {}) {
    if (!accountStore) throw new Error('createAuth needs an account store.');

    const real = { ...realPlugs, ...plugs };
    const store = assertPort('AccountStore', accountStore);

    const { checkEmail } = createEmailPolicy({ resolveMx: real.resolveMx });
    const { hashPassword, verifyPassword } = createPasswords({
        randomHex: real.randomHex,
        scryptHex: real.scryptHex,
        timingSafeEqual: real.timingSafeEqual
    });

    const sessions = createSessionService({
        accountStore: store,
        sessionTtl: sessionTtl || require('./store/account-store').SESSION_TTL
    });

    /* The name and picture saved in Settings ride along with every answer,
       so signing in again shows the same profile without a page reload. */
    async function sessionUser(session) {
        const base = { email: session.email, name: session.name };
        try {
            const user = await store.findUser({ email: session.email });
            if (user) {
                base.name = user.name || base.name;
                base.first = user.first || '';
                base.last = user.last || '';
                base.img = user.avatar || '';
            } else {
                base.first = '';
                base.last = '';
                base.img = '';
            }
        } catch (err) {
            console.error('Could not read the profile:', err.message);
        }
        return base;
    }

    const router = createAuthRouter({
        sessions,
        accountStore: store,
        checkEmail,
        hashPassword,
        verifyPassword,
        newAccountId: real.newAccountId,
        sessionUser,
        google
    });

    sessions.startCleanup();

    return { sessions, router, checkEmail };
}

/* Composition builds the real login once. A plain `require('./auth')` from a
   test or a script still gets a working one, built from the default account
   store, without choosing the store inside this module's load path. */
let built = null;
function defaultAuth() {
    if (!built) {
        const { createAccountStore, SESSION_TTL } = require('./store/account-store');
        built = createAuth({ accountStore: createAccountStore(), sessionTtl: SESSION_TTL });
    }
    return built;
}

module.exports = {
    createAuth,
    /* Kept for callers that only want the routes, built on first use. */
    get router() { return defaultAuth().router; },
    createAuthRouter: plugs => createAuth(plugs).router,
    currentUser: req => defaultAuth().sessions.currentUser(req),
    accountId: session => defaultAuth().sessions.accountId(session),
    getResearchRun: (session, runId) => defaultAuth().sessions.getResearchRun(session, runId),
    saveResearchRun: (session, entry) => defaultAuth().sessions.saveResearchRun(session, entry),
    countResearchAttempts: (accountId, since) => defaultAuth().sessions.countResearchAttempts(accountId, since),
    addResearchAttempt: accountId => defaultAuth().sessions.addResearchAttempt(accountId)
};
