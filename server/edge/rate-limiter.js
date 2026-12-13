/* ====================================================================
   RATE LIMITER (HTTP edge)
   --------------------------------------------------------------------
   Sliding-window buckets keyed by address (spam) and by email (guessing).
   All in memory: restarting the server clears it, which is fine for a
   demo. Building one starts no timer; composition calls sweep() on a
   schedule so loading this file has no side effect.
   ==================================================================== */

const RULES = {
    checkEmail: { max: 12, windowMs: 60 * 1000 },
    signup: { max: 5, windowMs: 10 * 60 * 1000 },
    signin: { max: 8, windowMs: 10 * 60 * 1000 },
    password: { max: 5, windowMs: 10 * 60 * 1000 },
    google: { max: 10, windowMs: 10 * 60 * 1000 }
};

function createRateLimiter(now = Date.now) {
    const buckets = new Map();

    function hit(kind, key) {
        const rule = RULES[kind] || { max: 10, windowMs: 60 * 1000 };
        const id = `${kind}:${key}`;
        const t = now();
        const hits = (buckets.get(id) || []).filter(at => t - at < rule.windowMs);

        if (hits.length >= rule.max) {
            const retryAfter = Math.ceil((rule.windowMs - (t - hits[0])) / 1000);
            buckets.set(id, hits);
            return { blocked: true, retryAfter, left: 0 };
        }
        hits.push(t);
        buckets.set(id, hits);
        return { blocked: false, retryAfter: 0, left: rule.max - hits.length };
    }

    /* Housekeeping so the map cannot grow forever. */
    function sweep() {
        const t = now();
        for (const [id, hits] of buckets) {
            const rule = RULES[id.split(':')[0]] || { windowMs: 10 * 60 * 1000 };
            const live = hits.filter(at => t - at < rule.windowMs);
            if (live.length) buckets.set(id, live);
            else buckets.delete(id);
        }
    }

    return { hit, sweep, buckets };
}

module.exports = { createRateLimiter, RULES };
