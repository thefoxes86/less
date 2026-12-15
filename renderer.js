// renderer.js
// Copyright (C) 2026 Presage Technologies, Inc.
//
// SPDX-License-Identifier: LicenseRef-Proprietary
//
// Renderer entry point for the SmartSpectra Electron quickstart. Bundled
// into dist/renderer.bundle.js by esbuild (see package.json#scripts.build).
//
// Two high-level toggles (Cardio, Face, both on by default) layered on top
// of the always-on Breathing bundle, live readouts, emotional state and the
// digital-wellbeing report.
//
// Replace API_KEY below with the value from your Presage developer
// portal, or read it from a secure store of your choice.

'use strict';

const {
    SmartSpectraSDK,
    ProcessingStatus,
    ValidationCode,
    breathingMetrics,
    cardioMetrics,
    faceMetrics,
} = require('@smartspectra/node-sdk/renderer');

// Generated protobuf decoder shipped by the SDK itself. The `messages`
// subpath is renderer-safe (no koffi / FFI on its require graph), so
// esbuild folds it into dist/renderer.bundle.js cleanly.
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');


// Maps the live metrics to the emotional states in emotions.config.js.
const { EmotionClassifier } = require('./emotion-classifier.js');
const { EMOTIONAL_STATES } = require('./emotions.config.js');
const { PLANS } = require('./plans.config.js');
const STRESS_CONFIG = require('./stress.config.js');

// === Replace with your real API key from https://physiology.presagetech.com/ ===
// For a production app, fetch the key from OS secure storage (Keychain on
// macOS, DPAPI on Windows, libsecret on Linux) or from a signed config
// blob your backend serves — don't bake it into the renderer bundle.
// main.js reads SPECTRA_API_KEY from .env and passes it in the query string,
// because this sandboxed renderer can't see process.env.
const API_KEY = new URLSearchParams(window.location.search).get('apiKey') || '';
if (!API_KEY) {
    console.warn(
        '[sample] SPECTRA_API_KEY is not set — add it to .env ' +
        '(SPECTRA_API_KEY=...) and restart. The SDK will fail to ' +
        'authenticate until you do.');
}

// DOM handles ---------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const els = {
    preview:           $('preview'),
    statusBadge:       $('status-badge'),
    validation:        $('validation'),
    errorBanner:       $('error-banner'),
    errorCode:         $('error-code'),
    errorMessage:      $('error-message'),
    readoutPulse:      $('readout-pulse'),
    readoutBreathing:  $('readout-breathing'),
    emotionCard:       $('emotion-card'),
    emotionLabel:      $('emotion-label'),
    emotionScore:      $('emotion-score'),
    emotionDetails:    $('emotion-details'),
    emotionAlts:       $('emotion-alts'),
    historyOverall:    $('history-overall'),
    historyStatus:     $('history-status'),
    wbScore:           $('wb-score'),
    wbLevel:           $('wb-level'),
    wbTodaySub:        $('wb-today-sub'),
    wbBars: {
        physiology:    $('wb-bar-physiology'),
        emotions:      $('wb-bar-emotions'),
        habits:        $('wb-bar-habits'),
    },
    wbBurnout:         $('wb-burnout'),
    wbDays:            $('wb-days'),
    wbTips:            $('wb-tips'),
    wbNote:            $('wb-note'),
    btnStart:          $('btn-start'),
    btnStop:           $('btn-stop'),
    btnReset:          $('btn-reset'),
    cardioToggle:      $('m-cardio'),
    faceToggle:        $('m-face'),
};

// Look-up tables for the ProcessingStatus / ValidationCode integers so we
// can render readable labels without hard-coding the values.
const STATUS_NAMES = Object.fromEntries(
    Object.entries(ProcessingStatus).map(([k, v]) => [v, k.replace(/^k/, '')]),
);
const VALIDATION_NAMES = Object.fromEntries(
    Object.entries(ValidationCode).map(([k, v]) => [v, k.replace(/^k/, '')]),
);

// Reset the live readouts (called on Start / Reset).
function clearReadouts() {
    els.readoutPulse.textContent     = '—';
    els.readoutBreathing.textContent = '—';
}

// State counters -------------------------------------------------------------
let metricsCount = 0;
// Live MediaStream — surfaced by the SDK through the 'streamAvailable' event
// once start() has acquired the camera. The host app owns rendering it to the
// preview; the SDK owns the lifecycle (release on stop/destroy).
let activeStream = null;

// SDK is constructed on first Start so the metric toggles take effect each
// session. `requestedMetrics` is fixed at construction time on the SDK, so
// Stop + destroy + rebuild is the path to apply changes.
let sdk = null;

function readRequestedMetrics() {
    const codes = [...breathingMetrics];
    if (els.cardioToggle.checked) codes.push(...cardioMetrics);
    if (els.faceToggle.checked)   codes.push(...faceMetrics);
    return codes;
}

function lastValue(arr) {
    if (!arr || arr.length === 0) return null;
    return arr[arr.length - 1].value;
}

