// main.js
// Copyright (C) 2026 Presage Technologies, Inc.
//
// SPDX-License-Identifier: LicenseRef-Proprietary
//
// Main-process entry point for LESS (built on the SmartSpectra Electron quickstart).
//
// Responsibilities:
//   1. Spawn a BrowserWindow that hosts the renderer-side SDK.
//   2. Wire the IPC channel that the renderer uses to talk to the
//      main-process SDK (via bindSmartSpectraIpc).
//   3. Grant the camera to the app's own page, only after the user agreed on
//      the consent screen (consent.js).

'use strict';

const path = require('path');
const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, nativeTheme, session } = require('electron');

// Load SPECTRA_API_KEY (and any other vars) from .env into process.env.
// Uses Node's built-in loader, so no dotenv dependency is needed. A missing
// .env is fine: the key can also come from the shell environment.
try {
    process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
    if (err.code !== 'ENOENT') throw err;
}

// Demo mode (LESS_DEMO=1, `npm run start:demo`): results without the long
// wait. A pace score needs 1 measured minute instead of 15, and the session
// plans chart one bar per minute. Only these config values change.
const DEMO = process.env.LESS_DEMO === '1';
if (DEMO) {
    require('./stress.config.js').score.minMinutes = 1;
    for (const p of Object.values(require('./plans.config.js').PLANS)) {
        if (typeof p.bucketMin === 'number') p.bucketMin = 1;
    }
    console.log('[demo] demo mode: score after 1 minute, Stop ends the plan and shows its results');
}

// In a packaged build the native runtime closure is delivered as an extra
// resource at `resources/smartspectra/` (see package.json#build.extraResources),
// NOT inside app.asar — a .dylib/.dll/.so cannot be dlopen'd from within an asar
// archive. Point the binding's resolver at that unpacked copy BEFORE requiring
// the binding (the require triggers the native load). During `npm start` (not
// packaged) this is skipped and the resolver uses the per-platform package or
// the SMARTSPECTRA_CAPI_PATH you exported in your shell.
// Note: this honors a pre-set SMARTSPECTRA_CAPI_PATH even in a packaged build,
// so the bundled-resource path is the default but not forced. That's the
// binding's deliberate dev/override escape hatch. A production app that doesn't
// want its native library redirectable via the environment should set the
// bundled resource path UNCONDITIONALLY (drop the `!process.env...` guard).
if (app.isPackaged && !process.env.SMARTSPECTRA_CAPI_PATH) {
    const LIB = {
        darwin: 'libsmartspectra_capi.dylib',
        win32:  'smartspectra_capi.dll',
        linux:  'libsmartspectra_capi.so',
    }[process.platform];
    if (LIB) {
        process.env.SMARTSPECTRA_CAPI_PATH =
            path.join(process.resourcesPath, 'smartspectra', LIB);
    } else {
        // We shouldn't get here — electron-builder is configured only for the
        // platforms above. Flag it clearly so the imminent resolver failure
        // reads as "this packaged build has no resource layout for <platform>"
        // rather than the generic missing-platform-package message.
        console.error(
            `[smartspectra] packaged build on unsupported platform "${process.platform}" — ` +
            `no resources/smartspectra/ layout for it; the native binding will fail to load.`);
    }
}

const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');
const db = require('./db.js');
const consent = require('./consent.js');

// Verbose IPC logging + auto-opened DevTools are opt-in via the
// `SMARTSPECTRA_DIAGNOSTICS=1` env var. A regular `npm start` launches
// a clean production-style window; pass the env var when debugging the
// frame pump or graph wiring (e.g. `SMARTSPECTRA_DIAGNOSTICS=1 npm start`).
const DIAGNOSTICS = process.env.SMARTSPECTRA_DIAGNOSTICS === '1';

let tray = null;
let monitoring = false;
let quality = null; // 'good' | 'warn' | 'bad' | null — camera signal quality
let liveIcon = null; // PNG data URL drawn by the renderer (coach): heart in the tension color
let away = false;    // recording auto-paused: no face in front of the camera
let liveText = '';   // e.g. "Calm · 72 bpm · 14 /min"

