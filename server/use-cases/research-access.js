/* ====================================================================
   WHO MAY ASK A RESEARCH QUESTION
   --------------------------------------------------------------------
   A pilot rollout sometimes needs research open to a handful of
   accounts while the rest of the app stays exactly as it is. This holds
   that one rule and nothing else: no HTTP, no store, no model.

   The list is server-side only and is matched against the account's
   immutable id, never its email, so renaming an account or changing its
   address cannot move it in or out of the pilot. An empty list means no
   restriction at all, which is how every existing deployment runs.
   ==================================================================== */

/* "a, b, b, ,c" -> ['a', 'b', 'c'] — ids are compared exactly, so only
   the surrounding blanks of a pasted value are trimmed. */
function parseAccountIds(value) {
    return [...new Set(String(value || '').split(',').map(part => part.trim()).filter(Boolean))];
}

function createResearchAccess(accountIds) {
    const allowed = new Set(Array.isArray(accountIds) ? accountIds : parseAccountIds(accountIds));
    return {
        /* Is a list in effect at all? The page is told this much so it can
           explain itself, and never the ids themselves. */
        restricted: allowed.size > 0,
        /* An unknown account id (a guest, or a session whose account could
           not be read) is not on the list, so it is denied. */
        allows(accountId) {
            if (allowed.size === 0) return true;
            return typeof accountId === 'string' && allowed.has(accountId);
        }
    };
}

module.exports = { createResearchAccess, parseAccountIds };