function handleMetrics(metrics) {
    // Live numeric readouts: latest sample in the windowed slice. Each
    // `metrics` event carries only the samples since the previous one.
    const br = lastValue(metrics.breathing?.rate);
    if (br != null) els.readoutBreathing.textContent = br.toFixed(0);
    const pr = lastValue(metrics.cardio?.pulseRate);
    if (pr != null) els.readoutPulse.textContent = pr.toFixed(0);
}

// Emotional state -------------------------------------------------------------
const emotionClassifier = new EmotionClassifier();
let lastEmotionUpdate = 0;

function fmt(v, digits = 0) {
    return v == null ? '—' : v.toFixed(digits);
}

function resetEmotion() {
    emotionClassifier.reset();
    lastEmotionUpdate = 0;
    els.emotionLabel.textContent = '—';
    els.emotionScore.textContent = '';
    els.emotionDetails.textContent = 'In attesa di dati…';
    els.emotionAlts.textContent = '';
    els.emotionCard.style.borderColor = '';
    els.emotionLabel.style.color = '';
}

function updateEmotion(metrics) {
    emotionClassifier.add(metrics);
    const now = performance.now();
    if (now - lastEmotionUpdate < emotionClassifier.settings.updateIntervalMs) return;
    lastEmotionUpdate = now;

    const { state, ranking, snapshot: s } = emotionClassifier.classify();
    els.emotionDetails.textContent =
        `HR ${fmt(s.pulseRate)} bpm · Resp ${fmt(s.breathingRate)}/min · ` +
        `RMSSD ${fmt(s.hrvRmssd)} ms · SDNN ${fmt(s.hrvSdnn)} ms · ` +
        `Stress ${fmt(s.stressIndex)} · Blink ${fmt(s.blinkRate)}/min · ` +
        `Parla ${s.talking == null ? '—' : Math.round(s.talking * 100) + '%'}`;

    if (!state) {
        els.emotionLabel.textContent = '—';
        els.emotionScore.textContent = '';
        els.emotionAlts.textContent = 'Servono più dati (attiva Cardio e/o Face).';
        return;
    }
    els.emotionLabel.textContent = state.label;
    els.emotionLabel.style.color = state.color;
    els.emotionCard.style.borderColor = state.color;
    els.emotionScore.textContent = state.fallback
        ? `nessuno stato chiaro (${Math.round(state.score * 100)}%)`
        : `${Math.round(state.score * 100)}%`;
    els.emotionAlts.textContent = 'Poi: ' + ranking
        .filter((r) => r.id !== state.id)
        .slice(0, 3)
        .map((r) => `${r.label} ${Math.round(r.score * 100)}%`)
        .join(' · ');
}

// Camera signal quality → tray badge -----------------------------------------
// Each SDK validationStatus code maps to a level. The badge shows the WORST
// level seen in the last few seconds, so it doesn't flicker, and turns red
// if the SDK stops reporting altogether.
const QUALITY_BY_CODE = {
    [ValidationCode.kOk]: 'good',
    // Measuring, but not in ideal conditions.
    [ValidationCode.kCameraTuning]: 'warn',
    [ValidationCode.kFaceNotCentered]: 'warn',
    [ValidationCode.kFaceSizeOutOfRange]: 'warn',
    [ValidationCode.kFaceTooClose]: 'warn',
    [ValidationCode.kFaceTooFar]: 'warn',
    [ValidationCode.kFaceTooHigh]: 'warn',
    [ValidationCode.kFaceTooLow]: 'warn',
    [ValidationCode.kFaceNotForward]: 'warn',
    [ValidationCode.kExcessiveMotion]: 'warn',
    [ValidationCode.kChestNotVisible]: 'warn',
    // The camera isn't picking up usable data.
    [ValidationCode.kNoFaceFound]: 'bad',
    [ValidationCode.kMultipleFacesFound]: 'bad',
    [ValidationCode.kTooDark]: 'bad',
    [ValidationCode.kTooBright]: 'bad',
    [ValidationCode.kFrameRateTooLow]: 'bad',
};
const QUALITY_RANK = { good: 0, warn: 1, bad: 2 };
const QUALITY_WINDOW_MS = 3000;
const QUALITY_STALE_MS = 10_000;

let qualitySamples = []; // { t, level }
let qualityLastSent = null;
let qualityTimer = null;
let qualityStartedAt = 0;

function sendQuality(level) {
    if (level === qualityLastSent) return;
    qualityLastSent = level;
    window.appShell.setQuality(level);
}

function evaluateQuality() {
    const now = performance.now();
    qualitySamples = qualitySamples.filter((s) => now - s.t <= QUALITY_STALE_MS);
    if (!qualitySamples.length) {
        // No reports yet right after Start: no dot. No reports for 10 s: red.
        if (now - qualityStartedAt > QUALITY_STALE_MS) sendQuality('bad');
        return;
    }
    const recent = qualitySamples.filter((s) => now - s.t <= QUALITY_WINDOW_MS);
    const pool = recent.length ? recent : qualitySamples.slice(-1);
    sendQuality(pool.reduce((w, s) => (QUALITY_RANK[s.level] > QUALITY_RANK[w] ? s.level : w), 'good'));
}

