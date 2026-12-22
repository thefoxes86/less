// consent.js — main process only.
//
// The user's choices about the camera and the local history, saved in
// consent.json (app's userData folder). The main process owns them: the camera
// permission handlers in main.js read them here, so the camera stays off
// without consent even if the renderer has a bug.
//
//   camera   may LESS use the camera? Off until "I agree".
//   history  keep the per-minute averages on disk (db.js)? Off by default.

'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

// Raise it when what the consent screen describes changes (new data captured,
// new recipients…): consent given to an older text no longer counts.
const CONSENT_VERSION = 1;
const NO_CONSENT = Object.freeze({ camera: false, history: false, givenAt: null });

let current = null;

const file = () => path.join(app.getPath('userData'), 'consent.json');

// Anything missing, unreadable or for an older text means no consent.
function load() {
    try {
        const saved = JSON.parse(fs.readFileSync(file(), 'utf8'));
        if (saved?.version !== CONSENT_VERSION) return { ...NO_CONSENT };
        return {
            camera: saved.camera === true,
            history: saved.history === true,
            givenAt: typeof saved.givenAt === 'number' ? saved.givenAt : null,
        };
    } catch (err) {
        if (err.code !== 'ENOENT') console.error('[consent] unreadable, asking again:', err);
        return { ...NO_CONSENT };
    }
}

function get() {
    current ??= load();
    return { ...current };
}

// change: { camera?: boolean, history?: boolean }
function set(change) {
    const before = get();
    const next = { ...before };
    if (typeof change?.camera === 'boolean') next.camera = change.camera;
    if (typeof change?.history === 'boolean') next.history = change.history;
    next.givenAt = !next.camera ? null : before.camera ? before.givenAt : Date.now();

    // A withdrawal holds for this run even if the disk write below fails.
    current = { ...before, camera: before.camera && next.camera, history: before.history && next.history };
    // Write aside and rename, so a crash can't leave half a file.
    const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: CONSENT_VERSION, ...next }, null, 2));
    fs.renameSync(tmp, file());
    current = next;
    return get();
}

module.exports = { get, set };
