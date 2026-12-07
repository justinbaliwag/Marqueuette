/* ====================================================================
   DAILY RESEARCH LIMIT (per account)
   --------------------------------------------------------------------
   Each signed-in account may ask a set number of research questions per
   day. The day runs midnight to midnight in Asia/Manila (UTC+8, no
   daylight saving). Every attempt counts, even one with no findings,
   because each one spends the shared model allowance.

   count(accountId, since) and add(accountId) come from the account store,
   so the count survives a restart wherever accounts do.
   ==================================================================== */

const DAY = 24 * 60 * 60 * 1000;
const MANILA_OFFSET = 8 * 60 * 60 * 1000;

/* Start of the current Manila day, as a UTC timestamp. */
function manilaDayStart(now) {
    return Math.floor((now + MANILA_OFFSET) / DAY) * DAY - MANILA_OFFSET;
}

function createResearchLimit({ limit = 0, count, add, now = Date.now } = {}) {
    async function status(accountId) {
        if (!limit) return null;
        const start = manilaDayStart(now());
        const used = await count(accountId, start);
        return { used, limit, resetsAt: new Date(start + DAY).toISOString() };
    }

    /* Records the attempt before the model is called; refuses at the limit. */
    async function take(accountId) {
        const current = await status(accountId);
        if (!current) return { allowed: true };
        if (current.used >= limit) return { allowed: false, ...current };
        await add(accountId);
        return { allowed: true, ...current, used: current.used + 1 };
    }

    return { enabled: limit > 0, status, take };
}

module.exports = { createResearchLimit, manilaDayStart };