function reportValidation(code) {
    qualitySamples.push({ t: performance.now(), level: QUALITY_BY_CODE[code] || 'warn' });
}

function startQualityTracking() {
    qualitySamples = [];
    qualityLastSent = null;
    qualityStartedAt = performance.now();
    clearInterval(qualityTimer);
    qualityTimer = setInterval(evaluateQuality, 1000);
}

function stopQualityTracking() {
    clearInterval(qualityTimer);
    qualityTimer = null;
    qualitySamples = [];
    qualityLastSent = null;
}

// Recording ------------------------------------------------------------------
// While a measurement runs, every minute is summarised (averages over that
// minute + dominant emotional state) and saved to SQLite through
// window.store (db.js). Minutes without enough signal — e.g. the user left
// the desk — are skipped instead of saved.
const MINUTE_MS = 60_000;
const MIN_SECONDS_PER_MINUTE = 20;

const minuteClassifier = new EmotionClassifier({ windowSeconds: 120 });
let sessionId = null;
let minuteTimer = null;
let minuteFirstDataAt = null; // performance.now() of the first sample this minute

function recordMetrics(metrics) {
    if (sessionId === null) return;
    minuteClassifier.add(metrics);
    if (minuteFirstDataAt === null) minuteFirstDataAt = performance.now();
}

async function startRecording() {
    try {
        sessionId = await window.store.startSession();
        minuteClassifier.reset();
        minuteFirstDataAt = null;
        minuteTimer = setInterval(flushMinute, MINUTE_MS);
        els.historyStatus.textContent = '● registrazione in corso';
    } catch (err) {
        sessionId = null;
        els.historyStatus.textContent = `Salvataggio non disponibile: ${err.message}`;
    }
}

async function flushMinute() {
    if (sessionId === null) return;
    const seconds = minuteFirstDataAt === null ? 0 : (performance.now() - minuteFirstDataAt) / 1000;
    const { state, snapshot: s } = minuteClassifier.classify();
    minuteClassifier.reset();
    minuteFirstDataAt = null;

    if (seconds < MIN_SECONDS_PER_MINUTE || (s.pulseRate == null && s.breathingRate == null)) {
        console.log('[record] minute skipped: not enough signal');
        return;
    }
    try {
        await window.store.saveMinute(sessionId, {
            seconds: Math.min(seconds, 60),
            pulseRate: s.pulseRate,
            breathingRate: s.breathingRate,
            hrvRmssd: s.hrvRmssd,
            hrvSdnn: s.hrvSdnn,
            stressIndex: s.stressIndex,
            blinkRate: s.blinkRate,
            talking: s.talking,
            emotion: state ? state.id : null,
            emotionScore: state ? state.score : null,
        });
        refreshHistory();
    } catch (err) {
        console.error('[record] save failed:', err);
        els.historyStatus.textContent = `Errore di salvataggio: ${err.message}`;
    }
}

// Saves the partial minute in progress (if long enough) and closes the session.
async function stopRecording() {
    stopQualityTracking();
    window.appShell.setMonitoring(false);
    if (sessionId === null) return;
    clearInterval(minuteTimer);
    minuteTimer = null;
    await flushMinute();
    const id = sessionId;
    sessionId = null;
    try { await window.store.endSession(id); } catch (err) { console.error('[record] endSession failed:', err); }
    els.historyStatus.textContent = '';
    refreshHistory();
}

function emotionLabel(id) {
    return EMOTIONAL_STATES[id]?.label || id;
}

function formatMinutes(min) {
    if (!min) return '0 min';
    const h = Math.floor(min / 60);
    return h ? `${h} h ${min % 60} min` : `${min} min`;
}

const WB_DAYS_SHOWN = 14;

function barColor(v) {
    return v < 0.3 ? 'var(--ok)' : v < 0.5 ? 'var(--warn)' : v < 0.7 ? '#e0803f' : 'var(--err)';
}