const QUALITY_TEXT = {
    good: 'good signal',
    warn: 'weak signal',
    bad:  'the camera can\'t read you well',
};

// Tray badge in the top bar (waybar / AppIndicator / macOS menu bar).
// On Start the window hides into it and monitoring continues in the
// background; red heart = monitoring, grey = idle. While monitoring, a small
// dot on the heart shows the camera signal quality: green = good,
// orange = weak, red = the camera isn't picking up the data. Click toggles
// the window. While monitoring, the renderer redraws the heart in the color
// of the live tension level and beats it at your heart rate (coach.js); the
// PNGs in assets/ are the fallback.
const trayIcon = (name) => nativeImage.createFromPath(path.join(__dirname, 'assets', name));

function mainWindow() {
    return BrowserWindow.getAllWindows()[0] || null;
}

function showWindow() {
    const win = mainWindow();
    if (!win) return createWindow();
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
}

function toggleWindow() {
    const win = mainWindow();
    if (win && win.isVisible() && !win.isMinimized()) win.hide();
    else showWindow();
}

function setTrayImage() {
    if (!tray) return;
    if (monitoring && liveIcon) {
        const img = nativeImage.createFromDataURL(liveIcon);
        if (!img.isEmpty()) { tray.setImage(img); return; }
    }
    const icon = !monitoring ? 'tray-idle.png' : quality ? `tray-${quality}.png` : 'tray.png';
    tray.setImage(trayIcon(icon));
}

function updateTray() {
    if (!tray) return;
    const status = monitoring && away
        ? 'Session paused · you are away (camera on)'
        : monitoring
        ? `Session running · camera on${quality ? ' · ' + QUALITY_TEXT[quality] : ''}`
        : 'No session running';
    setTrayImage();
    tray.setToolTip(`LESS — ${status}${monitoring && liveText ? '\n' + liveText : ''}`);
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: monitoring ? `● ${status}` : status, enabled: false },
        ...(monitoring && liveText ? [{ label: liveText, enabled: false }] : []),
        { type: 'separator' },
        { label: 'Show / hide window', click: toggleWindow },
        {
            label: 'Stop session',
            enabled: monitoring,
            click: () => mainWindow()?.webContents.send('shell:stopRequested'),
        },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() },
    ]));
}

function createTray() {
    if (tray) return;
    tray = new Tray(trayIcon('tray-idle.png'));
    tray.on('click', toggleWindow);
    updateTray();
}

const notifications = new Set();

function registerShellIpc() {
    // Renderer → main: hide into the badge (only if the badge exists, so the
    // window can always be brought back).
    ipcMain.on('shell:hideToTray', (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (win && tray) win.hide();
    });
    ipcMain.on('shell:showWindow', () => showWindow());
    ipcMain.on('shell:monitoring', (_event, on) => {
        monitoring = !!on;
        if (!monitoring) {
            away = false;
            quality = null;
            liveIcon = null;
            liveText = '';
        }
        updateTray();
    });
    ipcMain.on('shell:away', (_event, on) => {
        away = !!on && monitoring;
        updateTray();
    });
    // Live heart (coach): only the image changes, many times a minute, so
    // don't rebuild the menu for it.
    ipcMain.on('shell:trayIcon', (_event, dataUrl) => {
        if (!monitoring) return;
        if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > 200_000) return;
        liveIcon = dataUrl;
        setTrayImage();
    });
    ipcMain.on('shell:trayStatus', (_event, text) => {
        const next = String(text || '').slice(0, 120);
        if (next === liveText) return;
        liveText = next;
        updateTray();
    });
    // Coach reminder. With the window in front, the renderer shows it right
    // away; otherwise a system notification, and a click opens it.
    ipcMain.on('shell:nudge', (event, nudge) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win || !nudge || typeof nudge.kind !== 'string') return;
        const open = () => {
            showWindow();
            win.webContents.send('shell:nudgeOpen', nudge.kind);
        };
        if (win.isVisible() && win.isFocused()) return open();
        if (!Notification.isSupported()) return open();
        const n = new Notification({
            title: String(nudge.title || 'LESS').slice(0, 80),
            body: String(nudge.body || '').slice(0, 240),
            icon: path.join(__dirname, 'assets', 'tray.png'),
        });
        // Keep a reference until it's gone, or the click handler may be collected.
        notifications.add(n);
        n.on('click', () => { notifications.delete(n); open(); });
        n.on('close', () => notifications.delete(n));
        n.show();
    });
    ipcMain.on('shell:quality', (_event, level) => {
        const next = ['good', 'warn', 'bad'].includes(level) ? level : null;
        if (next === quality) return;
        quality = next;
        updateTray();
    });
}

