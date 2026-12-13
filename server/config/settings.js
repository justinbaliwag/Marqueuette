/* ====================================================================
   SETTINGS - the one place that reads the environment
   --------------------------------------------------------------------
   The rest of the app never reads process.env directly. The numbers
   shown are sample data by design, so there is no live source to pick.
   ==================================================================== */

/* override: the app's own .env wins over a stale shell export (a GEMINI_API_KEY
   in ~/.zshrc hid the real key). Hosts with no .env file are unaffected. */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env'), override: true, quiet: true });

const source = 'sample';

/* Google sign-in reads its values here too, so the login wiring never touches process.env. */
/* The redirect address is built from this port when none is given, so it is
   kept to a real-looking port instead of accepting anything a host passes. */
const rawPort = String(process.env.PORT || '').trim();
const port = /^(\d{2,5})$/.test(rawPort) && Number(rawPort) >= 80 && Number(rawPort) <= 65535
    ? Number(rawPort)
    : 3000;

/* A hosted database is optional. With no DATABASE_URL the app keeps its
   small local JSON file, so a fresh clone runs with no setup and no keys.

   The value is pasted by hand into a hosting dashboard, so it is cleaned:
   a clipboard often brings a label along ("DATABASE_URL=..."), quotes, or
   the whole "psql ..." command line. Left alone, a label like that reads as
   a host called "base", and every database call fails with ENOTFOUND base. */
function cleanDatabaseUrl(value) {
    let url = String(value || '').trim();
    if (!url) return '';

    /* A quoted value loses its quotes on both ends first. */
    url = url.replace(/^['"]/, '').replace(/['"]$/, '').trim();

    /* A copied command line still holds the address somewhere inside it. */
    const inside = url.match(/postgres(?:ql)?:\/\/\S+/i);
    if (inside) url = inside[0];

    /* A leading LABEL= in front of the address is not part of it. */
    url = url.replace(/^[A-Za-z_][A-Za-z0-9_]*\s*=\s*/, '').trim();

    /* Only postgres:// and postgresql:// can be used. Anything else is
       treated as missing, so the app falls back to the local JSON files
       instead of failing every request. */
    if (!/^postgres(?:ql)?:\/\/[^@/]+@[^/]+/.test(url)) return '';

    return url;
}

const databaseUrl = cleanDatabaseUrl(process.env.DATABASE_URL);

/* The hosted key is read here and nowhere else, and never reaches the page:
   /api/source answers with booleans only. */
const groqApiKey = (process.env.GROQ_API_KEY || '').trim();

/* Optional pilot allowlist for research questions. Comma-separated account
   ids, read here only: the ids never leave the server, and /api/source answers
   about the signed-in account with a boolean. Empty means no restriction. */
const researchAccountIds = (process.env.RAG_PILOT_ACCOUNT_IDS || '').trim();

module.exports = {
    databaseUrl,
    cleanDatabaseUrl,
    source,
    questionAnsweringEnabled: process.env.RAG_QUESTIONS_ENABLED === 'true',
    /* Kept as the raw comma-separated text; the use case parses it. */
    researchAccountIds,
    /* COOKIE_SECURE=true forces the secure flag for a site behind a proxy. */
    cookieSecure: (process.env.COOKIE_SECURE || '').trim().toLowerCase() === 'true',
    /* Research questions per signed-in account per Manila day. Empty or 0 = no limit. */
    researchDailyLimit: Math.max(0, Math.floor(Number(process.env.RESEARCH_DAILY_LIMIT) || 0)),
    groq: {
        apiKey: groqApiKey,
        model: (process.env.GROQ_MODEL || 'openai/gpt-oss-20b').trim(),
        baseUrl: (process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').trim(),
        reasoningEffort: (process.env.GROQ_REASONING_EFFORT || 'low').trim(),
        maxTokens: Number(process.env.GROQ_MAX_TOKENS) > 0 ? Number(process.env.GROQ_MAX_TOKENS) : 2048,
        /* Tokens per day for the key. 200K is Groq's documented base for gpt-oss-20b;
           set it to the number on your Groq limits page. 0 hides the bar. */
        dailyTokenLimit: Math.max(0, Number(process.env.GROQ_DAILY_TOKEN_LIMIT ?? 200000) || 0)
    },
    /* Backup model, used only when Groq answers 429 or 503. No key, no backup. */
    gemini: {
        apiKey: (process.env.GEMINI_API_KEY || '').trim(),
        model: (process.env.GEMINI_MODEL || 'gemini-3.5-flash').trim()
    },
    port,
    google: {
        clientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
        clientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
        redirectUri: (process.env.GOOGLE_REDIRECT_URI || `http://localhost:${port}/api/auth/google/callback`).trim()
    },
};

