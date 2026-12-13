/* ====================================================================
   ACCOUNT RULES, SESSIONS, HISTORY, GOOGLE ADAPTER, PORTS
   --------------------------------------------------------------------
   These run the use cases with plain fakes: no Express, no cookies, no
   crypto and no network. That is the point of moving the rules out of
   the HTTP router.
   ==================================================================== */

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createAccounts } = require('../server/use-cases/accounts');
const { createSessions } = require('../server/use-cases/sessions');
const { createComparisonHistory } = require('../server/use-cases/comparison-history');
const { createGoogleIdentity } = require('../server/adapters/google-identity');
const { assertPort, PORTS } = require('../server/ports/ports');

function memoryStore() {
    const users = new Map(), sessions = new Map(), history = new Map(), runs = new Map();
    return {
        users, sessions,
        async findUser({ email, googleId }) {
            if (email && users.has(email)) return { ...users.get(email) };
            for (const u of users.values()) if (googleId && u.googleId === googleId) return { ...u };
            return null;
        },
        async insertUser(u) { users.set(u.email, { ...u }); return { ...u }; },
        async updateUser(u) { users.set(u.email, { ...u }); return { ...u }; },
        async getSession(t) { return sessions.get(t) || null; },
        async saveSession(t, s) { sessions.set(t, s); },
        async deleteSession(t) { sessions.delete(t); },
        async pruneSessions(now) { for (const [t, s] of sessions) if (now - s.createdAt > 1000) sessions.delete(t); },
        async listHistory(id, n) { return (history.get(id) || []).slice(0, n); },
        async addHistory(id, e) { history.set(id, [e, ...(history.get(id) || [])]); },
        async clearHistory(id) { history.delete(id); },
        async getResearchRun(id, run) { return runs.get(id + '/' + run) || null; },
        async saveResearchRun(id, e) { runs.set(id + '/' + e.runId, e); return e; },
        async deleteResearchRun(id, run) { return runs.delete(id + '/' + run); },
        async countResearchAttempts() { return 0; },
        async addResearchAttempt() {}
    };
}

function build(store = memoryStore(), checkEmail = async () => ({ ok: true })) {
    let n = 0;
    return {
        store,
        accounts: createAccounts({
            accountStore: store,
            checkEmail,
            hashPassword: p => 'hash:' + p,
            verifyPassword: (p, h) => h === 'hash:' + p,
            newAccountId: () => 'id-' + (++n)
        })
    };
}

test('sign up enforces the password and email rules, then stores only a hash', async () => {
    const { accounts, store } = build(undefined, async e => e.endsWith('@bad.test') ? { ok: false, reason: 'blocked' } : { ok: true });

    assert.equal((await accounts.signUp({ email: 'a@x.com', password: 'short' })).code, 'weak-password');
    assert.deepEqual(await accounts.signUp({ email: 'a@bad.test', password: 'longenough1' }),
        { ok: false, code: 'bad-email', reason: 'blocked' });

    const made = await accounts.signUp({ email: '  Ana@X.com ', password: 'longenough1', name: '' });
    assert.equal(made.ok, true);
    assert.equal(made.user.email, 'ana@x.com', 'the email is written down in lower case');
    assert.equal(made.user.name, 'ana', 'no name falls back to the part before the @');
    assert.equal(store.users.get('ana@x.com').passwordHash, 'hash:longenough1');

    assert.equal((await accounts.signUp({ email: 'ana@x.com', password: 'longenough1' })).code, 'email-taken');
});

test('sign in gives one answer for a missing account and a wrong password', async () => {
    const { accounts } = build();
    await accounts.signUp({ email: 'ana@x.com', password: 'longenough1' });

    const wrong = await accounts.signIn({ email: 'ana@x.com', password: 'nope' });
    const missing = await accounts.signIn({ email: 'who@x.com', password: 'longenough1' });
    assert.equal(wrong.code, 'bad-credentials');
    assert.deepEqual(wrong, missing, 'nobody can probe which emails have an account');
    assert.equal((await accounts.signIn({ email: 'ana@x.com', password: 'longenough1' })).ok, true);
});

