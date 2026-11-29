/* ====================================================================
   POSTGRES STORE (a hosted database plug)
   --------------------------------------------------------------------
   Same three jobs as the JSON store — save cleaned posts, read them
   back, count them — but kept in a real database so the posts survive
   a redeploy on a host whose disk is wiped (Render, Railway, ...).

   The rest of the server never knows which store it is holding: it
   asks for savePosts / findPosts / stats either way.
   ==================================================================== */

const { Pool } = require('pg');

/* Joining words that say nothing about which brand was asked for — the
   same list the JSON store uses. */
const STOP_WORDS = new Set([
    'and', 'vs', 'versus', 'the', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'has'
]);

/* Created once per process, on first use. ssl is on unless the host is local,
   because hosted Postgres (Neon, Render) refuses plain connections.

   configure() takes the address that settings already cleaned, so a value
   pasted with a label or quotes can never turn into a host called "base". */
let pool = null;

function configure(url) {
    if (pool || !url) return;
    pool = new Pool({
        connectionString: url,
        ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
        max: 5
    });
}

let schemaReady = null;

/* Tables are made once, on first use, so a fresh database needs no manual step. */
function ensureSchema() {
    if (!schemaReady) {
        schemaReady = pool.query(`
            CREATE TABLE IF NOT EXISTS posts (
                fingerprint TEXT PRIMARY KEY,
                caption     TEXT,
                author      TEXT,
                likes       INTEGER DEFAULT 0,
                saved_at    TIMESTAMPTZ DEFAULT now(),
                payload     JSONB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS runs (
                id      SERIAL PRIMARY KEY,
                query   TEXT,
                source  TEXT,
                kept    INTEGER DEFAULT 0,
                added   INTEGER DEFAULT 0,
                dropped INTEGER DEFAULT 0,
                reasons JSONB,
                at      TIMESTAMPTZ DEFAULT now()
            );
        `).catch(err => {
            schemaReady = null;
            throw err;
        });
    }
    return schemaReady;
}

/* Save cleaned posts. A repost already in the table is skipped. */
async function savePosts(posts, runInfo = {}) {
    await ensureSchema();
    let added = 0;

    for (const post of posts || []) {
        const fp = post.fingerprint || post.id;
        if (!fp) continue;
        const res = await pool.query(
            `INSERT INTO posts (fingerprint, caption, author, likes, payload)
             VALUES ($1, $2, $3, $4, $5::jsonb)
             ON CONFLICT (fingerprint) DO NOTHING`,
            [fp, post.caption || '', post.author || '', post.likes || 0, JSON.stringify({ ...post, fingerprint: fp })]
        );
        added += res.rowCount;
    }

    await pool.query(
        `INSERT INTO runs (query, source, kept, added, dropped, reasons)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
            runInfo.query || '',
            runInfo.source || 'unknown',
            (posts || []).length,
            added,
            runInfo.droppedCount || 0,
            JSON.stringify(runInfo.reasons || {})
        ]
    );

    const total = await pool.query('SELECT count(*)::int AS n FROM posts');
    return { added, total: total.rows[0].n };
}

/* Read saved posts back, newest first, optionally narrowed by query words. */
async function findPosts(query, limit = 20) {
    await ensureSchema();
    const words = String(query || '').toLowerCase()
        .split(/\s+/)
        .map(w => w.replace(/[.,;:!?]+$/g, ''))
        .filter(w => w.length > 2 && !STOP_WORDS.has(w));

    const params = [];
    let where = '';
    if (words.length) {
        /* One ILIKE per word: $1, $2, ... */
        const parts = words.map(w => {
            params.push(`%${w}%`);
            return `lower(caption) LIKE $${params.length}`;
        });
        where = `WHERE ${parts.join(' OR ')}`;
    }
    params.push(Math.min(Math.max(Math.floor(limit) || 20, 1), 50));

    const res = await pool.query(
        `SELECT payload FROM posts ${where} ORDER BY saved_at DESC LIMIT $${params.length}`,
        params
    );
    return res.rows.map(r => r.payload);
}

async function stats() {
    await ensureSchema();
    const counts = await pool.query(
        `SELECT (SELECT count(*)::int FROM posts) AS posts,
                (SELECT count(*)::int FROM runs)  AS runs`
    );
    const last = await pool.query(
        `SELECT query, source, kept, added, dropped, reasons, at
         FROM runs ORDER BY id DESC LIMIT 1`
    );
    const row = last.rows[0] || null;
    return {
        posts: counts.rows[0].posts,
        runs: counts.rows[0].runs,
        lastRun: row ? { ...row, at: row.at.toISOString() } : null,
        file: null
    };
}

module.exports = { configure, savePosts, findPosts, stats, ensureSchema };
