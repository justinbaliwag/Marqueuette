/* =====================================================================
   ADAPTER — the server's account and source doors
   The only browser file that talks to the server about accounts.
   The page asks this plug; swap this file and the page never changes.
   ===================================================================== */

(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) { module.exports = factory(root); return; }
    root.WSTAdapters = root.WSTAdapters || {};
    const api = factory(root);
    root.WSTAdapters.createAccountGateway = api.createAccountGateway;
    root.WSTAdapters.createSourceInfo = api.createSourceInfo;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    const API = '/api/auth';

    /* One place for the request shape: cookies travel with it, JSON comes back,
       and a failed answer turns into an Error carrying the server's reason. */
    async function call(base, path, opts) {
        const res = await fetch(base + path, opts);
        let data = {};
        try { data = await res.json(); } catch (_) {}
        if (!res.ok) {
            throw Object.assign(new Error(data.reason || 'Request failed'), {
                data, status: res.status
            });
        }
        return data;
    }

    function postBody(body) {
        return {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(body || {})
        };
    }

    function createAccountGateway() {
        return {
            async session() {
                try {
                    const data = await call(API, '/me', { credentials: 'include' });
                    return (data && data.user) || null;
                } catch (_) {
                    return null;   // server not running: guest browsing still works
                }
            },
            async checkEmail(email) {
                try {
                    return await call(API, '/check-email', postBody({ email }));
                } catch (err) {
                    // A 4xx answer is a real verdict, not a broken server.
                    if (err && err.data && typeof err.data.ok === 'boolean') return err.data;
                    throw err;
                }
            },
            signIn(email, password) {
                return call(API, '/signin', postBody({ email, password }));
            },
            signUp(email, password, name) {
                return call(API, '/signup', postBody({ email, password, name }));
            },
            async signOut() {
                try { await call(API, '/signout', postBody({})); } catch (_) {}
                return true;
            },
            googleStartUrl() {
                return API + '/google/start';
            },
            async googleStatus() {
                try {
                    const data = await call(API, '/google-status', { credentials: 'include' });
                    return { available: !!data.available, reason: data.reason || '' };
                } catch (_) {
                    return { available: false, reason: '' };
                }
            },
            async history() {
                try {
                    return await call(API, '/history', { credentials: 'include' });
                } catch (_) {
                    return null;
                }
            },
            async rememberHistory(query, cat) {
                try { await call(API, '/history', postBody({ query, cat })); } catch (_) {}
                return true;
            },
            async clearHistory() {
                try { await call(API, '/history/clear', postBody({})); } catch (_) {}
                return true;
            },
            changePassword(currentPassword, newPassword) {
                return call(API, '/password', postBody({ currentPassword, newPassword }));
            },
            saveProfile(profile) {
                return call(API, '/profile', postBody(profile));
            }
        };
    }

    function createSourceInfo() {
        return {
            async info() {
                try {
                    return await call('', '/api/source', {});
                } catch (_) {
                    return { sample: true };
                }
            }
        };
    }

    return { createAccountGateway, createSourceInfo };
});
