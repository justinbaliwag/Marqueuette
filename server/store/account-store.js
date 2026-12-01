/* ====================================================================
   ACCOUNT + SESSION STORE (two plugs behind one door)
   --------------------------------------------------------------------
   The same jobs either way:
     findUser({ email, googleId })  → one account or null
     insertUser(user)               → the saved account
     updateUser(user)               → the saved account
     getSession(token)              → { email, name, createdAt } or null
     saveSession(token, session)    → nothing
     deleteSession(token)           → nothing
     pruneSessions(now)             → nothing
     listHistory(accountId, limit)  → [{ query, cat, at }] newest first
     addHistory(accountId, entry)   → the save is ignored when the same
                                      query is already on top for them
     clearHistory(accountId)        → nothing

   History rows carry the account's id, never its email, so the history
   table holds no personal data at all.

   With DATABASE_URL set the accounts and sessions live in the hosted
   database, so a redeploy on a host that wipes its disk no longer
   throws away sign-ups. Without it, the same JSON file as before.
   ==================================================================== */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '.data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const HISTORY_LIMIT = 50;
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;

/* ------------------------------ JSON plug ------------------------------- */
function jsonStore() {
    function ensureStore() {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, '{"users":[]}', 'utf8');
    }
    function readUsers() {
        ensureStore();
        try {
            const raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
            return Array.isArray(raw.users) ? raw.users : [];
        } catch (_) {
            return [];
        }
    }
    function writeUsers(users) {
        ensureStore();
        const tmp = USERS_FILE + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify({ users }, null, 2), 'utf8');
        fs.renameSync(tmp, USERS_FILE);       // never a half-written file
    }

    const sessions = new Map();               // token -> { id, email, name, createdAt }

    function readHistory() {
        ensureStore();
        let raw;
        try {
            raw = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
        } catch (_) {
            return {};
        }
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        /* One-time tidy: entries filed under an email (the old shape) move
           under that account's id, so the file stops holding addresses. */
        let moved = false;
        for (const key of Object.keys(raw)) {
            if (!key.includes('@')) continue;
            const user = readUsers().find(u => String(u.email).toLowerCase() === key.toLowerCase());
            const into = user && user.id ? String(user.id) : 'unknown-' + key;
            const list = Array.isArray(raw[key]) ? raw[key] : [];
            raw[into] = list.concat(raw[into] || []);
            delete raw[key];
            moved = true;
        }
        if (moved) writeHistory(raw);
        return raw;
    }
    function writeHistory(all) {
        ensureStore();
        const tmp = HISTORY_FILE + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(all, null, 2), 'utf8');
        fs.renameSync(tmp, HISTORY_FILE);
    }

    return {
        kind: 'json',
        async findUser({ email, googleId }) {
            return readUsers().find(u => (googleId && u.googleId === googleId) || u.email === email) || null;
        },
        async insertUser(user) {
            const users = readUsers();
            users.push(user);
            writeUsers(users);
            return user;
        },
        async updateUser(user) {
            const users = readUsers();
            const at = users.findIndex(u => u.id === user.id);
            if (at >= 0) users[at] = user;
            writeUsers(users);
            return user;
        },
        async getSession(token) {
            const s = sessions.get(token);
            if (!s) return null;
            if (Date.now() - s.createdAt > SESSION_TTL) { sessions.delete(token); return null; }
            return s;
        },
        async saveSession(token, session) {
            sessions.set(token, session);
        },
        async deleteSession(token) {
            sessions.delete(token);
        },
        async pruneSessions(now) {
            for (const [t, s] of sessions) if (now - s.createdAt > SESSION_TTL) sessions.delete(t);
        },
        async listHistory(accountId, limit) {
            if (!accountId) return [];
            const list = (readHistory()[String(accountId)] || [])
                .slice(0, Math.min(Number(limit) || HISTORY_LIMIT, HISTORY_LIMIT));
            return list.map(r => ({ query: r.query, cat: r.cat || 'brand', at: r.at || 0 }));
        },
        async addHistory(accountId, entry) {
            if (!accountId) return;
            const key = String(accountId);
            const all = readHistory();
            const list = all[key] || [];
            if (list.some(r => String(r.query).toLowerCase() === String(entry.query).toLowerCase())) return;
            list.unshift({ query: entry.query, cat: entry.cat || 'brand', at: Date.now() });
            all[key] = list.slice(0, HISTORY_LIMIT);
            writeHistory(all);
        },
        async clearHistory(accountId) {
            if (!accountId) return;
            const key = String(accountId);
            const all = readHistory();
            if (!all[key]) return;
            delete all[key];
            writeHistory(all);
        }
    };
}