test('changing a password needs the current one, except for a Google-only account', async () => {
    const { accounts, store } = build();
    await accounts.signUp({ email: 'ana@x.com', password: 'longenough1' });

    assert.equal((await accounts.changePassword({ email: 'ana@x.com', currentPassword: 'bad', newPassword: 'brandnew123' })).code, 'wrong-password');
    assert.equal((await accounts.changePassword({ email: 'ana@x.com', currentPassword: 'longenough1', newPassword: 'short' })).code, 'weak-password');
    assert.equal((await accounts.changePassword({ email: 'ana@x.com', currentPassword: 'longenough1', newPassword: 'brandnew123' })).ok, true);
    assert.equal(store.users.get('ana@x.com').passwordHash, 'hash:brandnew123');

    await accounts.signInWithIdentity({ email: 'gia@x.com', subject: 'g-1', name: 'Gia' });
    assert.equal((await accounts.changePassword({ email: 'gia@x.com', newPassword: 'firstpassword1' })).ok, true, 'the first password is free');
});

test('profile rules: a name is required, the picture must be a small PNG, JPEG or GIF', async () => {
    const { accounts } = build();
    await accounts.signUp({ email: 'ana@x.com', password: 'longenough1' });
    const base = { email: 'ana@x.com', first: 'Ana', last: 'Cruz' };

    assert.equal((await accounts.updateProfile({ ...base, first: ' ' })).code, 'name-required');
    assert.equal((await accounts.updateProfile({ ...base, img: 'data:text/html;base64,AAA' })).code, 'bad-image');
    assert.equal((await accounts.updateProfile({ ...base, img: 'data:image/png;base64,' + 'A'.repeat(2 * 1024 * 1024) })).code, 'image-too-large');
    const saved = await accounts.updateProfile({ ...base, img: 'data:image/png;base64,AAAA' });
    assert.equal(saved.ok, true);
    assert.equal(saved.user.name, 'Ana Cruz');
});

test('an identity provider sign-in links, creates, and still obeys the email rules', async () => {
    const { accounts, store } = build(undefined, async e => e.endsWith('@bad.test') ? { ok: false, reason: 'blocked' } : { ok: true });

    const blocked = await accounts.signInWithIdentity({ email: 'x@bad.test', subject: 's1', name: 'X' });
    assert.equal(blocked.ok, false);
    assert.equal(store.users.size, 0, 'a blocked domain is refused before an account is saved');

    const first = await accounts.signInWithIdentity({ email: 'gia@x.com', subject: 's2', name: 'Gia' });
    assert.equal(first.user.provider, 'google');

    await accounts.signUp({ email: 'old@x.com', password: 'longenough1' });
    const linked = await accounts.signInWithIdentity({ email: 'old@x.com', subject: 's3', name: 'Old' });
    assert.equal(store.users.get('old@x.com').googleId, 's3', 'the existing local account is linked once');
    assert.equal(linked.ok, true);
});

test('a store that is down becomes a plain code, never a crash', async () => {
    const store = memoryStore();
    store.findUser = async () => { throw new Error('db down'); };
    const { accounts } = build(store);
    const origError = console.error; console.error = () => {};
    try {
        assert.equal((await accounts.signIn({ email: 'a@x.com', password: 'x' })).code, 'store-unavailable');
        assert.equal((await accounts.signUp({ email: 'a@x.com', password: 'longenough1' })).code, 'store-unavailable');
    } finally { console.error = origError; }
});

test('sessions: open, find, close and prune use only the store and a token maker', async () => {
    const store = memoryStore();
    let clock = 1000;
    const sessions = createSessions({ accountStore: store, newToken: () => 'tok-' + clock, sessionTtl: 5000, now: () => clock });

    const token = await sessions.open({ id: 'u1', email: 'a@x.com', name: 'A' });
    assert.equal(token, 'tok-1000');
    assert.equal((await sessions.find(token)).email, 'a@x.com');
    assert.equal(await sessions.find(''), null);
    assert.equal(await sessions.accountId({ id: 'u1' }), 'u1');

    clock = 9000;
    await sessions.prune();
    assert.equal(await sessions.find(token), null, 'an old session is pruned');

    const t2 = await sessions.open({ id: 'u1', email: 'a@x.com', name: 'A' });
    await sessions.close(t2);
    assert.equal(await sessions.find(t2), null);
});

