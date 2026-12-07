/* ====================================================================
   MODEL FAILOVER
   --------------------------------------------------------------------
   One generate() made of a primary and a backup model. On a primary 429
   (quota) or 503 (overloaded) the same call is retried once on the
   backup, and the primary is skipped until its Retry-After has passed.
   If both refuse, the caller gets a quota error, which the HTTP edge
   already turns into the limit pop-up. track() records which models
   answered inside one request.
   ==================================================================== */
const { AsyncLocalStorage } = require('node:async_hooks');

const busy = error => error?.quota || error?.status === 429 || error?.status === 503;

function createFailover({ primary, backup, now = Date.now }) {
    const scope = new AsyncLocalStorage();
    /* primary and backup are { generate, label }; either may be missing. */
    if (!primary?.generate || !backup?.generate) {
        const only = primary?.generate ? primary : backup?.generate ? backup : null;
        return {
            generate: only ? (...args) => call(only, args) : undefined,
            track
        };
    }
    let primaryBlockedUntil = 0;

    async function call(entry, args) {
        const value = await entry.generate(...args);
        scope.getStore()?.add(entry.label);
        return value;
    }

    async function generate(...args) {
        if (now() >= primaryBlockedUntil) {
            try {
                return await call(primary, args);
            } catch (error) {
                if (!busy(error)) throw error;
                if (error.retryAfter) primaryBlockedUntil = now() + error.retryAfter * 1000;
                try {
                    return await call(backup, args);
                } catch (backupError) {
                    throw bothBusy(error, backupError);
                }
            }
        }
        try {
            return await call(backup, args);
        } catch (backupError) {
            throw bothBusy({ retryAfter: Math.ceil((primaryBlockedUntil - now()) / 1000) }, backupError);
        }
    }

    /* The primary's refusal is the real reason, so it is reported even when the
       backup fails for another cause (a bad key, an outage): the page then
       shows the limit pop-up instead of a generic failure. */
    function bothBusy(primaryError, backupError) {
        if (!busy(backupError)) console.warn('Backup model failed:', backupError?.status || '', backupError?.message || '');
        const error = new Error('Both research models are out of quota or overloaded');
        error.status = 429;
        error.quota = true;
        const waits = [primaryError?.retryAfter, backupError?.retryAfter].filter(n => n > 0);
        if (waits.length) error.retryAfter = Math.min(...waits);
        return error;
    }

    /* Runs fn and reports which models answered any of its calls. */
    async function track(fn) {
        const models = new Set();
        const result = await scope.run(models, fn);
        return { result, models: [...models] };
    }

    return { generate, track };
}

module.exports = { createFailover };