// Digital-stress report (db.js → wellbeing.js): today's score, components,
// overall average, burnout phase, last days and tips.
async function refreshHistory() {
    let r;
    try {
        r = await window.store.report(30);
    } catch (err) {
        els.wbTodaySub.textContent = `Report non disponibile: ${err.message}`;
        return;
    }
    const t = r.today;
    const d = t.details;
    if (t.score != null) {
        els.wbScore.textContent = t.score;
        els.wbScore.style.color = t.level.color;
        els.wbLevel.textContent = `Stress digitale di oggi: ${t.level.label}`;
    } else {
        els.wbScore.textContent = '—';
        els.wbScore.style.color = '';
        els.wbLevel.textContent = 'Stress digitale di oggi';
    }
    els.wbTodaySub.textContent = t.minutes
        ? `${formatMinutes(t.minutes)} monitorati · ${d.stressedMinutes} min sotto stress · ` +
          `${d.breaks} pause · HR ${fmt(d.pulseRate)} · RMSSD ${fmt(d.hrvRmssd)} ms`
        : 'Nessun dato registrato oggi.';

    for (const [key, el] of Object.entries(els.wbBars)) {
        const v = t.components[key];
        el.style.width = v == null ? '0' : `${Math.round(v * 100)}%`;
        el.style.background = v == null ? '' : barColor(v);
        el.parentElement.title = v == null ? 'Non misurato' : `${Math.round(v * 100)} / 100`;
    }

    const o = r.overall;
    els.historyOverall.textContent = o.score != null
        ? `${o.score} · ${o.level.label} (${o.scoredDays} ${o.scoredDays === 1 ? 'giorno' : 'giorni'}, ${formatMinutes(o.minutes)})`
        : 'Nessun dato registrato.';

    const b = r.burnout;
    els.wbBurnout.textContent = b.phase ? `${b.label} · rischio ${b.risk.toLowerCase()} — ${b.reason}` : `${b.label}. ${b.reason}`;
    els.wbBurnout.style.color = b.color || '';

    const days = r.days.slice(0, WB_DAYS_SHOWN).reverse();
    els.wbDays.replaceChildren(...days.map((day) => {
        const bar = document.createElement('div');
        bar.style.height = day.score == null ? '2px' : `${Math.max(4, day.score)}%`;
        if (day.level) bar.style.background = day.level.color;
        bar.title = `${day.day}: ${day.score == null ? 'pochi dati' : day.score + ' · ' + day.level.label} (${formatMinutes(day.minutes)})`;
        return bar;
    }));

    els.wbTips.replaceChildren(...r.tips.map((tip) => {
        const li = document.createElement('li');
        li.textContent = tip;
        return li;
    }));

    els.wbNote.textContent = (r.calibrating
        ? `Calibrazione: sto imparando i tuoi valori a riposo (${r.baseline.minutes} min registrati nei giorni precedenti). Fino ad allora uso valori medi. `
        : '') + 'Indicatore di benessere, non una diagnosi medica.';
}

function buildSdk() {
    const requested = readRequestedMetrics();
    console.log('[sample] requestedMetrics =', requested);

    sdk = new SmartSpectraSDK({
        apiKey: API_KEY,
        requestedMetrics: requested,
        // Leave accumulated output disabled: the renderer consumes the
        // windowed `metrics` events directly.
        enableAccumulatedOutput: false,
    });

    sdk.on('processingStatus', (status) => {
        const label = STATUS_NAMES[status] || `Status(${status})`;
        console.log(`[sample] processingStatus -> ${label} (${status})`);
        els.statusBadge.textContent = label;
        els.statusBadge.className = `status status-${label.toLowerCase()}`;
        // Authoritative button state per ProcessingStatus (each branch sets
        // all three so state never leaks across transitions).
        if (status === ProcessingStatus.kStarting) {
            // Startup can stall before the watchdog fires, so keep it
            // abortable: Start stays disabled (already starting), Stop
            // cancels, Reset waits for a terminal state.
            // SmartSpectra::Stop() is valid from kStarting.
            els.btnStart.disabled = true;
            els.btnStop.disabled = false;
            els.btnReset.disabled = true;
        } else if (status === ProcessingStatus.kRunning) {
            els.btnStart.disabled = true;
            els.btnStop.disabled = false;
            els.btnReset.disabled = true;
        } else if (status === ProcessingStatus.kStopping) {
            // Mid-teardown: nothing is actionable until it settles to Idle.
            els.btnStart.disabled = true;
            els.btnStop.disabled = true;
            els.btnReset.disabled = true;
        } else if (status === ProcessingStatus.kError) {
            els.btnStart.disabled = true;
            els.btnStop.disabled = true;
            els.btnReset.disabled = false;
            // Monitoring stopped: grey badge, and bring the window back so
            // the error is visible.
            stopQualityTracking();
            window.appShell.setMonitoring(false);
            window.appShell.showWindow();
        } else if (status === ProcessingStatus.kIdle || status === ProcessingStatus.kUninitialized) {
            // Start re-enables on idle so the user can re-arm without
            // needing a preview stream — the SDK acquires its own camera
            // inside start() and surfaces it via 'streamAvailable'.
            els.btnStart.disabled = false;
            els.btnStop.disabled = true;
            els.btnReset.disabled = false;
        }
    });

    sdk.on('validationStatus', (code, timestampUs, hint) => {
        reportValidation(code);
        const name = VALIDATION_NAMES[code] || `Code(${code})`;
        console.log(`[sample] validationStatus ${name} (${code}) ts=${timestampUs} hint=${hint || '-'}`);
        els.validation.textContent = `${name}${hint ? ' — ' + hint : ''}`;
        els.validation.className = 'hint ' + (
            code === ValidationCode.kOk ? 'hint-ok' :
            code === ValidationCode.kCameraTuning ? 'hint-warn' :
            'hint-err'
        );
    });

    // The windowed `metrics` event drives the readouts, the emotional state
    // and the per-minute recording.
    sdk.on('metrics', (buf, timestampUs) => {
        metricsCount++;
        try {
            const decoded = decodeMetrics(buf);
            handleMetrics(decoded);
            updateEmotion(decoded);
            recordMetrics(decoded);
        } catch (e) {
            console.error(`[sample] failed to decode Metrics #${metricsCount} (${buf.byteLength}B ts=${timestampUs}):`, e);
        }
    });

    sdk.on('error', (code, message, retryable) => {
        console.error(`[sample] error code=${code} retryable=${retryable}: ${message}`);
        els.errorBanner.hidden = false;
        els.errorCode.textContent = code;
        els.errorMessage.textContent = retryable ? `${message} (retryable)` : message;
        window.appShell.showWindow();
    });

    // The SDK acquires the default front-facing camera on start() and
    // surfaces it here so the host app can show a preview. This event
    // also fires on every Start after a Stop, so the preview rebinds
    // automatically across sessions.
    sdk.on('streamAvailable', (stream) => {
        activeStream = stream;
        els.preview.srcObject = stream;
        // Electron's autoplay policy doesn't always honor `<video autoplay>`
        // when srcObject is assigned after page load — kick playback
        // explicitly. Swallow the rejection (only thrown if the OS denies
        // playback, which the muted policy already handles).
        els.preview.play().catch(() => {});
    });
}

