/* ====================================================================
   THE STORE DOOR — builds the drawer the app writes into
   --------------------------------------------------------------------
   One rule, in one place: if a database address was given, cleaned posts
   go into that Postgres database; if it was not, they go into the little
   local JSON file as before.

   That is what keeps a fresh clone working: no database, no keys, and
   the demo still runs exactly as it does today.

   This file no longer picks anything when it is loaded. It exports a
   factory, and server/composition/app.js calls it with the address that
   settings already cleaned. Loading a file must not decide anything.
   ==================================================================== */

const settings = require('../config/settings');

/* Builds the store for the address it is given, and says which kind it
   built so /api/store/stats can tell the truth about it. */
function createStore({ databaseUrl = settings.databaseUrl } = {}) {
    if (databaseUrl) {
        /* The Postgres plug takes the cleaned address, so it never reads a
           half-pasted value straight out of the environment. */
        const postgresStore = require('./postgres-store');
        postgresStore.configure(databaseUrl);
        return { ...postgresStore, kind: 'postgres' };
    }
    return { ...require('./post-store'), kind: 'json' };
}

module.exports = { createStore };