/* --------------------------- Postgres plug ------------------------------ */
function postgresStore(pool) {
    let schemaReady = null;

    function ensureSchema() {
        if (!schemaReady) {
            schemaReady = pool.query(`
                CREATE TABLE IF NOT EXISTS accounts (
                    id            TEXT PRIMARY KEY,
                    email         TEXT UNIQUE NOT NULL,
                    name          TEXT,
                    first_name    TEXT,
                    last_name     TEXT,
                    avatar        TEXT,
                    password_hash TEXT,
                    google_id     TEXT,
                    provider      TEXT DEFAULT 'local',
                    created_at    TIMESTAMPTZ DEFAULT now()
                );
                CREATE TABLE IF NOT EXISTS user_sessions (
                    token      TEXT PRIMARY KEY,
                    account_id TEXT,
                    email      TEXT NOT NULL,
                    name       TEXT,
                    created_at TIMESTAMPTZ DEFAULT now()
                );
                CREATE TABLE IF NOT EXISTS comparisons (
                    id         BIGSERIAL PRIMARY KEY,
                    account_id TEXT,
                    query      TEXT NOT NULL,
                    category   TEXT DEFAULT 'brand',
                    created_at TIMESTAMPTZ DEFAULT now()
                );
                ALTER TABLE accounts ADD COLUMN IF NOT EXISTS first_name TEXT;
                ALTER TABLE accounts ADD COLUMN IF NOT EXISTS last_name TEXT;
                ALTER TABLE accounts ADD COLUMN IF NOT EXISTS avatar TEXT;
                ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS account_id TEXT;
                ALTER TABLE comparisons ADD COLUMN IF NOT EXISTS account_id TEXT;
                CREATE INDEX IF NOT EXISTS comparisons_account_idx ON comparisons (account_id, created_at DESC);
                /* Old rows filed under an email (the earlier shape) move to the
                   account id. Guarded, because a fresh database has no such
                   column and an unguarded UPDATE would fail the whole build. */
                DO $$ BEGIN
                    IF EXISTS (SELECT 1 FROM information_schema.columns
                                WHERE table_name = 'user_sessions' AND column_name = 'email') THEN
                        ALTER TABLE user_sessions ALTER COLUMN email DROP NOT NULL;
                    END IF;
                    IF EXISTS (SELECT 1 FROM information_schema.columns
                                WHERE table_name = 'comparisons' AND column_name = 'email') THEN
                        ALTER TABLE comparisons ALTER COLUMN email DROP NOT NULL;
                        EXECUTE $mig$
                            UPDATE comparisons SET account_id = a.id
                              FROM accounts a
                             WHERE comparisons.account_id IS NULL
                               AND comparisons.email IS NOT NULL
                               AND lower(comparisons.email) = lower(a.email);
                        $mig$;
                        EXECUTE 'UPDATE comparisons SET email = NULL WHERE account_id IS NOT NULL';
                    END IF;
                END $$;
            `).catch(err => {
                schemaReady = null;
                throw err;
            });
        }
        return schemaReady;
    }

    const fromRow = (row) => row ? ({
        id: row.id,
        email: row.email,
        name: row.name,
        first: row.first_name || '',
        last: row.last_name || '',
        avatar: row.avatar || '',
        passwordHash: row.password_hash,
        googleId: row.google_id,
        provider: row.provider,
        createdAt: row.created_at.toISOString()
    }) : null;

    return {
        kind: 'postgres',
        async findUser({ email, googleId }) {
            await ensureSchema();
            const res = googleId
                ? await pool.query(
                    `SELECT * FROM accounts WHERE google_id = $1 OR email = $2 LIMIT 1`,
                    [googleId, email]
                )
                : await pool.query(
                    `SELECT * FROM accounts WHERE email = $1 LIMIT 1`,
                    [email]
                );
            return fromRow(res.rows[0]);
        },
        async insertUser(user) {
            await ensureSchema();
            const res = await pool.query(
                `INSERT INTO accounts (id, email, name, first_name, last_name, avatar, password_hash, google_id, provider, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::timestamptz, now()))
                 RETURNING *`,
                [
                    user.id,
                    user.email,
                    user.name || null,
                    user.first || null,
                    user.last || null,
                    user.avatar || null,
                    user.passwordHash || null,
                    user.googleId || null,
                    user.provider || 'local',
                    user.createdAt || null
                ]
            );
            return fromRow(res.rows[0]);
        },
        async updateUser(user) {
            await ensureSchema();
            const res = await pool.query(
                `UPDATE accounts
                    SET name = $2, first_name = $3, last_name = $4, avatar = $5,
                        password_hash = $6, google_id = $7, provider = $8
                  WHERE id = $1
                  RETURNING *`,
                [
                    user.id,
                    user.name || null,
                    user.first || null,
                    user.last || null,
                    user.avatar || null,
                    user.passwordHash || null,
                    user.googleId || null,
                    user.provider || 'local'
                ]
            );
            return fromRow(res.rows[0]);
        },
        async getSession(token) {
            await ensureSchema();
            const res = await pool.query(
                `SELECT account_id, email, name, created_at FROM user_sessions WHERE token = $1`,
                [token]
            );
            const row = res.rows[0];
            if (!row) return null;
            const createdAt = row.created_at.getTime();
            if (Date.now() - createdAt > SESSION_TTL) {
                await pool.query(`DELETE FROM user_sessions WHERE token = $1`, [token]);
                return null;
            }
            return { id: row.account_id || null, email: row.email, name: row.name, createdAt };
        },
        async saveSession(token, session) {
            await ensureSchema();
            await pool.query(
                `INSERT INTO user_sessions (token, account_id, email, name)
                 VALUES ($1, $2, $3, $4) ON CONFLICT (token) DO NOTHING`,
                [token, session.id || null, session.email, session.name || null]
            );
        },
        async deleteSession(token) {
            await ensureSchema();
            await pool.query(`DELETE FROM user_sessions WHERE token = $1`, [token]);
        },
        async pruneSessions(now) {
            await ensureSchema();
            await pool.query(
                `DELETE FROM user_sessions WHERE created_at < to_timestamp($1)`,
                [Math.floor((now - SESSION_TTL) / 1000)]
            );
        },
        async listHistory(accountId, limit) {
            if (!accountId) return [];
            await ensureSchema();
            const cap = Math.min(Number(limit) || HISTORY_LIMIT, HISTORY_LIMIT);
            const res = await pool.query(
                `SELECT query, category, created_at FROM comparisons
                  WHERE account_id = $1 ORDER BY created_at DESC LIMIT $2`,
                [String(accountId), cap]
            );
            return res.rows.map(r => ({ query: r.query, cat: r.category || 'brand', at: r.created_at.getTime() }));
        },
        async addHistory(accountId, entry) {
            if (!accountId) return;
            await ensureSchema();
            const key = String(accountId);
            const seen = await pool.query(
                `SELECT 1 FROM comparisons WHERE account_id = $1 AND lower(query) = lower($2) LIMIT 1`,
                [key, entry.query]
            );
            if (seen.rows.length) return;
            await pool.query(
                `INSERT INTO comparisons (account_id, query, category) VALUES ($1, $2, $3)`,
                [key, entry.query, entry.cat || 'brand']
            );
        },
        async clearHistory(accountId) {
            if (!accountId) return;
            await ensureSchema();
            await pool.query(`DELETE FROM comparisons WHERE account_id = $1`, [String(accountId)]);
        }
    };
}

const settings = require('../config/settings');

function createAccountStore() {
    const url = settings.databaseUrl;
    if (!url) return jsonStore();
    const { Pool } = require('pg');
    const pool = new Pool({
        connectionString: url,
        ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
        max: 3
    });
    return postgresStore(pool);
}

module.exports = { createAccountStore, SESSION_TTL, USERS_FILE, HISTORY_FILE, DATA_DIR, HISTORY_LIMIT };
