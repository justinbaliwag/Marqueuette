/* ====================================================================
   WEB SHELL (HTTP edge: headers and the files the page is served from)
   --------------------------------------------------------------------
   Everything that is about serving the page itself rather than about
   what the app does: the safety headers on every answer, and the few
   folders the browser may load. Composition mounts it; it holds no
   settings, no store and no use case.
   ==================================================================== */

const express = require('express');
const path = require('path');

/* Safety headers on every answer: the page may only load itself and the
   things it needs, cannot be framed by another site, and browsers stop
   guessing what a file is. */
function securityHeaders() {
    const policy = [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data:",
        "connect-src 'self'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'"
    ].join('; ');

    return (req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'same-origin');
        res.setHeader('Content-Security-Policy', policy);
        next();
    };
}

/* Serve the app itself so the login cookie works (file:// pages cannot keep
   one). Only the folders the page needs are public: server code,
   node_modules, docs and the saved posts stay private. */
function mountPage(app, rootDir) {
    app.get('/', (req, res) => res.sendFile(path.join(rootDir, 'index.html')));
    app.get('/index.html', (req, res) => res.sendFile(path.join(rootDir, 'index.html')));
    app.use('/css', express.static(path.join(rootDir, 'css')));
    app.use('/js', express.static(path.join(rootDir, 'js')));
    app.use('/assets', express.static(path.join(rootDir, 'assets')));
}

/* Anything else that is not an API call is simply not here. */
function notFound() {
    return (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        res.status(404).type('text').send('Not found');
    };
}

module.exports = { securityHeaders, mountPage, notFound };
