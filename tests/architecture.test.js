/* ====================================================================
   ARCHITECTURE TEST
   --------------------------------------------------------------------
   The core of this app (the use cases on the server and the domain rules
   in the browser) must not know about the outside world: no web server,
   no database, no file system, no crypto, no DNS, no adapters.

   The HTTP edge is checked too: it may speak HTTP, but it must never
   load a store, a settings file, crypto or timers by itself.

   Beyond the core, the whole server and the whole browser app are checked
   for the direction of their dependencies: only composition reads settings,
   adapters and stores never load a use case, and the browser's UI scripts
   reach the network and storage only through ports.

   This test reads the real source files and fails if one of them starts
   reaching for those things, so a shortcut added in a hurry cannot
   quietly undo the layering later.
   ==================================================================== */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/* The folders that make up the core, plus the HTTP edge. */
const CORE_FOLDERS = [
    path.join(ROOT, 'server', 'use-cases'),
    path.join(ROOT, 'js', 'domain'),
    path.join(ROOT, 'server', 'edge')
];

/* The edge is the only layer allowed to load the web framework. Crypto, DNS
   and files stay out: identity, sessions and ids arrive from composition. */
const EDGE_ALLOWED_MODULES = ['express'];

/* The edge gets settings, session rules and stores handed in by composition,
   so it never loads a settings file, a store folder or the auth module. */
const EDGE_FORBIDDEN_PATHS = ['/config/', '/store/'];
const EDGE_FORBIDDEN_NAMES = ['auth', 'auth.js'];

/* What the core may never load. Each entry is the module name as written in
   a require, without the node: prefix. */
const FORBIDDEN_MODULES = ['express', 'pg', 'fs', 'crypto', 'dns', 'http', 'https'];

/* Path fragments that mean "an adapter" or "a store": the core gets those
   handed in, it does not fetch them itself. */
const FORBIDDEN_PATHS = ['/adapters/', '/store/'];

