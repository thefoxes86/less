// main.js
// Copyright (C) 2026 Presage Technologies, Inc.
//
// SPDX-License-Identifier: LicenseRef-Proprietary
//
// Main-process entry point for the SmartSpectra Electron quickstart.
//
// Responsibilities:
//   1. Spawn a BrowserWindow that hosts the renderer-side SDK.
//   2. Wire the IPC channel that the renderer uses to talk to the
//      main-process SDK (via bindSmartSpectraIpc).
//   3. Auto-allow camera permission for the sample window so the user is
//      prompted by the OS once (macOS) or implicitly (Windows / Linux).

'use strict';

const path = require('path');
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, nativeTheme, session } = require('electron');

// Load SPECTRA_API_KEY (and any other vars) from .env into process.env.
// Uses Node's built-in loader, so no dotenv dependency is needed. A missing
// .env is fine: the key can also come from the shell environment.
try {
    process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
    if (err.code !== 'ENOENT') throw err;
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

// Verbose IPC logging + auto-opened DevTools are opt-in via the
// `SMARTSPECTRA_DIAGNOSTICS=1` env var. A regular `npm start` launches
// a clean production-style window; pass the env var when debugging the
// frame pump or graph wiring (e.g. `SMARTSPECTRA_DIAGNOSTICS=1 npm start`).
const DIAGNOSTICS = process.env.SMARTSPECTRA_DIAGNOSTICS === '1';

let tray = null;
let monitoring = false;
let quality = null; // 'good' | 'warn' | 'bad' | null — camera signal quality

const QUALITY_TEXT = {
    good: 'segnale buono',
    warn: 'segnale debole',
    bad:  'la camera non rileva bene',
};

// Tray badge in the top bar (waybar / AppIndicator / macOS menu bar).
// On Start the window hides into it and monitoring continues in the
// background; red heart = monitoring, grey = idle. While monitoring, a small
// dot on the heart shows the camera signal quality: green = good,
// orange = weak, red = the camera isn't picking up the data. Click toggles
// the window.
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

function updateTray() {
    if (!tray) return;
    const icon = !monitoring ? 'tray-idle.png' : quality ? `tray-${quality}.png` : 'tray.png';
    const status = monitoring
        ? `Monitoraggio attivo${quality ? ' · ' + QUALITY_TEXT[quality] : ''}`
        : 'Monitoraggio in pausa';
    tray.setImage(trayIcon(icon));
    tray.setToolTip(`Heartbeat — ${status}`);
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: monitoring ? `● ${status}` : status, enabled: false },
        { type: 'separator' },
        { label: 'Mostra / nascondi finestra', click: toggleWindow },
        {
            label: 'Ferma monitoraggio',
            enabled: monitoring,
            click: () => mainWindow()?.webContents.send('shell:stopRequested'),
        },
        { type: 'separator' },
        { label: 'Esci', click: () => app.quit() },
    ]));
}

function createTray() {
    if (tray) return;
    tray = new Tray(trayIcon('tray-idle.png'));
    tray.on('click', toggleWindow);
    updateTray();
}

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
        if (!monitoring) quality = null;
        updateTray();
    });
    ipcMain.on('shell:quality', (_event, level) => {
        const next = ['good', 'warn', 'bad'].includes(level) ? level : null;
        if (next === quality) return;
        quality = next;
        updateTray();
    });
}

function createWindow() {
    const win = new BrowserWindow({
        width: 1100,
        height: 760,
        // --ui-bg in ui.config.css, until the page is drawn.
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1722' : '#fbede4',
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
    // the API key through the page's query string (read in renderer.js).
    win.loadFile(path.join(__dirname, 'index.html'), {
        query: { apiKey: process.env.SPECTRA_API_KEY || '' },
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
    // Allow the renderer's `getUserMedia({ video: true })` call without an
    // extra in-page prompt. The OS-level camera prompt (macOS) and
    // indicator LED still fire normally. Grant ONLY the camera and ONLY to
    // the bundled local page — deny everything else so a copied app that
    // later loads remote content doesn't auto-grant the camera.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        // Electron's 'media' permission covers camera AND microphone. The
        // quickstart only needs the camera (the SDK calls
        // getUserMedia({ video: ... }) with no audio), so require a video-only
        // request and deny anything that also asks for the mic — don't hand a
        // copied sample a broader grant than it uses.
        const mediaTypes = (details && details.mediaTypes) || [];
        const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
        callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
    });

    db.registerIpc(ipcMain);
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
