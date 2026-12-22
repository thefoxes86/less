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
// (see db.js registerIpc).
async function call(channel, ...args) {
    const res = await ipcRenderer.invoke(channel, ...args);
    if (res.ok) return res.data;
    throw new Error(res.error);
}

// The user's choices about camera and history (consent.js, main process).
contextBridge.exposeInMainWorld('consent', {
    get: () => call('consent:get'),
    set: (change) => call('consent:set', change),
});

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
    planHistory:  (limit) => call('db:planHistory', Number(limit)),
    hasSavedHistory: () => call('db:hasSavedHistory'),
    deleteHistory:   () => call('db:deleteHistory'),
});

// Window / tray badge control (see main.js registerShellIpc).
contextBridge.exposeInMainWorld('appShell', {
    hideToTray:    () => ipcRenderer.send('shell:hideToTray'),
    showWindow:    () => ipcRenderer.send('shell:showWindow'),
    setMonitoring: (on) => ipcRenderer.send('shell:monitoring', !!on),
    setQuality:    (level) => ipcRenderer.send('shell:quality', String(level)),
    // Recording auto-paused because no one is in front of the camera.
    setAway:       (on) => ipcRenderer.send('shell:away', !!on),
    // Tray menu "Stop monitoring". The IPC event object isn't passed on.
    onStopRequested: (cb) => {
        ipcRenderer.on('shell:stopRequested', () => cb());
    },
    // Coach (coach.js): live heart in the top bar and reminders.
    setTrayIcon:   (dataUrl) => ipcRenderer.send('shell:trayIcon', String(dataUrl)),
    setTrayStatus: (text) => ipcRenderer.send('shell:trayStatus', String(text)),
    nudge:         (kind, title, body) => ipcRenderer.send('shell:nudge', {
        kind: String(kind), title: String(title), body: String(body),
    }),
    // A reminder to open: right away, or after a click on its notification.
    onNudgeOpen: (cb) => {
        ipcRenderer.on('shell:nudgeOpen', (_event, kind) => cb(String(kind)));
    },
});
