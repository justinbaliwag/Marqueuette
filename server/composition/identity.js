/* ====================================================================
   IDENTITY WIRING (part of the composition root)
   --------------------------------------------------------------------
   Builds the whole sign-in side from its parts, once, and hands back the
   pieces the rest of the server needs:

     sessions   the HTTP session service ("who is signed in?")
     router     the HTTP login router mounted under /auth

   This is the only place that joins the account rules, the session
   rules, the real crypto and DNS, the Google adapter and the account
   store. The real crypto and DNS jobs are kept to one line each so the
   rules stay pure and easy to test.
   ==================================================================== */

const crypto = require('node:crypto');
const dns = require('node:dns').promises;

const { assertPort } = require('../ports/ports');
const { createEmailPolicy } = require('../use-cases/email-rules');
const { createPasswords } = require('../use-cases/passwords');
const { createAccounts } = require('../use-cases/accounts');
const { createSessions } = require('../use-cases/sessions');
const { createComparisonHistory } = require('../use-cases/comparison-history');
const { createSessionService } = require('../edge/session-service');
const { createAuthRouter } = require('../edge/auth-router');
const { createRateLimiter } = require('../edge/rate-limiter');
const { createGoogleIdentity } = require('../adapters/google-identity');

const realPlugs = {
    randomHex: bytes => crypto.randomBytes(bytes).toString('hex'),
    scryptHex: (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex'),
    timingSafeEqual: (a, b) => crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex')),
    resolveMx: domain => dns.resolveMx(domain),
    newAccountId: () => crypto.randomUUID()
};

const HOUR = 60 * 60 * 1000;

/**
 * @param {object} deps
 * @param {object} deps.accountStore  the AccountStore, already checked
 * @param {number} deps.sessionTtl    how long a session lives, in ms
 * @param {object} [deps.google]      { clientId, clientSecret, redirectUri }
 * @param {boolean} [deps.cookieSecure]  force the secure cookie flag
 * @param {object} [deps.identity]    a ready IdentityProvider (tests, other providers)
 * @param {object} [deps.plugs]       replace any real crypto/DNS job
 * @param {boolean} [deps.startTimers]  schedule housekeeping (default true)
 */
function buildIdentity({ accountStore, sessionTtl, google = {}, cookieSecure = false, identity, plugs = {}, startTimers = true } = {}) {
    const store = assertPort('AccountStore', accountStore);
    const real = { ...realPlugs, ...plugs };

    const { checkEmail } = createEmailPolicy({ resolveMx: real.resolveMx });
    const { hashPassword, verifyPassword } = createPasswords({
        randomHex: real.randomHex,
        scryptHex: real.scryptHex,
        timingSafeEqual: real.timingSafeEqual
    });

    const sessionRules = createSessions({ accountStore: store, newToken: real.randomHex, sessionTtl });
    const accounts = createAccounts({
        accountStore: store, checkEmail, hashPassword, verifyPassword, newAccountId: real.newAccountId
    });
    const history = createComparisonHistory({ accountStore: store, sessions: sessionRules });
    const provider = assertPort('IdentityProvider', identity || createGoogleIdentity(google));

    const sessions = createSessionService({ sessions: sessionRules, forceSecure: cookieSecure });
    const rateLimiter = createRateLimiter();
    const router = createAuthRouter({ sessions, accounts, history, identity: provider, rateLimiter });

    /* Housekeeping runs on a schedule chosen here, never as a side effect of
       loading a file. Neither timer keeps the process alive. */
    const timers = [];
    if (startTimers) {
        timers.push(setInterval(() => rateLimiter.sweep(), 60 * 1000));
        timers.push(setInterval(() => {
            sessionRules.prune().catch(err => console.error('Session cleanup:', err.message));
        }, HOUR));
        timers.forEach(timer => timer.unref());
    }

    return { sessions, router, accounts, checkEmail, stop: () => timers.forEach(clearInterval) };
}

module.exports = { buildIdentity };
