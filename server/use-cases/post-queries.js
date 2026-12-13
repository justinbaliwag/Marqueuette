/* ====================================================================
   POST QUERIES (use case)
   --------------------------------------------------------------------
   Reading saved posts and their counts is a use case, so the HTTP edge
   never reaches a store itself. Composition builds one of these from
   whatever store the deployment chose and hands it in.
   ==================================================================== */

'use strict';

/* Nothing runs here until a request arrives; the store arrives as a
   parameter instead of being picked by this file. */
function createPostQueries({ postStore }) {
    if (!postStore) throw new Error('Post queries need a post store.');
    return {
        /* String question in, saved posts out. */
        async findPosts(query, limit) {
            return postStore.findPosts(query, limit);
        },
        /* Counts only, never a file path or connection string. */
        async stats() {
            return postStore.stats();
        },
        /* Which store answered, for the stats reply. */
        get kind() {
            return postStore.kind;
        }
    };
}

module.exports = { createPostQueries };