function setTogglesEnabled(enabled) {
    els.cardioToggle.disabled = !enabled;
    els.faceToggle.disabled = !enabled;
}

// Camera ---------------------------------------------------------------------
// We open the camera ourselves instead of letting the SDK do it, for two
// reasons:
//  1. Once the graph is Running, the SDK locks exposure / white balance /
//     focus to MANUAL. On Linux (UVC webcams) that setting survives after the
//     app closes, so the next launch starts with a frozen — often too dark —
//     exposure. Here we switch the camera back to auto and let it settle
//     before handing the stream to the SDK.
//  2. Laptops often expose an "IR Camera" next to the RGB one; make sure we
//     never pick it.
const CAMERA_WARMUP_MS = 1500;
const IR_LABEL = /\bIR\b|infrared/i;

async function listCameras() {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'videoinput');
}

async function openCamera() {
    let cams = await listCameras();
    if (cams.some((c) => !c.label)) {
        // Device labels are only exposed after camera permission is granted.
        const probe = await navigator.mediaDevices.getUserMedia({ video: true });
        probe.getTracks().forEach((t) => t.stop());
        cams = await listCameras();
    }
    const rgb = cams.find((c) => !IR_LABEL.test(c.label));

    const stream = await navigator.mediaDevices.getUserMedia({
        video: {
            width:     { ideal: 1280 },
            height:    { ideal: 720 },
            frameRate: { ideal: 30 },
            ...(rgb ? { deviceId: { exact: rgb.deviceId } } : { facingMode: 'user' }),
        },
    });

    const track = stream.getVideoTracks()[0];
    console.log(`[sample] camera: ${track.label}`);
    const caps = (track.getCapabilities && track.getCapabilities()) || {};
    const auto = {};
    for (const key of ['exposureMode', 'whiteBalanceMode', 'focusMode']) {
        if (Array.isArray(caps[key]) && caps[key].includes('continuous')) {
            auto[key] = 'continuous';
        }
    }
    if (Object.keys(auto).length) {
        try {
            await track.applyConstraints({ advanced: [auto] });
        } catch (err) {
            console.warn('[sample] could not restore auto exposure:', err.message);
        }
    }

    // Show the preview while auto-exposure converges.
    activeStream = stream;
    els.preview.srcObject = stream;
    els.preview.play().catch(() => {});
    await new Promise((r) => setTimeout(r, CAMERA_WARMUP_MS));
    return stream;
}

function closeCamera() {
    if (activeStream) activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
    els.preview.srcObject = null;
}

// UI handlers ----------------------------------------------------------------
async function startMeasurement() {
    els.btnStart.disabled = true;
    els.errorBanner.hidden = true;
    setTogglesEnabled(false);
    metricsCount = 0;
    clearReadouts();
    resetEmotion();
    try {
        if (!sdk) buildSdk();
        // Open the RGB camera ourselves with auto-exposure restored (see
        // openCamera) and hand it to the SDK. Since the stream is ours, the
        // SDK won't release it — closeCamera() does that on Stop / Reset.
        const stream = await openCamera();
        sdk.useMediaStream(stream);
        await sdk.start();
        await startRecording();
        // Monitoring runs in the background: shrink to the top-bar badge.
        window.appShell.setMonitoring(true);
        startQualityTracking();
        window.appShell.hideToTray();
    } catch (err) {
        closeCamera();
        els.errorBanner.hidden = false;
        els.errorCode.textContent = err.code ?? 'JS';
        els.errorMessage.textContent = err.message;
        els.btnStart.disabled = false;
        setTogglesEnabled(true);
    }
}

async function stopMeasurement() {
    els.btnStop.disabled = true;
    await stopRecording();
    try { if (sdk) await sdk.stop(); } catch (err) {
        console.error('stop() failed:', err);
    }
    // We own the stream, so release the camera here. The next Start
    // reopens it.
    closeCamera();
    // Destroy the SDK so the next Start picks up any toggle changes —
    // requestedMetrics is fixed at construction time.
    if (sdk) {
        try { sdk.destroy(); } catch { /* already destroyed */ }
        sdk = null;
    }
    els.btnStart.disabled = false;
    setTogglesEnabled(true);
}

