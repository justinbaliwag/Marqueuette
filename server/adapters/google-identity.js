/* ====================================================================
   GOOGLE IDENTITY (outbound adapter for the IdentityProvider port)
   --------------------------------------------------------------------
   Everything that is specific to Google sign-in lives here: the sign-in
   address, the one-time state value, swapping the code for a token and
   checking the signature, issuer, audience and expiry of that token.

   The app asks only the port's questions (is it set up, where do I send
   the browser, who is this code for?), so another provider such as
   Keycloak with OIDC can replace this file without touching the router
   or the account rules.
   ==================================================================== */

const crypto = require('node:crypto');

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const CERT_TTL = 60 * 60 * 1000;

/**
 * @param {{ clientId?: string, clientSecret?: string, redirectUri?: string,
 *           fetchImpl?: Function, now?: () => number }} options
 */
function createGoogleIdentity({ clientId = '', clientSecret = '', redirectUri = '', fetchImpl = globalThis.fetch, now = Date.now } = {}) {
    let certCache = null;   // Google's public keys, kept for an hour

    const ready = () => Boolean(clientId && clientSecret);

    /* Which settings are still empty, so the sheet can say what to add. */
    function missing() {
        const names = [];
        if (!clientId) names.push('GOOGLE_CLIENT_ID');
        if (!clientSecret) names.push('GOOGLE_CLIENT_SECRET');
        return names;
    }

    const newState = () => crypto.randomBytes(24).toString('hex');

    function authorizationUrl(state) {
        const url = new URL(AUTH_URL);
        url.searchParams.set('client_id', clientId);
        url.searchParams.set('redirect_uri', redirectUri);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('scope', 'openid email profile');   // nothing beyond a name and an email
        url.searchParams.set('state', state);
        url.searchParams.set('prompt', 'select_account');
        return url.toString();
    }

    async function certs() {
        if (certCache && now() - certCache.at < CERT_TTL) return certCache.keys;
        const response = await fetchImpl(CERTS_URL);
        if (!response.ok) throw new Error('Could not load Google signing keys.');
        const keys = (await response.json()).keys || [];
        certCache = { at: now(), keys };
        return keys;
    }

    /* Signature, issuer, audience and expiry: a token that fails any of these
       is never trusted. */
    async function verifyIdToken(idToken) {
        const parts = String(idToken || '').split('.');
        if (parts.length !== 3) throw new Error('Bad ID token.');
        const [head, body, sig] = parts;
        const header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));

        if (header.alg !== 'RS256') throw new Error('Unexpected token algorithm.');
        const jwk = (await certs()).find(key => key.kid === header.kid);
        if (!jwk) throw new Error('Google key not found.');
        const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
        const good = crypto.verify('sha256', Buffer.from(`${head}.${body}`), publicKey, Buffer.from(sig, 'base64url'));
        if (!good) throw new Error('Token signature is not valid.');

        if (payload.iss !== 'accounts.google.com' && payload.iss !== 'https://accounts.google.com') {
            throw new Error('Token came from the wrong issuer.');
        }
        if (payload.aud !== clientId) throw new Error('Token was minted for another app.');
        if (!payload.exp || payload.exp < Math.floor(now() / 1000)) throw new Error('Google sign-in expired. Try again.');
        if (payload.email_verified === false) throw new Error('That Google email is not verified.');
        if (!payload.email) throw new Error('Google did not share an email address.');
        return payload;
    }

    /* Swaps the one-time code for a verified person: { email, subject, name }.
       Any failure throws an Error whose message is safe to show. */
    async function profileFromCode(code) {
        const response = await fetchImpl(TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                code,
                client_id: clientId,
                client_secret: clientSecret,
                redirect_uri: redirectUri,
                grant_type: 'authorization_code'
            })
        });
        const tokens = await response.json().catch(() => ({}));
        if (!response.ok || !tokens.id_token) {
            console.error('Google token exchange failed:', tokens.error || response.status);
            throw new Error('Google could not confirm the sign-in. Try again.');
        }
        const payload = await verifyIdToken(tokens.id_token);
        return { email: String(payload.email), subject: payload.sub, name: payload.name };
    }

    return { ready, missing, newState, authorizationUrl, profileFromCode, verifyIdToken };
}

module.exports = { createGoogleIdentity };
