# Marqueuette — what the assessment says to fix, and what is still open

Checked against the code in this folder on the day this file was written.
Result: **items 1 to 6 are all fixed, and a second pass (items 7 to 13 below) closed every remaining gap.**

The frontend (`js/domain`, `js/application`, `js/ports`, `js/adapters`,
`js/composition`) does follow ports-and-adapters and needs no work.
The research backend (`server/use-cases`, `server/adapters`,
`server/composition`) is hexagonal in practice. The holes are the five
below plus the missing architecture test.

---

## 1. `explain-decision` reaches into the store itself  · FIXED

- **Where:** `server/use-cases/explain-decision.js`
- **Now:** line 14 `const store = require('../store');` and line 38
  `store.findPosts(query, 20)` inside `safeFind`.
- **Why it is wrong:** a use case should receive what it needs. This one
  fetches its own persistence, so the core cannot run without the real
  store and cannot be tested alone.
- **Fix:** export `createExplainDecision({ findPosts })` instead of the
  ready-made object. Pass `store.findPosts` in from
  `server/composition/app.js`, and give `edge/routes.js` the built use
  case through `createRoutes(...)` instead of requiring it at line 13.
- **Done:** `server/use-cases/explain-decision.js` no longer requires
  anything. It exports `createExplainDecision({ findPosts })`.
  `server/composition/app.js` builds it with `store.findPosts` and passes the
  built use case to `createRoutes(...)` as `explainDecision`, so
  `server/edge/routes.js` no longer requires it (it falls back to a plain
  "unavailable" answer when none is given). `require('../store')` under
  `server/use-cases/` now finds nothing, and `tests/architecture.test.js`
  runs explain with a fake reader.

## 2. No server-side ports  · FIXED

- **Where:** `server/` has no `ports/` folder (confirmed).
- **Now:** use cases take functions by name and nothing checks the shape.
  The frontend has `js/ports/ports.js` with `assertPort()`; the backend
  has only convention.
- **Fix:** add `server/ports/ports.js` mirroring the frontend: lists of
  required method names for `ModelGenerator`, `PostStore`, `AccountStore`,
  `ResearchSource`. Run `assertPort()` on each in
  `server/composition/app.js` before wiring.
- **Done:** `server/ports/ports.js` mirrors the frontend. It names the
  required methods for `PostStore`, `AccountStore`, `ModelGenerator` and
  `ResearchSource`, and exports `assertPort(name, obj)`, which throws a
  message naming the missing methods. `server/composition/app.js` runs it on
  the built post store, the account store and the model generator before the
  app is served: `require('./server/composition/app')` fails at startup when
  a plug does not fit. `assertPort('PostStore', { findPosts() {} })` throws
  `PostStore is missing: stats`.

## 3. The store chooses itself when the module loads  · FIXED

- **Where:** `server/store/index.js` (whole file) and
  `server/store/account-store.js` (lines 481 and 486 — `settings` and `pg`
  required partway down the file).
- **Now:** `store/index.js` reads `settings.databaseUrl` at require time and
  swaps its own `module.exports`. That is a side effect of loading a file,
  which is the composition root's job.
- **Fix:** move the choice into `server/composition/app.js` — read settings
  there and require either `post-store` or `postgres-store`, then pass the
  chosen store down to routes, auth and use cases.
- **Done:** `server/store/index.js` exports `createStore({ databaseUrl })`
  and decides nothing when loaded. `server/composition/app.js` reads
  `settings.databaseUrl` once, calls `createStore(...)`, checks it against the
  `PostStore` port and passes the chosen store to `createRoutes` as
  `postStore` — so `server/edge/routes.js` no longer requires `../store` at
  all (it answers "unavailable" when no store is given).
  `server/auth.js` no longer calls `createAccountStore()` at load either: it
exports `createAuthRouter({ accountStore })`, and composition builds the
  account store and hands it in. A test can now pass a fake store without
  touching settings or the environment.

## 4. `auth.js` is one 687-line module with no layer  · FIXED

- **Where:** `server/auth.js`
- **Was:** 619 lines holding the Express router, crypto, DNS lookups and
  account rules in one file.
- **Now:** it is a ~130-line assembly point. Each job lives on its own:
  - `server/use-cases/email-rules.js` — is this a real inbox? Pure rules;
    the mail lookup is handed in (no `dns`, no `require` at all).
  - `server/use-cases/passwords.js` — scramble and check a password. Pure
    rules; the scrypt and constant-time compare are handed in.
  - `server/edge/session-service.js` — the signed-in session, its cookie,
    and what is filed under the account (history, saved research).
  - `server/edge/auth-router.js` — the HTTP routes only. It loads express
    and a sibling use case, nothing else: no settings file, no store, no
    DNS. Google's ID token check sits here, because crypto is an edge tool.
  - `server/auth.js` — `createAuth({ accountStore })` returns the session
    service and the router. Composition builds it once.