/* Matches require('...') and import ... from '...' in both quote styles. */
const REQUIRE_RE = /(?:require\(\s*|from\s+)(['"])([^'"]+)\1\s*\)?/g;

/**
 * Pull every module specifier out of one source string.
 * @param {string} source
 * @returns {string[]}
 */
function specifiersOf(source) {
    const found = [];
    REQUIRE_RE.lastIndex = 0;
    let match;
    while ((match = REQUIRE_RE.exec(source)) !== null) found.push(match[2]);
    return found;
}

/**
 * The specifiers a core file is not allowed to use, with the reason.
 * @param {string[]} specifiers
 * @returns {{ specifier: string, reason: string }[]}
 */
function violationsIn(specifiers) {
    const bad = [];
    for (const spec of specifiers) {
        const bare = spec.replace(/^node:/, '');
        const normalised = spec.replace(/\\/g, '/');

        if (FORBIDDEN_MODULES.includes(bare)) {
            bad.push({ specifier: spec, reason: 'the core must not load ' + bare + ' itself' });
            continue;
        }
        if (FORBIDDEN_PATHS.some(fragment => ('/' + normalised + '/').includes(fragment))) {
            bad.push({ specifier: spec, reason: 'the core receives adapters and stores, it does not load them' });
        }
    }
    return bad;
}

/**
 * The same check, told which folder the file sits in. The edge may load
 * express, but nothing that names a store, settings or the auth module.
 * @param {string[]} specifiers
 * @param {string} folderName
 * @returns {{ specifier: string, reason: string }[]}
 */
function violationsByFolder(specifiers, folderName) {
    const bad = [];
    const isEdge = folderName === 'edge';

    for (const spec of specifiers) {
        const bare = spec.replace(/^node:/, '');
        const normalised = spec.replace(/\\/g, '/');
        const asFolder = '/' + normalised + '/';
        const name = normalised.split('/').pop();

        if (FORBIDDEN_MODULES.includes(bare) && !(isEdge && EDGE_ALLOWED_MODULES.includes(bare))) {
            bad.push({ specifier: spec, reason: 'this layer must not load ' + bare + ' itself' });
            continue;
        }
        if (FORBIDDEN_PATHS.some(fragment => asFolder.includes(fragment))) {
            bad.push({ specifier: spec, reason: 'it receives adapters and stores, it does not load them' });
            continue;
        }
        if (isEdge && (EDGE_FORBIDDEN_PATHS.some(fragment => asFolder.includes(fragment))
            || EDGE_FORBIDDEN_NAMES.includes(name))) {
            bad.push({ specifier: spec, reason: 'the edge receives settings, session rules and stores from composition' });
        }
    }
    return bad;
}

/**
 * Read every .js file in a folder (not recursive: the core is flat).
 * @param {string} folder
 * @returns {{ file: string, source: string }[]}
 */
function sourcesIn(folder) {
    return fs.readdirSync(folder)
        .filter(name => name.endsWith('.js'))
        .map(name => ({
            file: path.join(folder, name),
            source: fs.readFileSync(path.join(folder, name), 'utf8')
        }));
}

test('the core never loads a driver, a store or an adapter', () => {
    const failures = [];

    for (const folder of CORE_FOLDERS) {
        const folderName = folder.split(path.sep).pop();
        for (const { file, source } of sourcesIn(folder)) {
            for (const bad of violationsByFolder(specifiersOf(source), folderName)) {
                failures.push(path.relative(ROOT, file) + " requires '" + bad.specifier + "': " + bad.reason);
            }
        }
    }

    assert.deepEqual(failures, [], 'The core reached outside its layer:\n  ' + failures.join('\n  '));
});

test('a bad require would be caught (the checker is not toothless)', () => {
    const bad = violationsIn([
        'express',
        'node:crypto',
        'pg',
        'node:fs',
        '../../adapters/statcounter',
        './verify-research-claims',
        '../ports/ports'
    ]);

    assert.deepEqual(
        bad.map(b => b.specifier),
        ['express', 'node:crypto', 'pg', 'node:fs', '../../adapters/statcounter'],
        'sibling requires stay allowed; outside ones must be flagged'
    );

    /* The edge may speak HTTP, but it may not reach a store, settings or the
       auth module: that check is proven to bite as well. */
    assert.deepEqual(
        violationsByFolder(['express', '../store', '../auth', '../config/settings', 'node:crypto'], 'edge')
            .map(b => b.specifier),
        ['../store', '../auth', '../config/settings', 'node:crypto'],
        'the edge may load express only, and nothing naming a store, auth, settings or crypto'
    );
});

test('the HTTP edge takes its session rules and its posts from composition', () => {
    const edge = fs.readFileSync(path.join(ROOT, 'server', 'edge', 'routes.js'), 'utf8');
    const bad = violationsByFolder(specifiersOf(edge), 'edge');

    assert.deepEqual(
        bad.map(b => b.specifier + ' (' + b.reason + ')'),
        [],
        'The edge reached outside its layer:\n  ' + bad.map(b => b.specifier).join('\n  ')
    );
    assert.ok(/function createRoutes/.test(edge), 'the edge still exports createRoutes');
});

test('the explain use case is built with its reader instead of loading one', () => {
    const source = fs.readFileSync(path.join(ROOT, 'server', 'use-cases', 'explain-decision.js'), 'utf8');

    assert.ok(
        !specifiersOf(source).length,
        'explain-decision.js must require nothing at all'
    );
    assert.ok(
        /function createExplainDecision/.test(source),
        'explain-decision.js must export a factory that takes findPosts'
    );
});

/* ------------------------------------------------------------------ */
/* Direction of dependencies across the whole server                   */
/* ------------------------------------------------------------------ */

const SERVER = path.join(ROOT, 'server');

/* Every .js file under a folder, recursively. */
function allFiles(folder) {
    const out = [];
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) out.push(...allFiles(full));
        else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
}

/* The layer a server file belongs to: the folder right under server/. */
const layerOf = file => path.relative(SERVER, file).split(path.sep)[0];

/* The layer a relative require points into, or null for a bare module. */
function targetLayer(file, specifier) {
    if (!specifier.startsWith('.')) return null;
    const target = path.resolve(path.dirname(file), specifier);
    const rel = path.relative(SERVER, target);
    if (rel.startsWith('..')) return null;
    return rel.split(path.sep)[0];
}

/* Which layers each layer may load. Anything else is an upward or sideways
   reach that the composition root is supposed to do instead. */
const MAY_LOAD = {
    'use-cases': ['use-cases', 'ports'],
    adapters: ['adapters', 'ports'],
    store: ['store', 'ports'],
    edge: ['edge', 'use-cases', 'ports'],
    ports: ['ports'],
    config: ['config']
};

test('every server layer only loads the layers it is allowed to', () => {
    const failures = [];
    for (const file of allFiles(SERVER)) {
        const layer = layerOf(file);
        const allowed = MAY_LOAD[layer];
        if (!allowed) continue;                       // composition and index.js load anything
        for (const spec of specifiersOf(fs.readFileSync(file, 'utf8'))) {
            const target = targetLayer(file, spec);
            if (target && !allowed.includes(target)) {
                failures.push(path.relative(ROOT, file) + " (" + layer + ") loads '" + spec + "' (" + target + ')');
            }
        }
    }
    assert.deepEqual(failures, [], 'Layers reached the wrong way:\n  ' + failures.join('\n  '));
});

test('only the composition root reads settings', () => {
    const failures = [];
    for (const file of allFiles(SERVER)) {
        const layer = layerOf(file);
        if (layer === 'composition' || layer === 'config' || layer === 'index.js') continue;
        for (const spec of specifiersOf(fs.readFileSync(file, 'utf8'))) {
            if (/(^|\/)settings$/.test(spec)) failures.push(path.relative(ROOT, file) + " loads '" + spec + "'");
        }
    }
    assert.deepEqual(failures, [], 'Settings must be handed in by composition:\n  ' + failures.join('\n  '));
});

test('nothing sits loose in server/ except the entry point', () => {
    const loose = fs.readdirSync(SERVER, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.js') && entry.name !== 'index.js')
        .map(entry => entry.name);
    assert.deepEqual(loose, [], 'Every file belongs to a layer. Loose files: ' + loose.join(', '));
});

test('loading a server module starts nothing (no timers at load time)', () => {
    const failures = [];
    for (const file of allFiles(SERVER)) {
        const layer = layerOf(file);
        if (layer === 'composition' || layer === 'index.js') continue;
        const source = fs.readFileSync(file, 'utf8');
        /* A timer is fine inside a function; a top-level one starts at require. */
        for (const line of source.split('\n')) {
            if (/^(setInterval|setTimeout)\(/.test(line) || /^[\w.]+\.startCleanup\(\)/.test(line)) {
                failures.push(path.relative(ROOT, file) + ': ' + line.trim());
            }
        }
    }
    assert.deepEqual(failures, [], 'Timers must be started by composition:\n  ' + failures.join('\n  '));
});

/* ------------------------------------------------------------------ */
/* The browser app                                                     */
/* ------------------------------------------------------------------ */

const JS = path.join(ROOT, 'js');

/* Source with comments removed, so a sentence about fetch() is not a call. */
function code(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map(line => line.replace(/(^|\s)\/\/.*$/, ''))
        .join('\n');
}

/* What only an adapter may touch: the network, storage and the DOM. */
const OUTSIDE_WORLD = [
    [/\bfetch\s*\(/, 'fetch()'],
    [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
    [/\blocalStorage\b/, 'localStorage'],
    [/\bsessionStorage\b/, 'sessionStorage']
];

test('the browser core (domain and application) never touches the outside world', () => {
    const failures = [];
    for (const folder of ['domain', 'application']) {
        for (const file of allFiles(path.join(JS, folder))) {
            const source = code(fs.readFileSync(file, 'utf8'));
            for (const [pattern, name] of OUTSIDE_WORLD.concat([[/\bdocument\./, 'document'], [/\bWSTAdapters\b/, 'WSTAdapters']])) {
                if (pattern.test(source)) failures.push(path.relative(ROOT, file) + ' uses ' + name);
            }
        }
    }
    assert.deepEqual(failures, [], 'The browser core reached outside:\n  ' + failures.join('\n  '));
});

test('the browser pages reach the network and storage only through ports', () => {
    const failures = [];
    const pages = fs.readdirSync(JS).filter(name => name.endsWith('.js'));   // js/*.js are the UI scripts
    for (const name of pages) {
        const source = code(fs.readFileSync(path.join(JS, name), 'utf8'));
        for (const [pattern, label] of OUTSIDE_WORLD.concat([[/\bWSTAdapters\b/, 'WSTAdapters']])) {
            if (pattern.test(source)) failures.push('js/' + name + ' uses ' + label + ' directly');
        }
    }
    assert.deepEqual(failures, [], 'UI scripts must go through js/composition:\n  ' + failures.join('\n  '));
});
