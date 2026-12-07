/* Groq token use per account per day. The model adapter reports each call's
   tokens; AsyncLocalStorage ties that call back to the account whose request
   made it, without passing an account id through every use case.

   shortcut: counts live in memory and reset on restart or redeploy, and each
   server instance keeps its own; move them into the account store before
   running more than one instance or needing history past today. */
const { AsyncLocalStorage } = require('node:async_hooks');

function createTokenUsage({ now = () => new Date(), dailyLimit = 0 } = {}) {
    const scope = new AsyncLocalStorage();
    const days = new Map(); // `${account}|${YYYY-MM-DD}` -> { total, calls, failed, hours[24], callHours[24] }

    const keyFor = (account, date) => account + '|' + date.toISOString().slice(0, 10);
    /* hours: tokens per UTC hour. callHours: model calls per UTC hour. */
    const empty = () => ({ total: 0, calls: 0, failed: 0, hours: Array(24).fill(0), callHours: Array(24).fill(0) });

    return {
        /* Runs fn with every model call inside it counted for this account. */
        track(account, fn) {
            return scope.run(account || 'guest', fn);
        },
        /* The adapter's onCall record: { status, tokens: { totalTokens } }. */
        record({ status, tokens }) {
            const account = scope.getStore();
            if (!account) return;
            const date = now();
            const key = keyFor(account, date);
            const day = days.get(key) || empty();
            day.calls++;
            if (status !== 200) day.failed++;
            const used = Number(tokens?.totalTokens) || 0;
            day.total += used;
            day.hours[date.getUTCHours()] += used;
            day.callHours[date.getUTCHours()]++;
            days.set(key, day);
            // Only today matters, so older days are dropped as soon as a new one starts.
            for (const old of days.keys()) if (!old.endsWith(key.slice(-10))) days.delete(old);
        },
        /* The Groq limit belongs to the API key, which every account shares, so
           what remains is measured against the whole server's use today. */
        today(account) {
            const date = now();
            const suffix = '|' + date.toISOString().slice(0, 10);
            let keyTotal = 0;
            for (const [key, day] of days) if (key.endsWith(suffix)) keyTotal += day.total;
            return {
                date: date.toISOString().slice(0, 10), ...(days.get(keyFor(account || 'guest', date)) || empty()),
                keyTotal, dailyLimit, remaining: dailyLimit ? Math.max(0, dailyLimit - keyTotal) : null
            };
        }
    };
}

module.exports = { createTokenUsage };
