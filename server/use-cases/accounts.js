/* ====================================================================
   ACCOUNTS (use case: sign up, sign in, password, profile, Google)
   --------------------------------------------------------------------
   Every rule about an account lives here: how long a password must be,
   what a profile picture may be, which message a wrong password gets.
   The HTTP edge only reads the request, calls one of these and turns the
   answer into a status code.

   Nothing here knows Express, cookies, crypto or a database. The store,
   the email check and the password helpers are handed in, so a test can
   use fakes for all of them.

   Every call answers { ok: true, ... } or { ok: false, code, reason }.
   The code is a short name the edge maps to a status.
   ==================================================================== */

const MIN_PASSWORD = 8;
const MAX_NAME = 60;
const MAX_PART = 40;
const MAX_PICTURE = 2 * 1024 * 1024;
const PICTURE_TYPE = /^data:image\/(png|jpeg|gif);base64,/;

const STORE_DOWN = 'The account store is unavailable right now. Try again in a moment.';
const fail = (code, reason) => ({ ok: false, code, reason });
const storeDown = () => fail('store-unavailable', STORE_DOWN);

/* The one way an email is written down before it is compared or stored. */
function normaliseEmail(value) {
    return String(value || '').trim().toLowerCase();
}

/**
 * @param {object} deps
 * @param {object} deps.accountStore  the AccountStore port
 * @param {(email: string) => Promise<{ ok: boolean, reason?: string }>} deps.checkEmail
 * @param {(password: string) => string} deps.hashPassword
 * @param {(password: string, hash: string) => boolean} deps.verifyPassword
 * @param {() => string} deps.newAccountId
 * @param {() => Date} [deps.now]
 */
function createAccounts({ accountStore, checkEmail, hashPassword, verifyPassword, newAccountId, now = () => new Date() } = {}) {
    if (!accountStore) throw new Error('createAccounts needs an account store.');
    for (const [name, fn] of Object.entries({ checkEmail, hashPassword, verifyPassword, newAccountId })) {
        if (typeof fn !== 'function') throw new Error(`createAccounts needs ${name}.`);
    }

    /* The profile that rides along with a session, so signing in again shows
       the same name and picture without a page reload. */
    async function profileOf(session) {
        const base = { email: session.email, name: session.name };
        try {
            const user = await accountStore.findUser({ email: session.email });
            if (user) {
                base.name = user.name || base.name;
                base.first = user.first || '';
                base.last = user.last || '';
                base.img = user.avatar || '';
                return base;
            }
        } catch (err) {
            console.error('Could not read the profile:', err.message);
        }
        base.first = '';
        base.last = '';
        base.img = '';
        return base;
    }

    async function signUp({ email, password, name } = {}) {
        const address = normaliseEmail(email);
        const secret = String(password || '');
        const shownName = String(name || '').trim().slice(0, MAX_NAME);

        if (secret.length < MIN_PASSWORD) {
            return fail('weak-password', `Use at least ${MIN_PASSWORD} characters for your password.`);
        }
        const check = await checkEmail(address);
        if (!check.ok) return fail('bad-email', check.reason);

        try {
            if (await accountStore.findUser({ email: address })) {
                return fail('email-taken', 'That email already has an account. Sign in instead.');
            }
            const user = await accountStore.insertUser({
                id: newAccountId(),
                email: address,
                name: shownName || address.split('@')[0],
                passwordHash: hashPassword(secret),
                createdAt: now().toISOString()
            });
            return { ok: true, user };
        } catch (err) {
            console.error('Could not create the account:', err.message);
            return storeDown();
        }
    }

    async function signIn({ email, password } = {}) {
        let user = null;
        try {
            user = await accountStore.findUser({ email: normaliseEmail(email) });
        } catch (err) {
            console.error('Could not read the account:', err.message);
            return storeDown();
        }
        /* Same answer for "no account" and "wrong password", so nobody can
           probe which emails have an account. */
        if (!user || !verifyPassword(String(password || ''), user.passwordHash)) {
            return fail('bad-credentials', 'Email or password is incorrect.');
        }
        return { ok: true, user };
    }

    async function changePassword({ email, currentPassword, newPassword } = {}) {
        const next = String(newPassword || '');
        if (next.length < MIN_PASSWORD) {
            return fail('weak-password', `Use at least ${MIN_PASSWORD} characters for your new password.`);
        }

        let user = null;
        try {
            user = await accountStore.findUser({ email });
        } catch (err) {
            console.error('Could not read the account:', err.message);
            return storeDown();
        }
        if (!user) return fail('account-missing', 'That account no longer exists.');

        /* An account made with Google has no password yet: the first one can be
           set freely. Once a password exists, the current one must be right. */
        if (user.passwordHash && !verifyPassword(String(currentPassword || ''), user.passwordHash)) {
            return fail('wrong-password', 'Your current password is incorrect.');
        }

        try {
            user.passwordHash = hashPassword(next);
            await accountStore.updateUser(user);
        } catch (err) {
            console.error('Could not save the new password:', err.message);
            return storeDown();
        }
        return { ok: true };
    }

    async function updateProfile({ email, first, last, img } = {}) {
        const firstName = String(first || '').trim().slice(0, MAX_PART);
        const lastName = String(last || '').trim().slice(0, MAX_PART);
        const picture = String(img || '');

        if (!firstName) return fail('name-required', 'Enter a first name.');
        if (picture && !PICTURE_TYPE.test(picture)) {
            return fail('bad-image', 'That picture is not a PNG, JPEG or GIF image.');
        }
        if (picture.length > MAX_PICTURE) {
            return fail('image-too-large', 'That picture is too large. Choose a smaller one.');
        }

        let user = null;
        try {
            user = await accountStore.findUser({ email });
        } catch (err) {
            console.error('Could not read the account:', err.message);
            return storeDown();
        }
        if (!user) return fail('account-missing', 'That account no longer exists.');

        try {
            user.first = firstName;
            user.last = lastName;
            user.name = `${firstName} ${lastName}`.trim();
            user.avatar = picture;
            user = await accountStore.updateUser(user);
        } catch (err) {
            console.error('Could not save the profile:', err.message);
            return storeDown();
        }
        return { ok: true, user: { email: user.email, name: user.name, first: firstName, last: lastName, img: picture } };
    }

    /* A person the identity provider (Google) has already vouched for. The
       same email rules apply as for a local sign up, so a blocked domain
       stays blocked. */
    async function signInWithIdentity({ email, subject, name } = {}) {
        const address = normaliseEmail(email);
        const check = await checkEmail(address);
        if (!check.ok) return fail('bad-email', check.reason);

        try {
            let user = await accountStore.findUser({ email: address, googleId: subject });
            if (user) {
                /* Link the Google account to the existing local one, once. */
                if (!user.googleId) user.googleId = subject;
                if (!user.name && name) user.name = String(name).slice(0, MAX_NAME);
                user = await accountStore.updateUser(user);
            } else {
                user = await accountStore.insertUser({
                    id: newAccountId(),
                    email: address,
                    name: String(name || address.split('@')[0]).slice(0, MAX_NAME),
                    googleId: subject,
                    provider: 'google',
                    createdAt: now().toISOString()
                });
            }
            return { ok: true, user };
        } catch (err) {
            console.error('Could not save the Google account:', err.message);
            return storeDown();
        }
    }

    return { normaliseEmail, checkEmail, profileOf, signUp, signIn, changePassword, updateProfile, signInWithIdentity };
}

module.exports = { createAccounts, normaliseEmail, MIN_PASSWORD };
