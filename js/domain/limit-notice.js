/* =====================================================================
   DOMAIN — research limit wording (pure, no browser, no network)
   Turns the server's limit answers into the words the page shows: the
   "3 of 5 questions used today" line and the limit pop-up.
   ===================================================================== */
(function (root, factory) {
    'use strict';
    const registry = (root.WSTDomain = root.WSTDomain || {});
    factory(registry);
    if (typeof module === 'object' && module.exports) module.exports = registry;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
    'use strict';

    /* The day resets at midnight Manila time, so the reset is shown in it. */
    function manilaTime(when) {
        return new Date(when).toLocaleString('en-US', {
            timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric'
        }) + ' (Manila time)';
    }

    function questionsUsedText(research) {
        if (!research || !research.limit) return '';
        const left = Math.max(0, research.limit - research.used);
        return `${research.used} of ${research.limit} questions used today` + (left ? '' : ' · resets at midnight Manila time');
    }

    /* data: the 429 body. retryAfter: the Retry-After header (seconds or a date). */
    function limitNotice(data, retryAfter, now) {
        if (data && data.dailyLimit) {
            return {
                heading: 'Daily research limit reached',
                text: `You have used ${data.used} of ${data.limit} research questions today. ` +
                    `Your questions reset at ${manilaTime(data.resetsAt)}. Demo use cases and your saved research still work.`
            };
        }
        if (data && data.quota) {
            let retry = '';
            const seconds = Number(retryAfter);
            const at = retryAfter && !Number.isFinite(seconds) ? Date.parse(retryAfter) : (now || Date.now()) + seconds * 1000;
            if (retryAfter && Number.isFinite(at)) retry = ` Try again after ${manilaTime(at)}.`;
            return {
                heading: 'Research model limit reached',
                text: 'The research model has reached its shared plan limit for this app, so no new answer could be generated.' +
                    (retry || ' Try again later.') + ' Demo use cases and your saved research still work.'
            };
        }
        return null;
    }

    D.limitNotice = { limitNotice, questionsUsedText, manilaTime };
});
