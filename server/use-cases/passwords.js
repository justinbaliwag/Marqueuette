/* ====================================================================
   PASSWORDS (a use case)
   --------------------------------------------------------------------
   Scrambling and checking a password. The key stretching itself is a
   crypto job, so the two functions that need it arrive through a small
   plug: composition hands in the real scrypt helpers, and a test can hand
   in something fast and predictable.

   A stored password is "salt:hash". Checking it is constant-time, so the
   time it takes cannot leak how much of the password was right.
   ==================================================================== */

/**
 * Build the password rules.
 * @param {{ randomHex: (bytes: number) => string, scryptHex: (password: string, salt: string) => string,
 *           timingSafeEqual: (a: string, b: string) => boolean }} plugs
 */
function createPasswords({ randomHex, scryptHex, timingSafeEqual } = {}) {
    if (!randomHex || !scryptHex || !timingSafeEqual) {
        throw new Error('createPasswords needs randomHex, scryptHex and timingSafeEqual.');
    }

    function hashPassword(password) {
        const salt = randomHex(16);
        return `${salt}:${scryptHex(String(password), salt)}`;
    }

    function verifyPassword(password, stored) {
        if (typeof stored !== 'string' || !stored.includes(':')) return false;
        const [salt, hash] = stored.split(':');
        if (!salt || !hash || hash.length % 2 !== 0) return false;
        try {
            const test = scryptHex(String(password), salt);
            if (hash.length !== test.length) return false;
            return timingSafeEqual(hash, test);
        } catch (_) {
            /* A damaged stored hash means "cannot verify" - never a crash. */
            return false;
        }
    }

    return { hashPassword, verifyPassword };
}

module.exports = { createPasswords };