async function resetSession() {
    els.btnReset.disabled = true;
    await stopRecording();
    try {
        if (sdk) await sdk.reset();
        els.errorBanner.hidden = true;
        // We own the stream: release the camera; the next Start reopens it.
        closeCamera();
        els.btnStart.disabled = false;
        clearReadouts();
        resetEmotion();
    } catch (err) {
        console.error('reset() failed:', err);
        els.btnReset.disabled = false;
    }
}

// Music (Deezer) ----------------------------------------------------------------
// Search goes through the main process (window.deezer, see deezer.js); the
// 30 s preview MP3 plays right here in an <audio> element, so we know the
// exact playback position at any time.
const mus = {
    form:     $('mus-search-form'),
    query:    $('mus-query'),
    results:  $('mus-results'),
    nowImg:   $('mus-now-img'),
    nowTitle: $('mus-now-title'),
    nowSub:   $('mus-now-sub'),
    toggle:   $('mus-toggle'),
    message:  $('mus-message'),
    audio:    $('mus-audio'),
};
let musTrack = null; // track loaded in the player

function musMessage(text, isError = false) {
    mus.message.textContent = text || '';
    mus.message.classList.toggle('mus-message-err', isError);
}

function formatMs(ms) {
    const s = Math.floor((ms || 0) / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function musRenderNow() {
    const t = musTrack;
    mus.nowImg.hidden = !t?.image;
    if (t?.image) mus.nowImg.src = t.image;
    mus.nowTitle.textContent = t ? `${t.name} — ${t.artists}` : 'Nessun brano in riproduzione';
    const dur = Number.isFinite(mus.audio.duration) ? mus.audio.duration * 1000 : 30000;
    mus.nowSub.textContent = t ? `${formatMs(mus.audio.currentTime * 1000)} / ${formatMs(dur)} · anteprima` : '';
    mus.toggle.disabled = !t;
    mus.toggle.textContent = t && !mus.audio.paused ? '⏸' : '▶';
    for (const li of mus.results.children) {
        li.classList.toggle('mus-playing', !!t && li.dataset.id === String(t.id));
    }
}

function musTrackItem(track) {
    const li = document.createElement('li');
    li.dataset.id = track.id;
    if (track.image) {
        const img = document.createElement('img');
        img.src = track.image;
        img.alt = '';
        li.append(img);
    }
    const text = document.createElement('div');
    text.className = 'mus-track-text';
    const title = document.createElement('div');
    title.textContent = track.name;
    const sub = document.createElement('div');
    sub.className = 'mus-muted';
    sub.textContent = `${track.artists} · ${track.album}`;
    text.append(title, sub);
    li.append(text);
    if (track.previewUrl) {
        li.title = 'Ascolta l\'anteprima';
        li.addEventListener('click', () => musPlay(track));
    } else {
        li.classList.add('mus-disabled');
        li.title = 'Anteprima non disponibile';
    }
    return li;
}

async function musPlay(track) {
    musMessage(`Carico "${track.name}"…`);
    try {
        // Preview URLs expire: always fetch a fresh one.
        const fresh = await window.deezer.track(track.id);
        if (!fresh.previewUrl) throw new Error('Anteprima non disponibile per questo brano.');
        musTrack = fresh;
        mus.audio.src = fresh.previewUrl;
        await mus.audio.play();
        musMessage('');
    } catch (err) {
        musMessage(err.message, true);
    }
    musRenderNow();
}

mus.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = mus.query.value.trim();
    if (!q) return;
    musMessage('Cerco…');
    try {
        const tracks = await window.deezer.search(q);
        mus.results.replaceChildren(...tracks.map(musTrackItem));
        musMessage(tracks.length ? '' : 'Nessun risultato.');
        musRenderNow();
    } catch (err) {
        musMessage(err.message, true);
    }
});

mus.toggle.addEventListener('click', () => {
    if (!musTrack) return;
    if (mus.audio.paused) {
        mus.audio.play().catch((err) => musMessage(err.message, true));
    } else {
        mus.audio.pause();
    }
});

for (const ev of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata']) {
    mus.audio.addEventListener(ev, musRenderNow);
}
mus.audio.addEventListener('error', () => {
    if (musTrack) musMessage('Errore nella riproduzione dell\'anteprima.', true);
});

