// spotify.js — main process only.
//
// Spotify login (Authorization Code + PKCE, no client secret) and the Web API
// calls the app needs: search, play, pause, now playing.
//
// Playback goes through Spotify Connect: we control the Spotify app the user
// already has open (desktop, phone, …). That needs a Premium account, but no
// in-app audio / Widevine.
//
// Setup (developer.spotify.com/dashboard):
//   - Redirect URI: http://127.0.0.1:8888/callback  (must match REDIRECT_URI)
//   - APIs: Web API
//   - .env: SPOTIFY_CLIENT_ID=...
//
// The refresh token is stored in the app's userData folder, encrypted with
// Electron's safeStorage when the OS keyring is available.

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { app, safeStorage, shell } = require('electron');

const REDIRECT_URI = process.env.SPOTIFY_REDIRECT_URI || 'http://127.0.0.1:8888/callback';
const SCOPES = [
    'user-read-playback-state',
    'user-modify-playback-state',
    'user-read-currently-playing',
].join(' ');
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const ACCOUNTS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';

let accessToken = null;
let accessTokenExpiresAt = 0;
let refreshToken = null;
let pendingLogin = null;

function clientId() {
    const id = process.env.SPOTIFY_CLIENT_ID;
    if (!id) throw new Error('SPOTIFY_CLIENT_ID mancante nel file .env');
    return id;
}

// --- Token storage ----------------------------------------------------------

function tokenFile() {
    return path.join(app.getPath('userData'), 'spotify-token.bin');
}

function saveRefreshToken(token) {
    refreshToken = token;
    const file = tokenFile();
    if (!token) {
        fs.rmSync(file, { force: true });
        return;
    }
    const data = safeStorage.isEncryptionAvailable()
        ? Buffer.concat([Buffer.from('enc:'), safeStorage.encryptString(token)])
        : Buffer.from('raw:' + token);
    fs.writeFileSync(file, data, { mode: 0o600 });
}

function loadRefreshToken() {
    try {
        const data = fs.readFileSync(tokenFile());
        const tag = data.subarray(0, 4).toString();
        const body = data.subarray(4);
        if (tag === 'enc:') return safeStorage.decryptString(body);
        if (tag === 'raw:') return body.toString();
    } catch { /* no saved login */ }
    return null;
}

// --- OAuth (PKCE) -----------------------------------------------------------

