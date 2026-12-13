/* =====================================================================
   SERVER PORTS — the shape every plug must fit
   ---------------------------------------------------------------------
   A port is a written promise about what a plug (a store, a model, a
   source) must answer. This file mirrors js/ports/ports.js on the server
   side: nothing here runs a request. It only names the methods, so the
   wiring file can check a plug once at startup instead of finding out
   from the first visitor's error.
   ===================================================================== */

'use strict';

/* The written promises, named in one place so every plug is checked
   against the same list. */
const PORTS = {
    /* Where cleaned posts live. Both post-store and postgres-store fit. */
    PostStore: ['findPosts', 'stats'],
    /* Where accounts, sessions, history and research runs live. */
    AccountStore: [
        'findUser', 'insertUser', 'updateUser',
        'getSession', 'saveSession', 'deleteSession', 'pruneSessions',
        'listHistory', 'addHistory', 'clearHistory',
        'getResearchRun', 'saveResearchRun', 'deleteResearchRun',
        'countResearchAttempts', 'addResearchAttempt'
    ],
    /* One model that turns a prompt into text. */
    ModelGenerator: ['generate'],
    /* Everything the research answer use case reads from: one function per
       outside source. loadUsageShare is optional and is not listed. */
    ResearchSources: ['search', 'loadExtracts', 'loadFacts', 'searchNews', 'searchDiscussions', 'compareAttention'],
    /* The outside sign-in provider (Google today, Keycloak/OIDC tomorrow). */
    IdentityProvider: ['ready', 'missing', 'newState', 'authorizationUrl', 'profileFromCode']
};

/* Names the missing methods instead of failing on the first request. */
function assertPort(name, obj, methods) {
    const wanted = methods || PORTS[name] || [];
    if (!obj) throw new Error(`${name} is missing: ${wanted.join(', ')} (nothing was given)`);
    const missing = wanted.filter(m => typeof obj[m] !== 'function');
    if (missing.length) {
        throw new Error(`${name} is missing: ${missing.join(', ')}`);
    }
    return obj;
}

module.exports = { assertPort, PORTS };
