/* ====================================================================
   SETTINGS - the one place that reads the environment
   --------------------------------------------------------------------
   The rest of the app never reads process.env directly. The numbers
   shown are sample data by design, so there is no live source to pick.
   ==================================================================== */

require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });

const source = 'sample';

/* Google sign-in reads its values here too, so auth.js never touches process.env. */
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

module.exports = {
    databaseUrl,
    cleanDatabaseUrl,
    source,
    port,
    google: {
        clientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
        clientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
        redirectUri: (process.env.GOOGLE_REDIRECT_URI || `http://localhost:${port}/api/auth/google/callback`).trim()
    },
};