function base64url(buf) {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function tokenRequest(params) {
    const res = await fetch(`${ACCOUNTS}/api/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId(), ...params }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        const err = new Error(`Spotify token: ${json.error_description || json.error || res.status}`);
        err.oauthError = json.error;
        throw err;
    }
    accessToken = json.access_token;
    accessTokenExpiresAt = Date.now() + (json.expires_in - 60) * 1000;
    // Spotify may rotate the refresh token; keep the old one if it doesn't.
    if (json.refresh_token) saveRefreshToken(json.refresh_token);
}

function login() {
    if (pendingLogin) return pendingLogin;

    const verifier = base64url(crypto.randomBytes(64));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const state = base64url(crypto.randomBytes(16));
    const redirect = new URL(REDIRECT_URI);

    pendingLogin = new Promise((resolve, reject) => {
        let timer = null;
        const finish = (err) => {
            clearTimeout(timer);
            server.close();
            pendingLogin = null;
            if (err) reject(err); else resolve(status());
        };

        const server = http.createServer(async (req, res) => {
            const url = new URL(req.url, REDIRECT_URI);
            if (url.pathname !== redirect.pathname) {
                res.writeHead(404).end();
                return;
            }
            const page = (msg) => {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(`<!doctype html><meta charset="utf-8"><title>Spotify</title>` +
                    `<body style="font-family:sans-serif;padding:40px">${msg}</body>`);
            };
            if (url.searchParams.get('state') !== state) {
                page('Richiesta non valida. Riprova dall\'app.');
                return finish(new Error('Login Spotify: state non valido'));
            }
            const error = url.searchParams.get('error');
            if (error) {
                page('Accesso a Spotify annullato. Puoi chiudere questa pagina.');
                return finish(new Error(`Login Spotify annullato (${error})`));
            }
            try {
                await tokenRequest({
                    grant_type: 'authorization_code',
                    code: url.searchParams.get('code'),
                    redirect_uri: REDIRECT_URI,
                    code_verifier: verifier,
                });
                page('Spotify collegato. Puoi chiudere questa pagina e tornare all\'app.');
                finish();
            } catch (err) {
                page('Errore durante il collegamento a Spotify. Riprova dall\'app.');
                finish(err);
            }
        });

        server.on('error', (err) => finish(new Error(
            `Impossibile ascoltare su ${REDIRECT_URI} (${err.code || err.message}). ` +
            'La porta è forse occupata da un altro programma.')));

        server.listen(Number(redirect.port) || 80, redirect.hostname, () => {
            const auth = new URL(`${ACCOUNTS}/authorize`);
            auth.search = new URLSearchParams({
                client_id: clientId(),
                response_type: 'code',
                redirect_uri: REDIRECT_URI,
                scope: SCOPES,
                code_challenge_method: 'S256',
                code_challenge: challenge,
                state,
            }).toString();
            shell.openExternal(auth.toString());
        });

        timer = setTimeout(() => finish(new Error('Login Spotify scaduto: riprova.')), LOGIN_TIMEOUT_MS);
    });
    return pendingLogin;
}

function logout() {
    accessToken = null;
    accessTokenExpiresAt = 0;
    saveRefreshToken(null);
    return status();
}

async function getAccessToken() {
    if (accessToken && Date.now() < accessTokenExpiresAt) return accessToken;
    if (!refreshToken) refreshToken = loadRefreshToken();
    if (!refreshToken) throw Object.assign(new Error('Spotify non collegato'), { code: 'NOT_LOGGED_IN' });
    try {
        await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });
    } catch (err) {
        // Revoked / expired login: forget it so the UI offers "Collega" again.
        if (err.oauthError === 'invalid_grant') logout();
        throw err;
    }
    return accessToken;
}

function status() {
    if (!refreshToken) refreshToken = loadRefreshToken();
    return { connected: !!refreshToken };
}

// --- Web API ----------------------------------------------------------------

async function api(method, pathAndQuery, body) {
    const res = await fetch(API + pathAndQuery, {
        method,
        headers: {
            Authorization: `Bearer ${await getAccessToken()}`,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    const text = await res.text();
    // Some Spotify errors (e.g. the Premium check on Development Mode apps)
    // come back as plain text, not JSON.
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* plain text */ }
    if (!res.ok) {
        const e = json?.error || { message: text.trim() };
        const err = new Error(spotifyErrorMessage(res.status, e.reason, e.message));
        err.status = res.status;
        err.reason = e.reason;
        throw err;
    }
    return json;
}

function spotifyErrorMessage(status, reason, message) {
    if (reason === 'NO_ACTIVE_DEVICE' || status === 404 && /device/i.test(message || '')) {
        return 'Nessun dispositivo Spotify attivo: apri Spotify sul computer e riprova.';
    }
    if (reason === 'PREMIUM_REQUIRED') return 'Per controllare la riproduzione serve Spotify Premium.';
    if (/premium subscription required for the owner/i.test(message || '')) {
        return 'Spotify richiede che il proprietario dell\'app (l\'account con cui hai creato ' +
            'il Client ID sulla dashboard) abbia un abbonamento Premium attivo.';
    }
    if (status === 403) return `Spotify ha rifiutato la richiesta (403): ${message || 'accesso negato'}. ` +
        'L\'utente è aggiunto in User Management sulla dashboard?';
    if (status === 429) return 'Troppe richieste a Spotify: attendi qualche secondo.';
    return `Spotify ${status}: ${message || 'errore'}`;
}

function mapTrack(t) {
    if (!t) return null;
    return {
        id: t.id,
        uri: t.uri,
        name: t.name,
        artists: (t.artists || []).map((a) => a.name).join(', '),
        album: t.album?.name || '',
        image: t.album?.images?.at(-1)?.url || t.album?.images?.[0]?.url || null,
        durationMs: t.duration_ms,
    };
}

// Accepts https://open.spotify.com/(intl-xx/)track/<id>?... or spotify:track:<id>.
function parseTrackId(input) {
    const m = String(input).trim().match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/);
    return m ? m[1] : null;
}

async function search(query) {
    const id = parseTrackId(query);
    if (id) return [mapTrack(await api('GET', `/tracks/${id}`))];
    const q = new URLSearchParams({ q: query, type: 'track', limit: '10' });
    const json = await api('GET', `/search?${q}`);
    return (json?.tracks?.items || []).map(mapTrack);
}

// Plays on the active device; if none is active, wakes the first available
// one (preferring a Computer, i.e. the desktop app).
async function play(uri) {
    if (!/^spotify:track:[A-Za-z0-9]{22}$/.test(uri)) throw new Error('URI Spotify non valido');
    try {
        await api('PUT', '/me/player/play', { uris: [uri] });
    } catch (err) {
        if (err.status !== 404) throw err;
        const { devices = [] } = (await api('GET', '/me/player/devices')) || {};
        const device = devices.find((d) => d.type === 'Computer') || devices[0];
        if (!device) throw err;
        await api('PUT', `/me/player/play?device_id=${encodeURIComponent(device.id)}`, { uris: [uri] });
    }
}

async function pause() {
    await api('PUT', '/me/player/pause');
}

async function resume() {
    await api('PUT', '/me/player/play');
}

// { isPlaying, progressMs, track, device } or null when nothing is loaded.
async function nowPlaying() {
    const json = await api('GET', '/me/player');
    if (!json || !json.item) return null;
    return {
        isPlaying: !!json.is_playing,
        progressMs: json.progress_ms ?? 0,
        track: json.currently_playing_type === 'track' ? mapTrack(json.item) : null,
        device: json.device?.name || null,
    };
}

// --- IPC --------------------------------------------------------------------

// Every handler returns { ok, data } or { ok: false, error, code } so the
// renderer gets readable messages (thrown errors lose their text over IPC).
function registerIpc(ipcMain) {
    const handlers = {
        status: async () => status(),
        login: async () => login(),
        logout: async () => logout(),
        search: async (q) => search(q),
        play: async (uri) => play(uri),
        pause: async () => pause(),
        resume: async () => resume(),
        nowPlaying: async () => nowPlaying(),
    };
    for (const [name, fn] of Object.entries(handlers)) {
        ipcMain.handle(`spotify:${name}`, async (_event, ...args) => {
            try {
                return { ok: true, data: await fn(...args) };
            } catch (err) {
                return { ok: false, error: err.message, code: err.code || err.reason || null };
            }
        });
    }
}

module.exports = { registerIpc, parseTrackId };
