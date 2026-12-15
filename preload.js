// preload.js
//
// Bundled by esbuild into dist/preload.bundle.js (see package.json#scripts).
// The window is sandboxed, so a preload can't require other files at runtime;
// bundling lets us keep the SmartSpectra bridge AND add our own.

'use strict';

// SmartSpectra SDK bridge (exposes window.__smartspectraBridge).
require('@smartspectra/node-sdk/preload');

const { contextBridge, ipcRenderer } = require('electron');

// Resolves to the handler's data or rejects with the main-process message
// (see deezer.js / db.js registerIpc).
async function call(channel, ...args) {
    const res = await ipcRenderer.invoke(channel, ...args);
    if (res.ok) return res.data;
    throw new Error(res.error);
}

contextBridge.exposeInMainWorld('store', {
    startSession: () => call('db:startSession'),
    endSession:   (id) => call('db:endSession', Number(id)),
    saveMinute:   (id, minute) => call('db:saveMinute', Number(id), minute),
    summary:      (days) => call('db:summary', days),
    report:       (days) => call('db:report', days),
    startPlan:    (kind) => call('db:startPlan', String(kind)),
    activePlan:   () => call('db:activePlan'),
    endPlan:      (id) => call('db:endPlan', Number(id)),
    planReport:   (id) => call('db:planReport', id == null ? null : Number(id)),
});

// Window / tray badge control (see main.js registerShellIpc).
contextBridge.exposeInMainWorld('appShell', {
    hideToTray:    () => ipcRenderer.send('shell:hideToTray'),
    showWindow:    () => ipcRenderer.send('shell:showWindow'),
    setMonitoring: (on) => ipcRenderer.send('shell:monitoring', !!on),
    setQuality:    (level) => ipcRenderer.send('shell:quality', String(level)),
    // Tray menu "Ferma monitoraggio". The IPC event object isn't passed on.
    onStopRequested: (cb) => {
        ipcRenderer.on('shell:stopRequested', () => cb());
    },
});

contextBridge.exposeInMainWorld('deezer', {
    search: (query) => call('deezer:search', String(query)),
    track:  (id) => call('deezer:track', String(id)),
});
