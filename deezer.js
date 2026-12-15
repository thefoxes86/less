// deezer.js — main process only.
//
// Deezer public API: catalog search and 30-second MP3 previews, no API key
// or login needed. The API doesn't send CORS headers, so the renderer can't
// call it directly: it goes through IPC (window.deezer, see preload.js).
// The preview MP3s themselves are CORS-enabled and play in the renderer's
// <audio> element.
//
// Preview URLs are signed and expire (~15 min), so play() should always ask
// for a fresh one with track(id) instead of reusing a search result's URL.

'use strict';

const API = 'https://api.deezer.com';
const SEARCH_LIMIT = 15;

async function get(pathAndQuery) {
    const res = await fetch(API + pathAndQuery);
    if (!res.ok) throw new Error(`Deezer ${res.status}`);
    const json = await res.json();
    // Deezer reports errors with HTTP 200 and an `error` object.
    if (json.error) {
        if (json.error.code === 4) throw new Error('Troppe richieste a Deezer: attendi qualche secondo.');
        if (json.error.code === 800) throw new Error('Brano non trovato su Deezer.');
        throw new Error(`Deezer: ${json.error.message || json.error.type}`);
    }
    return json;
}

function mapTrack(t) {
    return {
        id: t.id,
        name: t.title,
        artists: t.contributors?.map((a) => a.name).join(', ') || t.artist?.name || '',
        album: t.album?.title || '',
        image: t.album?.cover_small || null,
        durationMs: (t.duration || 0) * 1000, // full track length
        previewUrl: t.preview || null,        // 30 s MP3, '' when not available
        link: t.link || null,
    };
}

// Accepts https://www.deezer.com/(xx/)track/<id> and deezer:track:<id>.
function parseTrackId(input) {
    const m = String(input).trim().match(/(?:deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?track\/|deezer:track:)(\d+)/i);
    return m ? m[1] : null;
}

async function track(id) {
    if (!/^\d+$/.test(String(id))) throw new Error('ID Deezer non valido');
    return mapTrack(await get(`/track/${id}`));
}

async function search(query) {
    const id = parseTrackId(query);
    if (id) return [await track(id)];
    const q = new URLSearchParams({ q: query, limit: String(SEARCH_LIMIT) });
    const json = await get(`/search?${q}`);
    return (json.data || []).map(mapTrack);
}

// Same { ok, data } / { ok: false, error } envelope as before, so error text
// survives the IPC hop.
function registerIpc(ipcMain) {
    const handlers = { search, track };
    for (const [name, fn] of Object.entries(handlers)) {
        ipcMain.handle(`deezer:${name}`, async (_event, ...args) => {
            try {
                return { ok: true, data: await fn(...args) };
            } catch (err) {
                return { ok: false, error: err.message };
            }
        });
    }
}

module.exports = { registerIpc, parseTrackId };
