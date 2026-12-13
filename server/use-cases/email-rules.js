/* ====================================================================
   EMAIL RULES (a use case)
   --------------------------------------------------------------------
   Is this address a real inbox we are willing to accept? The rules are
   pure: the Mail Domain Lookup they need is handed in by composition,
   so this file loads nothing at all and can be tested with a fake lookup.

   checkEmail returns { ok, reason }, and reason is a short sentence the
   sign-up sheet can show as it is typed.
   ==================================================================== */

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/* Obvious throwaway or typo-squat domains we never accept. */
const BAD_DOMAINS = new Set([
    'mailinator.com', 'tempmail.com', 'temp-mail.org', 'guerrillamail.com',
    'sharklasers.com', 'yopmail.com', 'throwawaymail.com', '10minutemail.com',
    'maildrop.cc', 'getnada.com', 'fakeinbox.com', 'trashmail.com',
    'gmail.co', 'gmial.com', 'gmai.com', 'gmail.con', 'yahoo.co', 'hotmial.com'
]);

/* Domains we know are real, so an offline demo still works with no lookup. */
const KNOWN_GOOD = new Set([
    'gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com',
    'live.com', 'icloud.com', 'protonmail.com', 'proton.me', 'aol.com',
    'mail.com', 'gmx.com', 'zoho.com', 'up.edu.ph', 'dlsu.edu.ph', 'ust.edu.ph'
]);

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function withTimeout(promise, ms) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
    ]);
}

/**
 * Build the email rules on top of a mail domain lookup.
 * @param {{ resolveMx?: (domain: string) => Promise<any[]>, timeoutMs?: number }} plugs
 */
function createEmailPolicy({ resolveMx, timeoutMs = 2500 } = {}) {
    /**
     * @param {string} rawEmail
     * @returns {Promise<{ ok: boolean, reason: string }>}
     */
    async function checkEmail(rawEmail) {
        const email = normalizeEmail(rawEmail);
        if (!email) return { ok: false, reason: 'Enter your email address.' };
        if (email.length > 254) return { ok: false, reason: 'That email is too long.' };
        if (!EMAIL_RE.test(email)) return { ok: false, reason: 'That does not look like a valid email.' };

        const domain = email.split('@')[1];
        if (BAD_DOMAINS.has(domain)) {
            return { ok: false, reason: 'Please use a real inbox - that domain is blocked.' };
        }
        if (KNOWN_GOOD.has(domain)) return { ok: true, reason: '' };

        /* Best effort: does this domain actually accept mail? No lookup, or
           no network, means we cannot tell - so we do not block. */
        if (!resolveMx) return { ok: true, reason: '' };
        try {
            const records = await withTimeout(Promise.resolve().then(() => resolveMx(domain)), timeoutMs);
            if (records && records.length) return { ok: true, reason: '' };
            return { ok: false, reason: `The domain ${domain} has no mail server.` };
        } catch (_) {
            return { ok: true, reason: '' };
        }
    }

    return { normalizeEmail, checkEmail, isBlockedDomain: domain => BAD_DOMAINS.has(domain) };
}

module.exports = { createEmailPolicy, normalizeEmail, EMAIL_RE, BAD_DOMAINS, KNOWN_GOOD };