- **Done:** `server/composition/app.js` builds the login through
  `createAuth({ accountStore })` and passes `identity.sessions` to the edge
  and to the research limit, so the edge no longer receives the whole auth
  module — just the session service it needs. `tests/auth-login.test.js`
  runs the real sign-up → sign-in → password → profile → history → sign-out
  path over HTTP against a fake in-memory store, and checks the guests who
  must be turned away, so the rules can now be changed with a net under them.

## 5. `edge/routes.js` talks to `auth` and `store` directly  · FIXED

- **Where:** `server/edge/routes.js`
- **Was:** it required `../config/settings`, `../store` and the explain use
  case itself, and used the auth module's `currentUser`, `accountId`,
  `getResearchRun` and `saveResearchRun` inline.
- **Done:** the edge now loads nothing but express, `node:crypto` (to mint a
  request id) and sibling use cases. It receives everything from the wiring
  file: `createRoutes(sessions, { answerQuestion, postQueries,
  explainDecision, authRouter, researchAccess, usage, researchLimit, source,
  questionMaxLength })`.
  Posts and counts travel through `server/use-cases/post-queries.js`
  (`createPostQueries({ postStore })`), so the edge never names a store.
  The source label and the question cap are read once in
  `server/composition/app.js` and passed in; the login router arrives as
  `authRouter`. `tests/architecture.test.js` now checks the `edge/` folder too
  and fails if it loads express-substitutes, a store, settings or the auth
  module.

## 6. No architecture test to stop the drift coming back  · FIXED

- **Where:** `tests/` — 19 files, none of them architecture tests (checked).
- **Done:** `tests/architecture.test.js` reads every file under
  `server/use-cases/` and `js/domain/` and fails if one requires `express`,
  `pg`, `fs`, `crypto`, `dns`, `http`, `https`, or anything under an
  `adapters/` or `store/` folder. It also checks the explain factory, and
  carries a self-check proving a bad `require` is really caught.

---

## Suggested order

All six items are done. The login split (item 4) left three shared pieces in
place for the move to Keycloak with OIDC: `createAuth({ accountStore })` can be
swapped for an identity adapter, the edge only asks `sessions` who is signed in,
and the frontend already has `AccountGateway`. With Kong in front, token checks
would happen at the gateway and the app would only need an adapter that reads
the verified identity.

---

## Second pass: what was still open after items 1 to 6  · ALL FIXED

| # | Gap found | Now |
|---|---|---|
| 7 | `edge/auth-router.js` held the account rules (sign-up, sign-in, password, profile, history) | Rules are in `use-cases/accounts.js` and `use-cases/comparison-history.js`. The router only reads the request, calls them and maps a result `code` to a status. |
| 8 | `server/auth.js` sat outside every layer, read settings and hid a lazy singleton | Deleted. `server/composition/identity.js` builds the login once. Nothing loose is left in `server/` except `index.js`. |
| 9 | `ResearchSource` port was a dead list matching nothing | Replaced by `ResearchSources` (the six real sources `answer-question` reads) and checked in composition, plus an `IdentityProvider` port for sign-in. |
| 10 | Composition built everything at load time and held HTTP details | `createApp({ config, store, accountStore, identityProvider, usage, ... })` builds on demand and every plug can be replaced. Headers and static files moved to `edge/web-shell.js`. |
| 11 | Config loaded a use case; session rules and crypto lived in the edge; Google token checks lived in the router | `config/settings.js` loads nothing from the core. Session rules are in `use-cases/sessions.js` (the edge keeps only the cookie). Google specifics are in `adapters/google-identity.js`. The edge loads express only. |
| 12 | Architecture test only guarded `use-cases`, `domain` and `edge` | It now checks every server layer's allowed dependencies, that only composition reads settings, that nothing starts a timer at load time, and that the browser core and UI scripts never touch `fetch`, storage or `WSTAdapters`. |
| 13 | `js/script.js` and `js/auth.js` called `fetch` and `localStorage` directly | New ports `UsageGateway` and `KeyValueStore` with adapters `js/adapters/usage-gateway.js` and `js/adapters/browser-storage.js`, wired in `js/composition/app.js` as `WST.usage`, `WST.preferences` and `WST.tabStore`. |

Behaviour changes worth knowing: a Google sign-in now checks the email rules
*before* saving the account (it used to save first, then check). Everything
else behaves as before.
