/* ====================================================================
   ARCHITECTURE TEST
   --------------------------------------------------------------------
   The core of this app (the use cases on the server and the domain rules
   in the browser) must not know about the outside world: no web server,
   no database, no file system, no crypto, no DNS, no adapters.

   The HTTP edge is checked too: it may speak HTTP, but it must never
   load a store, a settings file or the auth module by itself.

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

/* The edge is the only layer allowed to load the web framework, and the one
   place a request id may be minted. */
const EDGE_ALLOWED_MODULES = ['express', 'crypto'];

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
        ['../store', '../auth', '../config/settings'],
        'the edge may load express only, and nothing naming a store, auth or settings'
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