// Measurement plans ------------------------------------------------------------
// Start screen → choose 1 h / 4 h / 1 day / 1 week / continuous. The plan is
// stored in SQLite (db.js), so a day or week survives app restarts. When it
// ends, monitoring stops, the window comes back and shows the results.
const PLAN_CHECK_MS = 10_000;
const pl = {
    bar:          $('plan-bar'),
    barText:      $('plan-bar-text'),
    barPartial:   $('plan-bar-partial'),
    barEnd:       $('plan-bar-end'),
    screen:       $('plan-screen'),
    cards:        $('plan-cards'),
    resume:       $('plan-resume'),
    resumeText:   $('plan-resume-text'),
    resumeGo:     $('plan-resume-go'),
    resumeEnd:    $('plan-resume-end'),
    screenClose:  $('plan-screen-close'),
    results:      $('results-screen'),
};
const res = {
    title: $('res-title'), period: $('res-period'), score: $('res-score'), level: $('res-level'),
    stats: $('res-stats'), timeline: $('res-timeline'), timelineLabel: $('res-timeline-label'),
    highlights: $('res-highlights'), burnoutRow: $('res-burnout-row'), burnout: $('res-burnout'),
    tipsSection: $('res-tips-section'), tips: $('res-tips'), note: $('res-note'),
    bars: { physiology: $('res-bar-physiology'), emotions: $('res-bar-emotions'), habits: $('res-bar-habits') },
    btnNew: $('res-new'), btnClose: $('res-close'),
};
let plan = null;      // active plan row from the DB, or null
let planTimer = null;
let finishingPlan = false;

function formatDuration(ms) {
    const min = Math.max(0, Math.round(ms / 60_000));
    const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    if (d) return `${d} g${h ? ` ${h} h` : ''}`;
    if (h) return `${h} h${m ? ` ${m} min` : ''}`;
    return `${m} min`;
}

function formatDateTime(ms) {
    return new Date(ms).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function levelColor(score) {
    if (score == null) return '';
    return (STRESS_CONFIG.score.levels.find((l) => score <= l.max) || STRESS_CONFIG.score.levels.at(-1)).color;
}

function planStatusText(p) {
    const cfg = PLANS[p.kind];
    if (p.ends_at == null) return `${cfg.title} · in corso da ${formatDuration(Date.now() - p.started_at)}`;
    return `${cfg.title} (${cfg.label}) · restano ${formatDuration(p.ends_at - Date.now())}`;
}

function updatePlanBar() {
    pl.bar.hidden = !plan;
    if (plan) pl.barText.textContent = `Misurazione: ${planStatusText(plan)}`;
}

function renderPlanCards() {
    pl.cards.replaceChildren(...Object.entries(PLANS).map(([kind, cfg]) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'plan-card';
        const label = document.createElement('div');
        label.className = 'plan-card-label';
        label.textContent = cfg.label;
        const title = document.createElement('div');
        title.className = 'plan-card-title';
        title.textContent = cfg.title;
        const desc = document.createElement('div');
        desc.className = 'plan-card-desc';
        desc.textContent = cfg.description;
        const list = document.createElement('ul');
        for (const r of cfg.results) {
            const li = document.createElement('li');
            li.textContent = r;
            list.append(li);
        }
        card.append(label, title, desc, list);
        card.addEventListener('click', () => choosePlan(kind));
        return card;
    }));
}

function showPlanScreen() {
    pl.results.hidden = true;
    pl.resume.hidden = !plan;
    if (plan) pl.resumeText.textContent = `In corso: ${planStatusText(plan)}`;
    // Monitoring already running: nothing to resume, only end or replace.
    pl.resumeGo.hidden = sessionId !== null;
    pl.screen.hidden = false;
}

function startPlanTimer() {
    clearInterval(planTimer);
    updatePlanBar();
    planTimer = setInterval(() => {
        updatePlanBar();
        if (plan?.ends_at != null && Date.now() >= plan.ends_at) finishPlan();
    }, PLAN_CHECK_MS);
}

async function choosePlan(kind) {
    if (plan && !confirm('C\'è già una misurazione in corso. Vuoi terminarla e iniziarne una nuova?')) return;
    try {
        if (sessionId !== null || !els.btnStop.disabled) await stopMeasurement();
        plan = await window.store.startPlan(kind);
    } catch (err) {
        alert(`Impossibile avviare la misurazione: ${err.message}`);
        return;
    }
    pl.screen.hidden = true;
    startPlanTimer();
    await startMeasurement();
}

async function resumePlan() {
    pl.screen.hidden = true;
    startPlanTimer();
    if (sessionId === null) await startMeasurement();
}

// Ends the active plan (scheduled end or early) and shows its results.
async function finishPlan() {
    if (!plan || finishingPlan) return;
    finishingPlan = true;
    clearInterval(planTimer);
    planTimer = null;
    try {
        if (sessionId !== null || !els.btnStop.disabled) await stopMeasurement();
        const ended = await window.store.endPlan(plan.id);
        plan = null;
        updatePlanBar();
        showResults(await window.store.planReport(ended.id));
    } catch (err) {
        alert(`Errore nel chiudere la misurazione: ${err.message}`);
    } finally {
        finishingPlan = false;
        window.appShell.showWindow();
    }
}

function fillBars(bars, components) {
    for (const [key, el] of Object.entries(bars)) {
        const v = components?.[key];
        el.style.width = v == null ? '0' : `${Math.round(v * 100)}%`;
        el.style.background = v == null ? '' : barColor(v);
        el.parentElement.title = v == null ? 'Non misurato' : `${Math.round(v * 100)} / 100`;
    }
}

