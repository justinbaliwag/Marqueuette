/* ============================================================================
   Marqueuette — sign in / sign up / guest on the landing page
   ----------------------------------------------------------------------------
   The sheet opens when "Get Started" is clicked. Three ways in:
     - Sign up / Sign in  -> local server (accounts on this computer)
     - Continue with guest -> browser flag only, no account
     - Google             -> real Google sign-in when GOOGLE_CLIENT_ID and
                             GOOGLE_CLIENT_SECRET are in .env (else it says so)
   ========================================================================== */

(() => {
    'use strict';

    const GUEST_KEY = 'marqueuette_guest';
    const PENDING_KEY = 'marqueuette_pending_view';
    // Old names, kept only so someone already signed in stays signed in.
    const LEGACY_GUEST_KEY = 'marqueuet_guest';
    const LEGACY_PENDING_KEY = 'marqueuet_pending_view';
    try {
        if (!localStorage.getItem(GUEST_KEY) && localStorage.getItem(LEGACY_GUEST_KEY) === '1') {
            localStorage.setItem(GUEST_KEY, '1');
            localStorage.removeItem(LEGACY_GUEST_KEY);
        }
    } catch (_) {}
    try {
        const oldPending = sessionStorage.getItem(LEGACY_PENDING_KEY);
        if (oldPending && !sessionStorage.getItem(PENDING_KEY)) {
            sessionStorage.setItem(PENDING_KEY, oldPending);
            sessionStorage.removeItem(LEGACY_PENDING_KEY);
        }
    } catch (_) {}

    let state = { user: null, guest: false, mode: 'signup' };
    let busy = false;
    let pendingEmail = '';

    /* ------------------------------ build UI ------------------------------ */
    const scrim = document.createElement('div');
    scrim.className = 'mq-auth-scrim';
    scrim.setAttribute('role', 'dialog');
    scrim.setAttribute('aria-modal', 'true');
    scrim.setAttribute('aria-labelledby', 'mqAuthTitle');
    scrim.innerHTML = `
      <div class="mq-auth-sheet" role="document">
        <button type="button" class="mq-auth-close" aria-label="Close">&times;</button>

        <span class="mq-auth-mark"><i></i>Marqueuette</span>
        <h2 class="mq-auth-title" id="mqAuthTitle">Welcome back</h2>
        <p class="mq-auth-sub" id="mqAuthSub">One workspace for every brand matchup you want to read.</p>

        <div class="mq-auth-tabs" role="tablist" aria-label="Sign in or sign up">
          <button type="button" role="tab" data-mode="signin" aria-selected="false">Sign in</button>
          <button type="button" role="tab" data-mode="signup" aria-selected="true">Sign up</button>
        </div>

        <form id="mqAuthForm" novalidate>
          <div class="mq-field" id="mqNameField" hidden>
            <label for="mqName">What do you want to be called? <span aria-hidden="true">(optional)</span></label>
            <input id="mqName" type="text" autocomplete="name" placeholder="Juan" maxlength="60">
            <div class="mq-hint" id="mqNameHint"></div>
          </div>

          <div class="mq-field">
            <label for="mqEmail">Email</label>
            <input id="mqEmail" type="email" autocomplete="email" placeholder="you@example.com" required>
            <div class="mq-hint" id="mqEmailHint"></div>
          </div>

          <div class="mq-field">
            <label for="mqPassword">Password</label>
            <div class="mq-input-wrap">
              <input id="mqPassword" type="password" autocomplete="new-password" placeholder="At least 8 characters" required>
              <button type="button" class="mq-eye" data-eye="mqPassword" aria-label="Show password" aria-pressed="false"></button>
            </div>
            <div class="mq-hint" id="mqPassHint"></div>
          </div>

          <div class="mq-field" id="mqConfirmField" hidden>
            <label for="mqConfirm">Confirm password</label>
            <div class="mq-input-wrap">
              <input id="mqConfirm" type="password" autocomplete="new-password" placeholder="Type it again" required>
              <button type="button" class="mq-eye" data-eye="mqConfirm" aria-label="Show password" aria-pressed="false"></button>
            </div>
            <div class="mq-hint" id="mqConfirmHint"></div>
          </div>

          <button type="submit" class="mq-auth-primary" id="mqSubmit">Create account</button>
        </form>

        <div class="mq-auth-success" id="mqSuccessPanel" hidden>
          <p class="mq-auth-success-lead" id="mqSuccessLead"></p>
          <button type="button" class="mq-auth-primary" id="mqSuccess">Sign in now</button>
        </div>

        <div class="mq-auth-msg" id="mqMsg" role="status" aria-live="polite"></div>

        <div class="mq-auth-or">or</div>

        <button type="button" class="mq-auth-google" id="mqGoogle">
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.6 30.4 0 24 0 14.6 0 6.4 4.9 2.4 12l7.9 6.1C16.5 13 20 9.5 24 9.5z"/>
            <path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.7 6.9l7.6 5.9c4.4-4.1 6.8-10.1 6.8-17.2z"/>
            <path fill="#FBBC05" d="M10.3 28.1c-.5-1.4-.8-2.9-.8-4.1s.3-2.7.8-4.1l-7.9-6.1C.9 17.1 0 20.4 0 24s.9 6.9 2.4 10.2l7.9-6.1z"/>
            <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.8-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.2 2.3-4 0-7.5-3.5-9.7-8.5l-7.9 6.1C6.4 43.1 14.6 48 24 48z"/>
          </svg>
          Continue with Google
        </button>

        <div class="mq-auth-divider"></div>

        <button type="button" class="mq-auth-guest" id="mqGuest">Continue as a guest</button>

      </div>
    `;
    document.body.appendChild(scrim);

    const sheet = scrim.querySelector('.mq-auth-sheet');
    const titleEl = scrim.querySelector('#mqAuthTitle');
    const subEl = scrim.querySelector('#mqAuthSub');
    const form = scrim.querySelector('#mqAuthForm');
    const nameField = scrim.querySelector('#mqNameField');
    const nameInput = scrim.querySelector('#mqName');
    const emailInput = scrim.querySelector('#mqEmail');
    const passInput = scrim.querySelector('#mqPassword');
    const confirmField = scrim.querySelector('#mqConfirmField');
    const confirmInput = scrim.querySelector('#mqConfirm');
    const confirmHint = scrim.querySelector('#mqConfirmHint');
    const emailHint = scrim.querySelector('#mqEmailHint');
    const passHint = scrim.querySelector('#mqPassHint');
    const submitBtn = scrim.querySelector('#mqSubmit');
    const successBtn = scrim.querySelector('#mqSuccess');
    const successPanel = scrim.querySelector('#mqSuccessPanel');
    const successLead = scrim.querySelector('#mqSuccessLead');
    const msgEl = scrim.querySelector('#mqMsg');
    const googleBtn = scrim.querySelector('#mqGoogle');
    const guestBtn = scrim.querySelector('#mqGuest');
    const closeBtn = scrim.querySelector('.mq-auth-close');
    const tabs = [...scrim.querySelectorAll('.mq-auth-tabs button')];

    /* -------------------------- signed-in chip ----------------------------- */
    const header = document.getElementById('pvHeader');
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'mq-user-chip';
    chip.innerHTML = '<span class="mq-user-avatar"></span><span class="mq-user-name"></span>';
    if (header) header.insertBefore(chip, header.querySelector('.pv-cta-pill'));

    function paintChip() {
        const miniAvatar = document.getElementById('userMiniAvatar');
        const miniName = document.getElementById('userMiniName');
        const label = state.user ? (state.user.name || state.user.email) : 'Guest';
        if (miniAvatar && miniName) {
            miniAvatar.textContent = state.user ? label.charAt(0).toUpperCase() : 'G';
            miniName.textContent = label;
        }
        /* The bottom-left chip follows whatever Settings saved: a picture when
           there is one, otherwise the first letter of the name. */
        if (window.paintAccount) window.paintAccount();
        if (!chip) return;
        if (state.user) {
            chip.classList.add('is-on');
            chip.querySelector('.mq-user-avatar').textContent = (state.user.name || state.user.email).charAt(0).toUpperCase();
            chip.querySelector('.mq-user-name').textContent = state.user.name || state.user.email;
            chip.title = state.user.email + ' — click to go to the welcome page';
        } else if (state.guest) {
            chip.classList.add('is-on');
            chip.querySelector('.mq-user-avatar').textContent = 'G';
            chip.querySelector('.mq-user-name').textContent = 'Guest';
            chip.title = 'Browsing as a guest — click to sign in';
        } else {
            chip.classList.remove('is-on');
        }
    }

    chip.addEventListener('click', () => {
        // Standing on the landing page while signed in: the chip is the way back
        // there, not a silent sign-out. Signing out is a real button in the app.
        if (state.user) { closeSheet(); if (window.showHeroLanding) window.showHeroLanding(); return; }
        // A guest gets a real way back in, instead of a browser flag that is
        // easy to lose. The landing page stays signed out until they choose.
        if (state.guest) { endGuest(); openSheet('signin'); return; }
        openSheet('signin');
    });

    function endGuest() {
        state.guest = false;
        try { localStorage.removeItem(GUEST_KEY); } catch (_) {}
        paintChip();
    }

    /* ------------------------------ messages ------------------------------ */
    function say(text, kind) {
        msgEl.textContent = text || '';
        msgEl.className = 'mq-auth-msg' + (text ? ' is-' + (kind || 'error') : '');
    }

    function setBusy(v) {
        busy = v;
        submitBtn.disabled = v;
        submitBtn.textContent = v
            ? 'One moment…'
            : (state.mode === 'signup' ? 'Create account' : 'Sign in');
    }

    /* ------------------------------- modes -------------------------------- */
    function setMode(mode) {
        state.mode = mode;
        const signup = mode === 'signup';
        form.hidden = false;
        successPanel.hidden = true;
        tabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.mode === mode)));
        nameField.hidden = !signup;
        confirmField.hidden = !signup;
        passInput.autocomplete = signup ? 'new-password' : 'current-password';
        passInput.placeholder = signup ? 'At least 8 characters' : 'Your password';
        confirmInput.value = '';
        confirmInput.type = 'password';
        confirmHint.textContent = '';
        confirmHint.className = 'mq-hint';
        paintEyes();
        titleEl.textContent = signup ? 'Create your account' : 'Welcome back';
        subEl.textContent = signup
            ? 'Make an account to keep your matchups, or try it as a guest first.'
            : 'Sign in to pick up where you left off.';
        googleBtn.hidden = !googleAvailable;
        if (googleOr) googleOr.hidden = !googleAvailable;
        guestBtn.hidden = mode !== 'signup';
        submitBtn.textContent = signup ? 'Create account' : 'Sign in';
        say('');
        passHint.textContent = '';
        emailHint.textContent = '';
        emailHint.className = 'mq-hint';
    }

    tabs.forEach(t => t.addEventListener('click', () => setMode(t.dataset.mode)));

    /* --------------------------- email live check -------------------------- */
    let emailTimer = null;
    emailInput.addEventListener('input', () => {
        clearTimeout(emailTimer);
        const value = emailInput.value.trim();
        if (!value) { emailHint.textContent = ''; emailHint.className = 'mq-hint'; return; }
        emailHint.textContent = 'Checking…';
        emailHint.className = 'mq-hint';
        emailTimer = setTimeout(async () => {
            try {
                const r = await accounts().checkEmail(value);
                if (!emailInput.value.trim()) return;
                if (r.ok) {
                    emailHint.textContent = 'Looks good.';
                    emailHint.className = 'mq-hint is-good';
                } else {
                    emailHint.textContent = r.reason || 'That email cannot be used.';
                    emailHint.className = 'mq-hint is-bad';
                }
            } catch (_) {
                emailHint.textContent = 'Cannot reach the server — start it with npm start.';
                emailHint.className = 'mq-hint is-bad';
            }
        }, 400);
    });

    passInput.addEventListener('input', () => {
        if (state.mode !== 'signup') { passHint.textContent = ''; return; }
        const n = passInput.value.length;
        if (!n) { passHint.textContent = ''; return; }
        passHint.textContent = n < 8 ? `${8 - n} more characters needed.` : 'Good length.';
        passHint.className = 'mq-hint' + (n < 8 ? ' is-bad' : ' is-good');
    });

    confirmInput.addEventListener('input', () => {
        if (state.mode !== 'signup') { confirmHint.textContent = ''; return; }
        const a = passInput.value, b = confirmInput.value;
        if (!b) { confirmHint.textContent = ''; confirmHint.className = 'mq-hint'; return; }
        const same = a === b;
        confirmHint.textContent = same ? 'Both passwords match.' : 'These passwords do not match yet.';
        confirmHint.className = 'mq-hint' + (same ? ' is-good' : ' is-bad');
    });

    /* ------------------------------- eye buttons ---------------------------- */
    /* Each password field gets a small button that switches between hidden and
       visible text, so a person can check what they typed. */
    const eyeButtons = [...scrim.querySelectorAll('.mq-eye')];
    const EYE_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
    const EYE_SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 20 20 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

    function paintEye(btn) {
        const input = scrim.querySelector('#' + btn.dataset.eye);
        const shown = input.type === 'text';
        btn.innerHTML = shown ? EYE_SHUT : EYE_OPEN;
        btn.setAttribute('aria-pressed', String(shown));
        btn.setAttribute('aria-label', shown ? 'Hide password' : 'Show password');
        btn.title = shown ? 'Hide password' : 'Show password';
    }

    function paintEyes() { eyeButtons.forEach(paintEye); }

    eyeButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const input = scrim.querySelector('#' + btn.dataset.eye);
            input.type = input.type === 'text' ? 'password' : 'text';
            paintEye(btn);
            input.focus();
        });
    });

    /* ------------------------------ requests ------------------------------ */
    /* Every account request goes through the account door wired in
       js/composition/app.js, so this page never learns the server's paths. */
    function accounts() {
        if (window.WST && window.WST.account) return window.WST.account;
        const adapters = window.WSTAdapters || {};
        if (!window.__mqAccount) window.__mqAccount = adapters.createAccountGateway();
        return window.__mqAccount;
    }

    async function signIn(email, password) {
        return accounts().signIn(email, password);
    }

    async function signUp(email, password, name) {
        return accounts().signUp(email, password, name);
    }

    async function signOutRequest() {
        return accounts().signOut();
    }

    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (busy) return;

        const email = emailInput.value.trim();
        const password = passInput.value;
        if (!email) return say('Enter your email address.');
        if (!password) return say('Enter your password.');
        if (state.mode === 'signup') {
            if (password.length < 8) return say('Use at least 8 characters for your password.');
            if (!confirmInput.value) return say('Type your password again to confirm it.');
            if (confirmInput.value !== password) return say('The two passwords do not match.');
        }

        setBusy(true);
        say('');
        try {
            const r = state.mode === 'signup'
                ? await signUp(email, password, nameInput.value.trim())
                : await signIn(email, password);
            state.user = r.user;
            state.guest = false;
            try { localStorage.removeItem(GUEST_KEY); } catch (_) {}
            paintChip();
            if (state.mode === 'signup') {
                // Sign-up ends on the success message: the account exists, so the
                // person reads it and then signs in on purpose.
                form.hidden = true;
                successPanel.hidden = false;
                pendingEmail = email;
                const who = r.user.name ? `${r.user.name} (${r.user.email})` : r.user.email;
                titleEl.textContent = 'Account created';
                subEl.textContent = 'It is saved on this computer. Sign in with the same email and password.';
                say(`Account created for ${who}. Sign in to open your workspace.`, 'ok');
                successLead.textContent = `Sign in as ${who} to open your workspace. Your email is filled in for you.`;
                try { await signOutRequest(); } catch (_) {}
                state.user = null;
                paintChip();
                if (window.paintAccount) window.paintAccount();
            } else {
                /* The saved name and picture come back with the sign-in answer,
                   so the sidebar shows them straight away. */
                if (window.mqSetProfile) window.mqSetProfile(r.user);
                say('Signed in. Opening your workspace…', 'ok');
                if (window.paintAccount) window.paintAccount();
                setTimeout(() => { closeSheet(); enterApp(); }, 700);
            }
        } catch (err) {
            const reason = (err.data && err.data.reason) || err.message || 'Something went wrong.';
            say(reason);
            if (err.status === 429) msgEl.classList.add('is-warn');
        } finally {
            setBusy(false);
        }
    });

    googleBtn.addEventListener('click', async () => {
        if (googleBtn.disabled || busy) return;
        if (!googleAvailable) await checkGoogle();
        if (!googleAvailable) {
            return say(googleBtn.dataset.reason || 'Google sign-in is not set up yet.', 'warn');
        }
        say('Opening Google…');
        try {
            if (!sessionStorage.getItem(PENDING_KEY)) sessionStorage.setItem(PENDING_KEY, 'compare');
        } catch (_) {}
        // Server-side flow: the browser leaves for Google and comes back signed in.
        window.location.assign(accounts().googleStartUrl());
    });

    guestBtn.addEventListener('click', () => {
        state.guest = true;
        state.user = null;
        try { localStorage.setItem(GUEST_KEY, '1'); } catch (_) {}
        paintChip();
        closeSheet();
        enterApp();
    });

    successBtn.addEventListener('click', () => {
        const created = pendingEmail;
        setMode('signin');
        if (created) emailInput.value = created;
        passInput.value = '';                 // never carry the old password over
        confirmInput.value = '';
        passHint.textContent = '';
        passHint.className = 'mq-hint';
        say(created ? `Sign in as ${created}.` : 'Sign in to continue.', 'ok');
        emailInput.focus();
    });

    /* --------------------------- open / close ----------------------------- */
    let lastFocused = null;

    function openSheet(mode) {
        lastFocused = document.activeElement;
        setMode(mode || (state.user ? 'signin' : 'signup'));
        scrim.classList.add('is-open');
        document.documentElement.classList.add('mq-auth-lock');
        const hero = document.getElementById('heroLanding');
        if (hero) hero.inert = true;
        checkGoogle();
        setTimeout(() => (state.mode === 'signup' ? emailInput : emailInput).focus(), 260);
    }

    function closeSheet() {
        scrim.classList.remove('is-open');
        document.documentElement.classList.remove('mq-auth-lock');
        const hero = document.getElementById('heroLanding');
        if (hero && !hero.classList.contains('is-hidden')) hero.inert = false;
        if (lastFocused && lastFocused.focus) lastFocused.focus();
    }

    closeBtn.addEventListener('click', closeSheet);
    scrim.addEventListener('mousedown', e => { if (e.target === scrim) closeSheet(); });
    scrim.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); return; }
        if (e.key !== 'Tab') return;
        // keep focus inside the sheet while it is open
        const focusables = [...sheet.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])')]
            .filter(el => !el.disabled && el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    /* ------------------------------ enter app ----------------------------- */
    function enterApp() {
        let view = 'compare';
        try {
            const pending = sessionStorage.getItem(PENDING_KEY);
            if (pending) { view = pending; sessionStorage.removeItem(PENDING_KEY); }
        } catch (_) {}
        if (window.enterWorkspace) window.enterWorkspace(view);
        /* A fresh sign-in starts on the visit list, so the account's saved
           comparisons are read back here as well, not only on page load. */
        if (state.user && window.mqLoadHistory) window.mqLoadHistory();
    }

    /* Replace the direct "Get Started" jumps with the sign-in sheet. */
    function gate(targetView, ev) {
        if (state.user || state.guest) {
            if (window.enterWorkspace) window.enterWorkspace(targetView, ev);
            return;
        }
        try { sessionStorage.setItem(PENDING_KEY, targetView || 'compare'); } catch (_) {}
        openSheet('signup');
    }
    window.mqRequestAuth = gate;
    /* Settings offers a Sign in button to a guest; it opens the sign-in sheet. */
    window.mqOpenAuth = function(mode) { openSheet(mode || 'signin'); };

    // Every existing "Get Started" button calls enterWorkspace directly; capture
    // those clicks on the landing page before they reach the app shell.
    const landing = document.getElementById('heroLanding');
    if (landing) {
        landing.addEventListener('click', e => {
            const trigger = e.target.closest('[onclick*="enterWorkspace"], #heroGetStartedBtn, .pv-cta-pill');
            if (!trigger) return;
            if (state.user || state.guest) return;      // already through, let it pass
            e.preventDefault();
            e.stopImmediatePropagation();
            gate('compare', e);
        }, true);
    }

    /* openMatchup (from landing.js) must also respect the gate */
    const originalOpenMatchup = window.openMatchup;
    window.openMatchup = function (q, mode, ev) {
        if (!state.user && !state.guest) { gate('compare', ev); return; }
        if (originalOpenMatchup) originalOpenMatchup(q, mode, ev);
    };

    /* ----------------------------- google status --------------------------- */
    // Ask the server whether Google is set up. When it is not (no GOOGLE_CLIENT_ID
    // and GOOGLE_CLIENT_SECRET in .env), the button and its "or" divider are taken
    // off the sheet entirely, so a fresh clone shows only email/password and guest.
    const googleOr = scrim.querySelector('.mq-auth-or');
    let googleAvailable = false;
    async function checkGoogle() {
        try {
            const st = await accounts().googleStatus();
            googleAvailable = !!st.available;
            googleBtn.dataset.reason = st.reason || '';
        } catch (_) {
            googleAvailable = false;
        }
        googleBtn.hidden = !googleAvailable;
        googleBtn.setAttribute('aria-hidden', String(!googleAvailable));
        if (googleOr) googleOr.hidden = !googleAvailable;
        return googleAvailable;
    }

    googleBtn.addEventListener('mouseenter', () => {
        if (!googleAvailable && googleBtn.dataset.reason) say(googleBtn.dataset.reason, 'warn');
    });

    /* ------------------------------ session ------------------------------- */
    async function restore() {
        try {
            const user = await accounts().session();
            if (user) { state.user = user; state.guest = false; }
        } catch (_) {
            // server not running: still allow guest browsing
        }
        if (!state.user) {
            try { state.guest = localStorage.getItem(GUEST_KEY) === '1'; } catch (_) {}
        }
        paintChip();
        if (window.__mqGuest) window.__mqGuest = state.guest || !!state.user;
        /* The saved profile comes with the session, so Settings opens showing
           the name and picture the person picked, not a blank card. */
        if (state.user && window.mqSetProfile) window.mqSetProfile(state.user);
        if (state.user && window.mqLoadHistory) window.mqLoadHistory();
    }

    async function signOut(message) {
        try { await signOutRequest(); } catch (_) {}
        state.user = null;
        state.guest = false;
        pendingEmail = '';
        nameInput.value = '';
        passInput.value = '';
        confirmInput.value = '';
        try { localStorage.removeItem(GUEST_KEY); } catch (_) {}
        /* The saved list belongs to the account that just left this page. */
        if (window.mqResetHistory) window.mqResetHistory();
        if (window.mqResetProfile) window.mqResetProfile();
        paintChip();
        if (window.showHeroLanding) window.showHeroLanding();
        setMode('signin');
        openSheet('signin');
        say(typeof message === 'string' ? message : 'You are signed out. Sign in again whenever you are ready.', 'ok');
    }
    window.mqSignOut = signOut;
    window.addEventListener('mq:session-expired', () => {
        if (state.user) signOut('Your session ended. Sign in again to continue.');
    });

    /* What the sidebar profile shows: the signed-in account, or null for guest. */
    window.mqAccount = () => state.user;

    /* Settings saves a name and picture on the server; this puts the saved
       values on the signed-in account, so every place that reads it agrees. */
    window.mqSetProfile = function(profile) {
        if (!state.user || !profile) return;
        state.user = Object.assign({}, state.user, {
            name: profile.name || state.user.name,
            first: typeof profile.first === 'string' ? profile.first : (state.user.first || ''),
            last: typeof profile.last === 'string' ? profile.last : (state.user.last || ''),
            img: typeof profile.img === 'string' ? profile.img : (state.user.img || '')
        });
        paintChip();
        if (window.paintAccount) window.paintAccount();
    };

    /* ------------------------- sign-out confirmation ------------------------ */
    /* Signing out deletes the session on the server, so the button asks first
       instead of dropping someone out of the workspace on a mis-click. */
    let confirmScrim = null;
    let confirmDone = null;

    function buildConfirm() {
        const el = document.createElement('div');
        el.className = 'mq-confirm-scrim';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        el.setAttribute('aria-labelledby', 'mqConfirmTitle');
        el.hidden = true;
        el.innerHTML = `
          <div class="mq-confirm-card" role="document">
            <h3 class="mq-confirm-title" id="mqConfirmTitle">Sign out?</h3>
            <p class="mq-confirm-text">You will leave the workspace and go back to the welcome page. Your account stays saved on this computer, so you can sign in again any time.</p>
            <div class="mq-confirm-actions">
              <button type="button" class="mq-confirm-btn" id="mqConfirmStay">Stay signed in</button>
              <button type="button" class="mq-confirm-btn mq-confirm-btn--go" id="mqConfirmGo">Sign out</button>
            </div>
          </div>`;
        document.body.appendChild(el);
        el.querySelector('#mqConfirmStay').addEventListener('click', () => closeConfirm(false));
        el.querySelector('#mqConfirmGo').addEventListener('click', () => closeConfirm(true));
        el.addEventListener('click', e => { if (e.target === el) closeConfirm(false); });
        return el;
    }

    function closeConfirm(goAhead) {
        if (!confirmScrim) return;
        confirmScrim.hidden = true;
        document.documentElement.classList.remove('mq-auth-lock');
        const done = confirmDone;
        confirmDone = null;
        if (done) done(goAhead);
    }

    function askSignOut() {
        if (!confirmScrim) confirmScrim = buildConfirm();
        return new Promise(resolve => {
            confirmDone = resolve;
            document.documentElement.classList.add('mq-auth-lock');
            confirmScrim.hidden = false;
            setTimeout(() => {
                const stay = confirmScrim.querySelector('#mqConfirmStay');
                if (stay) stay.focus();
            }, 30);
        });
    }

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && confirmScrim && !confirmScrim.hidden) {
            e.preventDefault();
            closeConfirm(false);
        }
    });

    /* The app sidebar has a real sign-out button; it asks first, then signs out. */
    const signOutBtn = document.getElementById('signOutBtn');
    if (signOutBtn) signOutBtn.addEventListener('click', async () => {
        const goAhead = await askSignOut();
        if (goAhead) signOut();
    });

    /* A guest is a browser flag, so leaving the app and coming back to the
       landing page used to ask them to sign in again. This page is the same
       single page, so the flag survives a view switch; it is only dropped
       when the person chooses to sign out. */

    /* Coming back from Google: the server redirects to /?auth=google or
       /?auth=error&reason=... so the page can say what happened. */
    async function handleGoogleReturn() {
        let params;
        try { params = new URLSearchParams(window.location.search); } catch (_) { return; }
        const auth = params.get('auth');
        if (!auth) return;

        const clean = window.location.pathname;
        try { window.history.replaceState({}, '', clean); } catch (_) {}

        if (auth === 'google') {
            await restore();
            if (state.user) {
                try { localStorage.removeItem(GUEST_KEY); } catch (_) {}
                paintChip();
                if (window.paintAccount) window.paintAccount();
                /* Straight into the workspace. Opening the sheet here again
                   looked like the sign-in had failed and was asking once more,
                   so the way back from Google skips it entirely. */
                closeSheet();
                enterApp();
                return;
            }
            openSheet('signin');
            say('Google signed you in, but the session did not stick. Try again.', 'warn');
            return;
        }

        openSheet('signin');
        say(params.get('reason') || 'Google sign-in did not complete.', 'warn');
    }

    setMode('signup');
    restore().then(() => {
        checkGoogle();
        handleGoogleReturn();
    });
})();
