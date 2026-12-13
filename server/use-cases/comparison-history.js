/* ====================================================================
   COMPARISON HISTORY (use case: what an account compared and researched)
   --------------------------------------------------------------------
   Keeps what someone compared, and the research answers they saved, with
   their account. The edge asks; this checks the input and talks to the
   account store handed in. No HTTP and no database here.

   Every call answers { ok: true, ... } or { ok: false, code, reason }.
   ==================================================================== */

const { validRunId, savedResearchResult } = require('./research-snapshot');

const HISTORY_CAP = 50;
const fail = (code, reason) => ({ ok: false, code, reason });

/**
 * @param {object} deps
 * @param {object} deps.accountStore  the AccountStore port
 * @param {object} deps.sessions      the sessions use case (for accountId)
 */
function createComparisonHistory({ accountStore, sessions } = {}) {
    if (!accountStore) throw new Error('createComparisonHistory needs an account store.');
    if (!sessions) throw new Error('createComparisonHistory needs the sessions use case.');

    async function list(session) {
        try {
            return { ok: true, history: await accountStore.listHistory(await sessions.accountId(session), HISTORY_CAP) };
        } catch (err) {
            console.error('Could not read the comparison history:', err.message);
            return fail('store-unavailable', 'History is unavailable right now.');
        }
    }

    async function add(session, { query, cat } = {}) {
        const text = String(query || '').trim().slice(0, 160);
        if (text.length < 2) return fail('query-too-short', 'Type something to compare first.');
        const category = String(cat || 'brand') === 'product' ? 'product' : 'brand';
        try {
            await accountStore.addHistory(await sessions.accountId(session), { query: text, cat: category });
            return { ok: true };
        } catch (err) {
            console.error('Could not save the comparison:', err.message);
            return fail('store-unavailable', 'History is unavailable right now.');
        }
    }

    async function clear(session) {
        try {
            await accountStore.clearHistory(await sessions.accountId(session));
            return { ok: true };
        } catch (err) {
            console.error('Could not clear the comparison history:', err.message);
            return fail('store-unavailable', 'History is unavailable right now.');
        }
    }

    async function getResearch(session, runId) {
        const id = String(runId || '').toLowerCase();
        if (!validRunId(id)) return fail('not-found', 'Saved research not found.');
        try {
            const row = await sessions.getResearchRun(session, id);
            if (!row) return fail('not-found', 'Saved research not found.');
            return { ok: true, question: row.query, result: savedResearchResult(row) };
        } catch {
            return fail('store-unavailable', 'Saved research is unavailable right now.');
        }
    }

    async function removeResearch(session, runId) {
        const id = String(runId || '').toLowerCase();
        if (!validRunId(id)) return fail('not-found', 'Saved research not found.');
        try {
            const deleted = await accountStore.deleteResearchRun(await sessions.accountId(session), id);
            return deleted ? { ok: true } : fail('not-found', 'Saved research not found.');
        } catch {
            return fail('store-unavailable', 'Saved research is unavailable right now.');
        }
    }

    return { list, add, clear, getResearch, removeResearch };
}

module.exports = { createComparisonHistory, HISTORY_CAP };