function fillList(ul, items) {
    ul.replaceChildren(...items.map((t) => {
        const li = document.createElement('li');
        li.textContent = t;
        return li;
    }));
}

function showResults(r) {
    pl.screen.hidden = true;
    if (!r) return;
    const s = r.summary, d = s.details, p = r.plan;
    res.title.textContent = `${p.title} · ${p.label}${p.ended_at == null ? ' (parziale)' : ''}`;
    res.period.textContent = `Dal ${formatDateTime(p.from)} al ${formatDateTime(p.to)} · ${formatMinutes(s.minutes)} monitorati`;
    if (s.score != null) {
        res.score.textContent = s.score;
        res.score.style.color = s.level.color;
        res.level.textContent = `Stress digitale: ${s.level.label}`;
    } else {
        res.score.textContent = '—';
        res.score.style.color = '';
        res.level.textContent = `Dati insufficienti: servono almeno ${STRESS_CONFIG.score.minMinutes} minuti monitorati.`;
    }
    res.stats.textContent = s.minutes
        ? `${d.stressedMinutes} min sotto stress · ${d.breaks} pause · tratto più lungo ${d.longestStretch} min · ` +
          `HR ${fmt(d.pulseRate)} bpm · Resp ${fmt(d.breathingRate)}/min · RMSSD ${fmt(d.hrvRmssd)} ms`
        : '';
    fillBars(res.bars, s.components);

    res.timelineLabel.textContent = r.timelineKind === 'load'
        ? `Carico fisico (battito, respiro, HRV) ogni ${r.timelineUnit}`
        : 'Punteggio di stress giorno per giorno';
    const every = Math.ceil(r.timeline.length / 12); // keep labels readable
    res.timeline.replaceChildren(...r.timeline.map((b, i) => {
        const col = document.createElement('div');
        col.className = 'res-col';
        const bar = document.createElement('div');
        bar.className = 'res-col-bar';
        bar.style.height = b.value == null ? '2px' : `${Math.max(4, b.value)}%`;
        if (b.value != null) bar.style.background = levelColor(b.value);
        col.title = `${b.label}: ${b.value == null ? 'nessun dato' : b.value + '/100'} (${formatMinutes(b.minutes)})`;
        col.append(bar);
        if (i % every === 0) {
            const label = document.createElement('div');
            label.className = 'res-col-label';
            label.textContent = b.label;
            col.append(label);
        }
        return col;
    }));

    fillList(res.highlights, r.highlights);
    res.burnoutRow.hidden = !r.burnout;
    if (r.burnout) {
        const b = r.burnout;
        res.burnout.textContent = b.phase ? `${b.label} · rischio ${b.risk.toLowerCase()} — ${b.reason}` : `${b.label}. ${b.reason}`;
        res.burnout.style.color = b.color || '';
    }
    res.tipsSection.hidden = !r.tips.length;
    fillList(res.tips, r.tips);
    res.note.textContent = (r.calibrating
        ? 'Calibrazione in corso: con pochi dati dei giorni precedenti confronto i valori con medie generali. '
        : '') + 'Indicatore di benessere, non una diagnosi medica.';
    pl.results.hidden = false;
}

async function initPlans() {
    renderPlanCards();
    try {
        plan = await window.store.activePlan();
    } catch (err) {
        console.error('[plans] load failed:', err);
        plan = null;
    }
    if (plan?.ends_at != null && Date.now() >= plan.ends_at) {
        // Ended while the app was closed: show its results.
        await finishPlan();
        return;
    }
    if (plan) startPlanTimer();
    showPlanScreen();
}

els.btnStart.addEventListener('click', () => {
    // Monitoring always belongs to a plan: without one, choose it first.
    if (!plan) showPlanScreen();
    else startMeasurement();
});
els.btnStop.addEventListener('click',  stopMeasurement);
els.btnReset.addEventListener('click', resetSession);

pl.barEnd.addEventListener('click', () => {
    if (confirm('Terminare la misurazione e vedere i risultati?')) finishPlan();
});
pl.barPartial.addEventListener('click', async () => {
    try { showResults(await window.store.planReport(plan?.id)); } catch (err) { alert(err.message); }
});
pl.resumeGo.addEventListener('click', resumePlan);
pl.resumeEnd.addEventListener('click', finishPlan);
pl.screenClose.addEventListener('click', () => { pl.screen.hidden = true; });
res.btnClose.addEventListener('click', () => { pl.results.hidden = true; });
res.btnNew.addEventListener('click', showPlanScreen);

refreshHistory();
initPlans();

// Tray menu → "Ferma monitoraggio".
window.appShell.onStopRequested(() => {
    if (!els.btnStop.disabled) stopMeasurement();
});

// Clean shutdown when the window closes so the main-process SDK joins its
// worker threads before the Electron process tears the renderer down.
window.addEventListener('beforeunload', () => {
    // Best effort: can't await here. A session left open (ended_at NULL)
    // keeps all its saved minutes anyway.
    if (sessionId !== null) window.store.endSession(sessionId).catch(() => {});
    if (sdk) { try { sdk.destroy(); } catch { /* already destroyed */ } }
});