test('comparison history validates what it keeps and hides missing research', async () => {
    const store = memoryStore();
    const sessions = { accountId: async s => s.id, getResearchRun: async () => null };
    const history = createComparisonHistory({ accountStore: store, sessions });
    const who = { id: 'u1' };

    assert.equal((await history.add(who, { query: 'a' })).code, 'query-too-short');
    assert.equal((await history.add(who, { query: 'Jollibee', cat: 'weird' })).ok, true);
    assert.deepEqual((await history.list(who)).history, [{ query: 'Jollibee', cat: 'brand' }]);
    assert.equal((await history.getResearch(who, 'not-an-id')).code, 'not-found');
    assert.equal((await history.getResearch(who, '11111111-1111-4111-8111-111111111111')).code, 'not-found');
    assert.equal((await history.clear(who)).ok, true);
    assert.deepEqual((await history.list(who)).history, []);
});

test('the Google adapter says what is missing and builds the sign-in address', () => {
    const off = createGoogleIdentity({});
    assert.equal(off.ready(), false);
    assert.deepEqual(off.missing(), ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']);

    const on = createGoogleIdentity({ clientId: 'cid', clientSecret: 'sec', redirectUri: 'http://localhost/cb' });
    assert.equal(on.ready(), true);
    const url = new URL(on.authorizationUrl('state123'));
    assert.equal(url.searchParams.get('client_id'), 'cid');
    assert.equal(url.searchParams.get('state'), 'state123');
    assert.equal(url.searchParams.get('scope'), 'openid email profile');
    assert.match(on.newState(), /^[0-9a-f]{48}$/);
    assert.doesNotMatch(url.toString(), /sec/, 'the client secret never goes in the address');
});

test('the Google adapter never trusts a malformed or wrongly signed token', async () => {
    const on = createGoogleIdentity({ clientId: 'cid', clientSecret: 'sec', fetchImpl: async () => ({ ok: true, json: async () => ({ keys: [] }) }) });
    await assert.rejects(on.verifyIdToken('not.a-jwt'), /./);
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    await assert.rejects(on.verifyIdToken(`${b64({ alg: 'none' })}.${b64({})}.x`), /algorithm/);
    await assert.rejects(on.verifyIdToken(`${b64({ alg: 'RS256', kid: 'k' })}.${b64({})}.x`), /key not found/);
});

test('server ports name real methods and reject a plug that does not fit', () => {
    assert.deepEqual(PORTS.ResearchSources.slice().sort(),
        ['compareAttention', 'loadExtracts', 'loadFacts', 'search', 'searchDiscussions', 'searchNews']);
    assert.throws(() => assertPort('ResearchSources', { search() {} }), /loadExtracts/);
    assert.throws(() => assertPort('IdentityProvider', {}), /authorizationUrl/);
    assert.ok(assertPort('IdentityProvider', createGoogleIdentity({})));
});

test('createApp builds on demand with fakes and touches nothing real', async () => {
    const express = require('express');
    const { createApp } = require('../server/composition/app');
    const store = memoryStore();
    const app = createApp({
        config: { ...require('../server/config/settings'), databaseUrl: '', questionAnsweringEnabled: false },
        store: { findPosts: async () => [], stats: async () => ({ total: 0 }), kind: 'fake' },
        accountStore: store,
        startTimers: false
    });
    const server = app.listen(0);
    await new Promise(r => server.once('listening', r));
    try {
        const base = 'http://127.0.0.1:' + server.address().port;
        const res = await fetch(base + '/api/auth/signup', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'ana@gmail.com', password: 'longenough1' })
        });
        assert.equal(res.status, 201);
        assert.ok(store.users.has('ana@gmail.com'), 'the account landed in the injected store, not a file');
        assert.equal((await fetch(base + '/nope')).status, 404);
        assert.equal((await fetch(base + '/')).headers.get('x-frame-options'), 'DENY');
    } finally {
        app.locals.stop();
        await new Promise(r => server.close(r));
    }
});
