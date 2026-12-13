/* ====================================================================
   BROWSER COMPOSITION
   --------------------------------------------------------------------
   The browser's composition root must wire every port, and the new
   storage and usage adapters must behave behind their ports even when the
   browser refuses storage or the server cannot answer.
   ==================================================================== */

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createLocalStore, createTabStore } = require('../js/adapters/browser-storage');
const { createUsageGateway } = require('../js/adapters/usage-gateway');
const { assertPort, PORTS } = require('../js/ports/ports');

test('the storage adapters fit the KeyValueStore port and fall back to memory', () => {
    /* Node has no localStorage, which is exactly a browser that refuses it. */
    const local = assertPort('KeyValueStore', createLocalStore());
    const tab = assertPort('KeyValueStore', createTabStore());
    assert.equal(local.getItem('k'), null);
    local.setItem('k', 1);
    assert.equal(local.getItem('k'), '1', 'values survive in memory when storage is refused');
    local.removeItem('k');
    assert.equal(local.getItem('k'), null);
    tab.setItem('view', 'compare');
    assert.equal(tab.getItem('view'), 'compare');
});

test('the storage adapter uses the browser store when there is one', () => {
    const data = {};
    globalThis.localStorage = {
        getItem: k => (k in data ? data[k] : null),
        setItem: (k, v) => { data[k] = v; },
        removeItem: k => { delete data[k]; }
    };
    try {
        const store = createLocalStore();
        store.setItem('guest', '1');
        assert.equal(data.guest, '1');
        assert.equal(store.getItem('guest'), '1');
    } finally {
        delete globalThis.localStorage;
    }
});

test('the usage gateway answers { usage, research } or rejects', async () => {
    const ok = createUsageGateway(async () => ({ ok: true, json: async () => ({ usage: { used: 5 }, research: null }) }));
    assert.deepEqual(await ok.read(), { usage: { used: 5 }, research: null });
    const down = createUsageGateway(async () => ({ ok: false, status: 503 }));
    await assert.rejects(down.read(), /usage 503/);
    assert.ok(assertPort('UsageGateway', ok));
});

test('the browser composition root wires every port onto window.WST', () => {
    const D = Object.assign({}, require('../js/domain/matchup.js'));
    const root = globalThis;
    root.WSTDomain = D;
    root.WSTPorts = { assertPort, PORTS };
    root.DemoData = require('../js/data/demo-data.js');
    root.WSTApp = {
        ...require('../js/application/compare.js'),
        ...require('../js/application/explain.js')
    };
    root.WSTAdapters = {
        ...require('../js/adapters/sample-source.js'),
        /* These two are browser-only files, so the test stands in for them. */
        createExplainGateway: () => ({ explain: async () => ({ ok: false }) }),
        createPostGateway: () => ({ findPosts: async () => [] }),
        ...require('../js/adapters/account-gateway.js'),
        createUsageGateway,
        createLocalStore,
        createTabStore
    };
    root.WST = {};
    root.fetch = async () => ({ ok: true, json: async () => ({}) });

    const bootstrap = require('../js/composition/app.js');
    const W = bootstrap();
    for (const name of ['source', 'compare', 'explain', 'account', 'sourceInfo', 'preferences', 'tabStore', 'usage']) {
        assert.ok(W[name], 'window.WST.' + name + ' is wired');
    }
    assert.equal(typeof W.preferences.getItem, 'function');
    assert.equal(typeof W.usage.read, 'function');
});