function registerConsentIpc() {
    const reply = (fn) => async (_event, ...args) => {
        try {
            return { ok: true, data: fn(...args) };
        } catch (err) {
            console.error('[consent] failed:', err);
            return { ok: false, error: err.message };
        }
    };
    ipcMain.handle('consent:get', reply(() => consent.get()));
    ipcMain.handle('consent:set', reply((change) => {
        try {
            return consent.set(change);
        } finally {
            db.setPersistent(consent.get().history);
        }
    }));
}

function createWindow() {
    const win = new BrowserWindow({
        width: 1100,
        height: 760,
        // --ui-bg in ui.config.css, until the page is drawn.
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#0c1618' : '#edf2f3',
        webPreferences: {
            // Our preload bundles the SDK's bridge (window.__smartspectraBridge,
            // so the renderer's SmartSpectraSDK can talk to this main process)
            // together with window.store and window.appShell. Built by `npm run build`.
            preload: path.join(__dirname, 'dist', 'preload.bundle.js'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            // Keep the camera / frame pump / timers at full speed when the
            // window is in the background or minimized: monitoring must
            // continue while the user works in other apps.
            backgroundThrottling: false,
        },
    });

    bindSmartSpectraIpc(win);

    // A quickstart only ever renders its own bundled page. Block popups and
    // navigation away from it so a copied-and-extended app can't be steered to
    // remote content that would inherit this window's camera grant.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());

    // The renderer is sandboxed and has no access to process.env, so hand it
    // the API key through the page's query string (read in renderer.js), and
    // the demo switch (LESS_DEMO=1, read in coach-ui.js) the same way.
    win.loadFile(path.join(__dirname, 'index.html'), {
        query: {
            apiKey: process.env.SPECTRA_API_KEY || '',
            demo: DEMO ? '1' : '0',
        },
    });
    if (DIAGNOSTICS) {
        // Opt-in via SMARTSPECTRA_DIAGNOSTICS=1 so the renderer-side
        // `console` output (frame pump diagnostics, validation /
        // processing status traces) is visible without extra setup.
        // Silent by default so a casual `npm start` looks production-like.
        win.webContents.openDevTools({ mode: 'detach' });
    }
}

app.whenReady().then(() => {
    // Allow the renderer's `getUserMedia({ video: true })` call only once the
    // user has agreed on the consent screen (consent.js). The OS-level camera
    // prompt (macOS) and indicator LED still fire normally. Grant ONLY the
    // camera and ONLY to the bundled local page — deny everything else.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        // Electron's 'media' permission covers camera AND microphone. The
        // quickstart only needs the camera (the SDK calls
        // getUserMedia({ video: ... }) with no audio), so require a video-only
        // request and deny anything that also asks for the mic — don't hand a
        // copied sample a broader grant than it uses.
        const mediaTypes = (details && details.mediaTypes) || [];
        const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
        callback(permission === 'media' && cameraOnly && url.startsWith('file://') && consent.get().camera);
    });
    // Same rule for the synchronous checks (e.g. the camera names in
    // enumerateDevices), which Electron allows by default.
    session.defaultSession.setPermissionCheckHandler((_wc, permission, origin, details) =>
        permission === 'media' && details.mediaType !== 'audio' && origin.startsWith('file://') && consent.get().camera);

    db.setPersistent(consent.get().history);
    db.registerIpc(ipcMain);
    registerConsentIpc();
    registerShellIpc();
    createWindow();
    createTray();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('will-quit', () => db.close());

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
