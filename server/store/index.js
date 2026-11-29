/* ====================================================================
   THE STORE DOOR — picks which drawer the app writes into
   --------------------------------------------------------------------
   One rule, in one file: if DATABASE_URL is set, cleaned posts go into
   that Postgres database; if it is not set, they go into the little
   local JSON file as before.

   That is what keeps a fresh clone working: no database, no keys, and
   the demo still runs exactly as it does today.

   The choice reads the cleaned value from settings, never process.env
   directly, so a badly pasted address falls back to the file instead of
   breaking every save.
   ==================================================================== */

const settings = require('../config/settings');

if (settings.databaseUrl) {
    /* The Postgres plug takes the cleaned address, so it never reads a
       half-pasted value straight out of the environment. */
    require('./postgres-store').configure(settings.databaseUrl);
    module.exports = require('./postgres-store');
    module.exports.kind = 'postgres';
} else {
    module.exports = require('./post-store');
    module.exports.kind = 'json';
}
