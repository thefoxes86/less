// renderer.js
// Copyright (C) 2026 Presage Technologies, Inc.
//
// SPDX-License-Identifier: LicenseRef-Proprietary
//
// Renderer entry point for LESS (built on the SmartSpectra Electron
// quickstart). Bundled
// into dist/renderer.bundle.js by esbuild (see package.json#scripts.build).
//
// Two high-level toggles (Cardio, Face, both on by default) layered on top
// of the always-on Breathing bundle, live readouts, emotional state and the
// digital-wellbeing report.
//
// The API key comes from SPECTRA_API_KEY in .env (see API_KEY below).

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
const { lineChart, columnChart, hideTip } = require('./charts.js');
// Live coach: reminders and the live heart in the top bar (coach-ui.js).
const { createCoachUI } = require('./coach-ui.js');
const coachUI = createCoachUI({ ValidationCode });
// Errors in words the user can act on.
const { describeError } = require('./errors.js');

// Your API key from https://physiology.presagetech.com/ goes in .env.
// For a production app, fetch the key from OS secure storage (Keychain on
// macOS, DPAPI on Windows, libsecret on Linux) or from a signed config
// blob your backend serves — don't bake it into the renderer bundle.
// main.js reads SPECTRA_API_KEY from .env and passes it in the query string,
// because this sandboxed renderer can't see process.env.
// Without it, init() and every start show the "API key missing" banner.
const API_KEY = (new URLSearchParams(window.location.search).get('apiKey') || '').trim();

// Demo mode (LESS_DEMO=1, passed by main.js): Stop ends the plan and opens its
// results right away, and the score needs 1 measured minute (as in main.js).
const DEMO = new URLSearchParams(window.location.search).get('demo') === '1';
if (DEMO) STRESS_CONFIG.score.minMinutes = 1;

// DOM handles ---------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const els = {
    preview:           $('preview'),
    statusBadge:       $('status-badge'),
    validation:        $('validation'),
    errorBanner:       $('error-banner'),
    errorTitle:        $('error-title'),
    errorMessage:      $('error-message'),
    errorDetail:       $('error-detail'),
    errorRetry:        $('error-retry'),
    errorClose:        $('error-close'),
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

// Error banner, on every page ------------------------------------------------
let shownError = null;   // kind of the error in the banner, or null

function showError(err) {
    const e = describeError(err, { online: navigator.onLine });
    console.error(`[error] ${e.kind}${e.detail ? ` — ${e.detail}` : ''}`);
    // One failure can arrive twice (SDK event and rejected start): the vague
    // one must not replace the one that says what to do.
    if (shownError && e.kind === 'unknown') return;
    shownError = e.kind;
    els.errorTitle.textContent = e.title;
    els.errorMessage.textContent = e.message;
    els.errorDetail.textContent = e.detail ? `Details: ${e.detail}` : '';
    els.errorDetail.hidden = !e.detail;
    els.errorRetry.hidden = !e.retry;
    els.errorBanner.hidden = false;
}

function hideError() {
    shownError = null;
    els.errorBanner.hidden = true;
}

els.errorClose.addEventListener('click', hideError);
els.errorRetry.addEventListener('click', async () => {
    hideError();
    // Same as ▶: a measurement always belongs to a plan.
    if (!plan) { setView('home'); return; }
    els.errorRetry.disabled = true;
    try {
        // Close what is left of the failed measurement: the SDK starts afresh.
        await stopMeasurement();
        setView('measure');
        await startMeasurement();
    } finally {
        els.errorRetry.disabled = false;
    }
});

// Reset the live readouts (called on Start / Reset).
function clearReadouts() {
    els.readoutPulse.textContent     = '—';
    els.readoutBreathing.textContent = '—';
    live.pulse = [];
    live.breath = [];
    drawLive();
}

// Live charts: the last 2 minutes of heart and breathing rate, redrawn at
// most once a second.
const LIVE_WINDOW_MS = 120_000;
const live = { pulse: [], breath: [], drawn: 0, pending: false };

function pushLive(list, value) {
    const now = Date.now();
    list.push({ t: now, v: value });
    while (list.length && now - list[0].t > LIVE_WINDOW_MS) list.shift();
    if (live.pending) return;
    live.pending = true;
    setTimeout(() => { live.pending = false; drawLive(); }, Math.max(0, 1000 - (now - live.drawn)));
}

function drawLive() {
    live.drawn = Date.now();
    const now = Date.now();
    const time = (t) => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const draw = (container, list, unit, title) => lineChart(container, list.map((p) => ({
        x: p.t, y: Math.round(p.v), tip: [`${Math.round(p.v)} ${unit}`, time(p.t)],
    })), {
        height: 120,
        xDomain: [now - LIVE_WINDOW_MS, now],
        yTicks: true,
        endLabel: list.length ? `${Math.round(list.at(-1).v)} ${unit}` : '',
        xLabels: [{ x: now - LIVE_WINDOW_MS, label: '−2 min', anchor: 'start' }, { x: now, label: 'now', anchor: 'end' }],
        empty: 'The chart starts when the measurement starts.',
        title,
    });
    draw($('live-pulse'), live.pulse, 'bpm', 'Heartbeat over the last 2 minutes');
    draw($('live-breath'), live.breath, '/min', 'Breathing over the last 2 minutes');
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

const ARTERIAL_PRESSURE_TRACE = 16;   // MetricType code (SDK constants.js)

function readRequestedMetrics() {
    const codes = [...breathingMetrics];
    // Without the arterial pressure trace: LESS doesn't use it, so it doesn't ask for it.
    if (els.cardioToggle.checked) codes.push(...cardioMetrics.filter((c) => c !== ARTERIAL_PRESSURE_TRACE));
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
    if (br != null) {
        els.readoutBreathing.textContent = br.toFixed(0);
        pushLive(live.breath, br);
    }
    const pr = lastValue(metrics.cardio?.pulseRate);
    if (pr != null) {
        els.readoutPulse.textContent = pr.toFixed(0);
        pushLive(live.pulse, pr);
    }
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
    els.emotionDetails.textContent = 'Waiting for data…';
    els.emotionAlts.textContent = '';
    els.emotionCard.style.setProperty('--level', '');
}

function updateEmotion(metrics) {
    emotionClassifier.add(metrics);
    const now = performance.now();
    if (now - lastEmotionUpdate < emotionClassifier.settings.updateIntervalMs) return;
    lastEmotionUpdate = now;

    const { state, ranking, snapshot: s } = emotionClassifier.classify();
    els.emotionDetails.textContent =
        `Heartbeat ${fmt(s.pulseRate)} bpm · Breathing ${fmt(s.breathingRate)}/min · ` +
        `Blinks ${fmt(s.blinkRate)}/min · ` +
        `Talking ${s.talking == null ? '—' : Math.round(s.talking * 100) + '%'}`;

    if (!state) {
        els.emotionLabel.textContent = '—';
        els.emotionScore.textContent = '';
        els.emotionAlts.textContent = 'More data needed (turn on Heart and/or Face).';
        return;
    }
    els.emotionLabel.textContent = state.label;
    els.emotionCard.style.setProperty('--level', state.color);
    els.emotionScore.textContent = state.fallback
        ? `no clear mood (${Math.round(state.score * 100)}%)`
        : `${Math.round(state.score * 100)}%`;
    els.emotionAlts.textContent = 'Next: ' + ranking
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

const QUALITY_TEXT = { good: 'Good signal', warn: 'Weak signal', bad: 'No signal' };

function sendQuality(level) {
    if (level === qualityLastSent) return;
    qualityLastSent = level;
    window.appShell.setQuality(level);
    coachUI.setQuality(level);
    // Same level on the camera, as a chip with dot and words.
    const chip = $('quality');
    chip.hidden = false;
    chip.dataset.level = level;
    $('quality-text').textContent = QUALITY_TEXT[level];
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
    $('quality').hidden = true;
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
    if (sessionId === null || autoPaused) return;
    minuteClassifier.add(metrics);
    if (minuteFirstDataAt === null) minuteFirstDataAt = performance.now();
}

async function startRecording() {
    try {
        sessionId = await window.store.startSession();
        minuteClassifier.reset();
        minuteFirstDataAt = null;
        minuteTimer = setInterval(flushMinute, MINUTE_MS);
        resetPresence();
        els.historyStatus.textContent = '● recording';
    } catch (err) {
        sessionId = null;
        els.historyStatus.textContent = `Saving unavailable: ${err.message}`;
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
        els.historyStatus.textContent = `Save error: ${err.message}`;
    }
}

// Auto-pause when the user leaves the desk ----------------------------------
// The SDK keeps running (so we can see the user come back), but when no
// face has been seen for a while the recording is paused: the partial minute
// is saved, no new minutes are written, and the clock restarts on return.
// Short absences (looking away, a glance at the phone) don't count.
//
// "Present" means a code that proves a face is in the frame. Anything else —
// no face, face too low (what the SDK reports when you stand up), motion,
// camera tuning, or no reports at all — counts as away, so codes flickering
// while you walk off don't keep restarting the timer.
const AWAY_PAUSE_MS = 10_000;   // no face seen for this long → pause
const BACK_RESUME_MS = 3_000;   // face seen continuously for this long → resume
const PRESENT_CODES = new Set([
    ValidationCode.kOk,
    ValidationCode.kFaceNotCentered,
    ValidationCode.kFaceSizeOutOfRange,
    ValidationCode.kFaceTooClose,
    ValidationCode.kFaceTooFar,
    ValidationCode.kFaceTooHigh,
    ValidationCode.kFaceNotForward,
    ValidationCode.kMultipleFacesFound,
]);

let autoPaused = false;
let lastPresentAt = 0;    // performance.now() of the last "face here" code
let presentSince = null;  // start of the current unbroken run of "face here" codes
let presenceTimer = null;

function reportPresence(code) {
    const now = performance.now();
    if (PRESENT_CODES.has(code)) {
        lastPresentAt = now;
        if (presentSince === null) presentSince = now;
    } else {
        presentSince = null;
    }
}

function checkPresence() {
    if (sessionId === null) return;
    const now = performance.now();
    if (!autoPaused && now - lastPresentAt >= AWAY_PAUSE_MS) {
        pauseRecording();
    } else if (autoPaused && presentSince !== null
        && now - presentSince >= BACK_RESUME_MS && now - lastPresentAt < 2000) {
        resumeRecording();
    }
}

function resetPresence() {
    autoPaused = false;
    // Give the camera the usual grace period after Start before pausing.
    lastPresentAt = performance.now();
    presentSince = null;
    clearInterval(presenceTimer);
    presenceTimer = setInterval(checkPresence, 1000);
}

async function pauseRecording() {
    autoPaused = true;
    clearInterval(minuteTimer);
    minuteTimer = null;
    console.log(`[record] auto-pause: no face for ${Math.round((performance.now() - lastPresentAt) / 1000)} s`);
    els.historyStatus.textContent = '⏸ paused: you are away';
    window.appShell.setAway(true);
    updateActivePath();
    // Save what was gathered before leaving (flushMinute skips it if too short).
    await flushMinute();
}

function resumeRecording() {
    autoPaused = false;
    minuteClassifier.reset();
    minuteFirstDataAt = null;
    clearInterval(minuteTimer);
    minuteTimer = setInterval(flushMinute, MINUTE_MS);
    console.log('[record] auto-resume: face back in front of the camera');
    els.historyStatus.textContent = '● recording';
    window.appShell.setAway(false);
    updateActivePath();
}

function stopPresence() {
    clearInterval(presenceTimer);
    presenceTimer = null;
    presentSince = null;
    if (autoPaused) window.appShell.setAway(false);
    autoPaused = false;
}

// Saves the partial minute in progress (if long enough) and closes the session.
async function stopRecording() {
    coachUI.stop();
    stopQualityTracking();
    stopPresence();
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
    return v < 0.3 ? 'var(--ui-stress-low)' : v < 0.5 ? 'var(--ui-stress-moderate)' : v < 0.7 ? 'var(--ui-stress-high)' : 'var(--ui-stress-severe)';
}

// Digital-stress report (db.js → wellbeing.js): today's score, components,
// overall average, burnout phase, last days and tips.
async function refreshHistory() {
    let r;
    try {
        r = await window.store.report(30);
    } catch (err) {
        els.wbTodaySub.textContent = `Report unavailable: ${err.message}`;
        return;
    }
    const t = r.today;
    const d = t.details;
    if (t.score != null) {
        els.wbScore.textContent = t.score;
        els.wbScore.style.setProperty('--level', t.level.color);
        els.wbLevel.textContent = `Today's pace: ${t.level.label}`;
    } else {
        els.wbScore.textContent = '—';
        els.wbScore.style.setProperty('--level', '');
        els.wbLevel.textContent = "Today's pace";
    }
    els.wbTodaySub.textContent = t.minutes
        ? `${formatMinutes(t.minutes)} measured · ${d.stressedMinutes} busy min · ` +
          `${d.breaks} breaks · heartbeat ${fmt(d.pulseRate)} bpm`
        : 'No data recorded today.';

    for (const [key, el] of Object.entries(els.wbBars)) {
        const v = t.components[key];
        el.style.width = v == null ? '0' : `${Math.round(v * 100)}%`;
        el.style.background = v == null ? '' : barColor(v);
        el.parentElement.title = v == null ? 'Not measured' : `${Math.round(v * 100)} / 100`;
    }

    const o = r.overall;
    els.historyOverall.textContent = o.score != null
        ? `${o.score} · ${o.level.label} (${o.scoredDays} ${o.scoredDays === 1 ? 'day' : 'days'}, ${formatMinutes(o.minutes)})`
        : 'No data recorded.';

    const b = r.burnout;
    els.wbBurnout.textContent = b.phase ? `${b.label} — ${b.reason}` : `${b.label}. ${b.reason}`;
    els.wbBurnout.style.setProperty('--level', b.color || '');

    const days = r.days.slice(0, WB_DAYS_SHOWN).reverse();
    els.wbDays.replaceChildren(...days.map((day) => {
        const bar = document.createElement('div');
        bar.style.height = day.score == null ? '2px' : `${Math.max(4, day.score)}%`;
        if (day.level) bar.style.background = day.level.color;
        bar.title = `${day.day}: ${day.score == null ? 'not enough data' : day.score + ' · ' + day.level.label} (${formatMinutes(day.minutes)})`;
        return bar;
    }));

    els.wbTips.replaceChildren(...r.tips.map((tip) => {
        const li = document.createElement('li');
        li.textContent = tip;
        return li;
    }));

    els.wbNote.textContent = (r.calibrating
        ? `Still learning your usual rhythm (${r.baseline.minutes} min recorded on previous days). Until then, average values are used. `
        : '') + 'A guide to your habits at the computer, not a measure of your health.';

    coachUI.setBaseline(r.baseline);
    renderToday(r);
    renderCalibration(r);
    refreshEmotions();
}

// Home: today, last 7 days, streak, tip -------------------------------------------
function localDayOf(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function renderToday(r) {
    const hour = new Date().getHours();
    $('today-greeting').textContent = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const t = r.today;
    $('today-line').textContent = !t.minutes
        ? 'No measurements today: choose a plan above.'
        : t.level
            ? `You measured ${formatMinutes(t.minutes)} today: ${t.level.label.toLowerCase()} pace.`
            : `You measured ${formatMinutes(t.minutes)} today: the score needs at least ${STRESS_CONFIG.score.minMinutes} minutes.`;
    const score = $('today-score');
    score.textContent = t.score ?? '—';
    score.style.setProperty('--level', t.level?.color || '');
    $('today-minutes').textContent = formatMinutes(t.minutes);

    // Days in a row with at least one measured minute (today may still be empty).
    const measured = new Set(r.days.filter((d) => d.minutes > 0).map((d) => d.day));
    let streak = 0;
    const day = new Date();
    if (!measured.has(localDayOf(day))) day.setDate(day.getDate() - 1);
    while (measured.has(localDayOf(day))) {
        streak++;
        day.setDate(day.getDate() - 1);
    }
    $('streak').textContent = streak;
    $('streak-label').textContent = streak === 1 ? 'day in a row' : 'days in a row';

    // Last 7 days, oldest first; today highlighted.
    const byDay = new Map(r.days.map((d) => [d.day, d]));
    const items = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const rep = byDay.get(localDayOf(d));
        const name = i === 0 ? 'today' : d.toLocaleDateString('en-US', { weekday: 'short' });
        const date = d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
        items.push({
            label: name,
            value: rep?.score ?? null,
            color: rep?.level?.color,
            highlight: i === 0,
            tip: rep?.score != null
                ? [`${rep.score} · ${rep.level.label.toLowerCase()} pace`, `${date} · ${formatMinutes(rep.minutes)}`]
                : ['No score', rep?.minutes ? `${date} · only ${formatMinutes(rep.minutes)}` : date],
        });
    }
    columnChart($('week-chart'), items, { max: 100, height: 130, title: 'Your pace over the last 7 days' });

    // One tip per day, from the ones computed on your data.
    const tips = r.tips.length ? r.tips : ['Every hour, take a few minutes away from the screen.'];
    const dayIndex = Math.floor(Date.now() / 86_400_000);
    $('tip-text').textContent = tips[dayIndex % tips.length];
}

// Wellbeing: calibration and time per emotion --------------------------------------
function renderCalibration(r) {
    const b = r.baseline;
    const need = STRESS_CONFIG.baseline.minMinutes;
    const done = Math.min(need, b.minutes);
    $('calib-progress').style.width = `${b.personal ? 100 : Math.round((done / need) * 100)}%`;
    $('calib-text').textContent = b.personal
        ? `Done: this is your usual rhythm, calculated over the last ${STRESS_CONFIG.baseline.historyDays} days. Every session is compared with it.`
        : `In progress: ${done} of ${need} minutes measured on previous days. Until then, the app uses the average values below.`;
    $('calib-pulse').textContent = `${fmt(b.pulseRate)} bpm`;
    $('calib-breath').textContent = `${fmt(b.breathingRate)} /min`;
}

let emotionRange = 'today';
let emotionData = null;

async function refreshEmotions() {
    try {
        emotionData = await window.store.summary(30);
    } catch (err) {
        console.error('[emotions] load failed:', err);
        return;
    }
    renderEmotions();
}

function renderEmotions() {
    const list = (emotionRange === 'today' ? emotionData?.today.emotions : emotionData?.overall.emotions) || [];
    const ul = $('emotion-bars');
    if (!list.length) {
        const li = document.createElement('li');
        li.className = 'result-empty';
        li.textContent = emotionRange === 'today' ? 'No mood recorded today.' : 'No mood recorded yet.';
        ul.replaceChildren(li);
        return;
    }
    const max = Math.max(...list.map((e) => e.minutes));
    ul.replaceChildren(...list.map((e) => {
        const li = document.createElement('li');
        li.className = 'hbar';
        const name = document.createElement('span');
        name.className = 'hbar-name';
        name.textContent = emotionLabel(e.emotion);
        const track = document.createElement('span');
        track.className = 'hbar-track';
        const fill = document.createElement('span');
        fill.className = 'hbar-fill';
        fill.style.width = `${Math.max(2, (e.minutes / max) * 100)}%`;
        const value = document.createElement('span');
        value.className = 'hbar-value';
        value.textContent = formatMinutes(e.minutes);
        track.append(fill, value);
        li.append(name, track);
        return li;
    }));
}

for (const btn of document.querySelectorAll('.segmented [data-range]')) {
    btn.addEventListener('click', () => {
        emotionRange = btn.dataset.range;
        for (const b of document.querySelectorAll('.segmented [data-range]')) b.setAttribute('aria-pressed', String(b === btn));
        renderEmotions();
    });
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
        // On by default in the SDK. Off here, as the consent screen says.
        enableTelemetry: false,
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
            els.btnReset.disabled = true;
            // Nothing is being measured any more: save what there is, turn
            // the camera off and bring the window back so the error is
            // visible. ▶ and "Try again" then start with a new SDK.
            failedRun = measureRun;
            closeCamera();
            window.appShell.showWindow();
            stopMeasurement().then(() => {
                // The 'error' event normally says why; never fail silently.
                if (failedRun === measureRun - 1 && !shownError) showError({ kind: 'unknown' });
            });
        } else if (status === ProcessingStatus.kIdle || status === ProcessingStatus.kUninitialized) {
            // Start re-enables on idle so the user can re-arm without
            // needing a preview stream — the SDK acquires its own camera
            // inside start() and surfaces it via 'streamAvailable'.
            els.btnStart.disabled = false;
            els.btnStop.disabled = true;
            els.btnReset.disabled = false;
        }
        updateActivePath();
    });

    sdk.on('validationStatus', (code, timestampUs, hint) => {
        reportValidation(code);
        reportPresence(code);
        coachUI.validation(code);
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
            coachUI.metrics(decoded);
        } catch (e) {
            console.error(`[sample] failed to decode Metrics #${metricsCount} (${buf.byteLength}B ts=${timestampUs}):`, e);
        }
    });

    sdk.on('error', (code, message, retryable) => {
        console.error(`[sample] error code=${code} retryable=${retryable}: ${message}`);
        showError({ code, message });
        window.appShell.showWindow();
    });

    // The SDK acquires the default front-facing camera on start() and
    // surfaces it here so the host app can show a preview. This event
    // also fires on every Start after a Stop, so the preview rebinds
    // automatically across sessions.
    sdk.on('streamAvailable', (stream) => {
        activeStream = stream;
        updateCameraIndicator();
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

// Consent --------------------------------------------------------------------
// The choices live in the main process (consent.js), which also refuses the
// camera without consent. Everything that turns the camera on calls
// requireConsent() first: it shows the consent screen when needed.
const cs = {
    screen: $('consent-screen'), title: $('consent-title'), error: $('consent-error'),
    historyRow: $('consent-history-row'), history: $('consent-history'),
    agree: $('consent-agree'), decline: $('consent-decline'),
    status: $('consent-status'), toggle: $('consent-toggle'),
    historyPref: $('history-pref'), historyInfo: $('history-info'), historyDelete: $('history-delete'),
};
let consent = { camera: false, history: false, givenAt: null };
let consentRequest = null;   // { promise, resolve, focus } while the screen is open

function requireConsent() {
    if (consent.camera) return Promise.resolve(true);
    if (consentRequest) return consentRequest.promise;
    const request = { focus: document.activeElement };
    request.promise = new Promise((resolve) => { request.resolve = resolve; });
    consentRequest = request;
    cs.history.checked = consent.history;
    // Changing it would drop the open session: then only from the settings.
    cs.historyRow.hidden = !!plan;
    cs.error.hidden = true;
    setBehindConsentInert(true);
    cs.screen.hidden = false;
    cs.screen.scrollTop = 0;
    cs.title.focus({ preventScroll: true });
    return request.promise;
}

// Keyboard and screen readers stay on the consent screen while it is open.
function setBehindConsentInert(on) {
    for (const el of document.querySelectorAll('.sidebar, .content, .overlay:not(.consent-screen)')) el.inert = on;
}

async function answerConsent(agreed) {
    if (!consentRequest) return;
    cs.agree.disabled = cs.decline.disabled = true;
    const hadHistory = consent.history;
    try {
        if (agreed) {
            consent = await window.consent.set({
                camera: true,
                ...(cs.historyRow.hidden ? {} : { history: cs.history.checked }),
            });
            if (consent.history !== hadHistory) await reloadStore();
        }
    } catch (err) {
        cs.error.textContent = `Your choice could not be saved, so the camera stays off: ${err.message}`;
        cs.error.hidden = false;
        return;
    } finally {
        cs.agree.disabled = cs.decline.disabled = false;
    }
    const request = consentRequest;
    consentRequest = null;
    cs.screen.hidden = true;
    setBehindConsentInert(false);
    request.focus?.focus?.();
    renderDataSettings();
    request.resolve(agreed);
}
cs.agree.addEventListener('click', () => answerConsent(true));
cs.decline.addEventListener('click', () => answerConsent(false));

// "Your data" in What to measure.
async function renderDataSettings() {
    cs.status.textContent = consent.camera
        ? `Given${consent.givenAt ? ` on ${formatDateTime(consent.givenAt)}` : ''}. LESS uses the camera only while you measure or try it.`
        : 'Not given: the camera stays off.';
    cs.toggle.textContent = consent.camera ? 'Withdraw consent' : 'Review and agree';
    cs.historyPref.checked = consent.history;
    try {
        const saved = await window.store.hasSavedHistory();
        cs.historyInfo.textContent = saved
            ? 'There is a history saved on this computer.'
            : 'Nothing is saved on this computer.';
    } catch (err) {
        cs.historyInfo.textContent = `Could not check the history: ${err.message}`;
    }
}

async function withdrawConsent() {
    // Camera off first, then the rest: stopping the SDK can take a while.
    stopCameraTest();
    closeCamera();
    const stopping = stopMeasurement();
    try {
        consent = await window.consent.set({ camera: false });
    } catch (err) {
        // The main process already refuses the camera for this run.
        consent = { ...consent, camera: false, givenAt: null };
        alert(`The camera is off, but your choice could not be saved, so LESS may not remember it next time: ${err.message}`);
    }
    renderDataSettings();
    await stopping;
}
cs.toggle.addEventListener('click', () => {
    if (consent.camera) withdrawConsent();
    else requireConsent();
});

// The open session belongs to the current history (disk or memory): close it
// before that history is changed or deleted.
async function closeSession() {
    clearInterval(planTimer);
    planTimer = null;
    await stopMeasurement();
    if (plan) await window.store.endPlan(plan.id);
    plan = null;
}

// Reads everything again after the history was switched or deleted.
async function reloadStore() {
    pl.results.hidden = true;
    await refreshHistory();
    await initPlans();
}

cs.historyPref.addEventListener('change', async () => {
    const on = cs.historyPref.checked;
    const lost = on ? 'Results not saved so far will be lost.' : 'What is already saved stays on this computer until you delete it.';
    if ((plan || (on && resultsAll.length)) && !confirm(`${plan ? 'This ends the current session. ' : ''}${lost} Continue?`)) {
        cs.historyPref.checked = !on;
        return;
    }
    cs.historyPref.disabled = true;
    try {
        await closeSession();
        consent = await window.consent.set({ history: on });
    } catch (err) {
        // Show what the main process is really doing.
        consent = await window.consent.get().catch(() => consent);
        alert(`Could not change the history setting: ${err.message}`);
    }
    await reloadStore();
    cs.historyPref.disabled = false;
    renderDataSettings();
});

cs.historyDelete.addEventListener('click', async () => {
    if (!confirm(`Delete all your sessions, results and averages from this computer? ${plan ? 'This also ends the current session. ' : ''}It cannot be undone.`)) return;
    cs.historyDelete.disabled = true;
    let failed = null;
    try {
        await closeSession();
        await window.store.deleteHistory();
    } catch (err) {
        failed = err;
        alert(`Could not delete the history: ${err.message}`);
    }
    await reloadStore();
    await renderDataSettings();
    if (!failed) cs.historyInfo.textContent = 'History deleted.';
    cs.historyDelete.disabled = false;
});

// Camera ---------------------------------------------------------------------
// "Camera on" + Stop in the top bar, on every page, whenever a camera is open.
function updateCameraIndicator() {
    $('camera-on').hidden = !activeStream && !cam.stream;
}
$('camera-stop').addEventListener('click', () => {
    stopCameraTest();
    if (DEMO && plan && activeStream) finishPlan();
    else if (activeStream) stopMeasurement();
});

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

// The RGB camera (never the IR one) at 720p.
async function cameraConstraints() {
    let cams = await listCameras();
    if (cams.some((c) => !c.label)) {
        // Device labels are only exposed after camera permission is granted.
        const probe = await navigator.mediaDevices.getUserMedia({ video: true });
        probe.getTracks().forEach((t) => t.stop());
        cams = await listCameras();
    }
    const rgb = cams.find((c) => !IR_LABEL.test(c.label));
    return {
        video: {
            width:     { ideal: 1280 },
            height:    { ideal: 720 },
            frameRate: { ideal: 30 },
            ...(rgb ? { deviceId: { exact: rgb.deviceId } } : { facingMode: 'user' }),
        },
    };
}

// isCurrent: false once Stop was pressed while the camera was opening.
async function openCamera(isCurrent) {
    stopCameraTest();   // the measurement needs the camera
    const stream = await navigator.mediaDevices.getUserMedia(await cameraConstraints());
    if (!isCurrent()) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
    }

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

    // Unplugged or taken away by the system (not fired by our own stop()).
    track.addEventListener('ended', async () => {
        if (activeStream !== stream) return;
        await stopMeasurement();
        showError({ kind: 'cameraLost' });
        window.appShell.showWindow();
    });

    // Show the preview while auto-exposure converges.
    activeStream = stream;
    updateCameraIndicator();
    els.preview.srcObject = stream;
    els.preview.play().catch(() => {});
    await new Promise((r) => setTimeout(r, CAMERA_WARMUP_MS));
    return stream;
}

function closeCamera() {
    if (activeStream) activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
    els.preview.srcObject = null;
    updateCameraIndicator();
}

// Camera test (Settings): framing and light, before measuring.
const cam = { btn: $('cam-test'), video: $('cam-video'), empty: $('cam-empty'), stream: null };

function stopCameraTest() {
    if (cam.stream) cam.stream.getTracks().forEach((t) => t.stop());
    cam.stream = null;
    updateCameraIndicator();
    cam.video.srcObject = null;
    cam.empty.hidden = false;
    cam.empty.textContent = 'Turn on the camera to check the light and framing before you start.';
    cam.btn.textContent = 'Turn on';
    cam.btn.setAttribute('aria-pressed', 'false');
}

async function toggleCameraTest() {
    if (cam.stream) { stopCameraTest(); return; }
    if (isRecording() || activeStream) {
        cam.empty.textContent = 'The camera is already in use by the measurement: see the preview in Measure.';
        return;
    }
    if (!(await requireConsent())) {
        cam.empty.textContent = 'The camera stays off: you have not given your consent.';
        return;
    }
    cam.btn.disabled = true;
    try {
        const stream = await navigator.mediaDevices.getUserMedia(await cameraConstraints());
        // Consent withdrawn or page left while the camera was opening.
        if (!consent.camera || document.body.dataset.view !== 'settings') {
            stream.getTracks().forEach((t) => t.stop());
            return;
        }
        cam.stream = stream;
        updateCameraIndicator();
        cam.video.srcObject = cam.stream;
        cam.video.play().catch(() => {});
        cam.empty.hidden = true;
        cam.btn.textContent = 'Turn off';
        cam.btn.setAttribute('aria-pressed', 'true');
    } catch (err) {
        console.error('[camera] test failed:', err);
        const e = describeError(err);
        cam.empty.textContent = `${e.title}. ${e.message}`;
    } finally {
        cam.btn.disabled = false;
    }
}
cam.btn.addEventListener('click', toggleCameraTest);

// UI handlers ----------------------------------------------------------------
let measureRun = 0;   // changes on every start and stop: a start overtaken by a stop gives up
let failedRun = null; // the run the SDK ended with an error

async function startMeasurement() {
    // Before the camera is turned on for nothing.
    if (!API_KEY) { showError({ kind: 'missingKey' }); return; }
    if (!(await requireConsent())) {
        els.validation.textContent = 'The camera stays off: you have not given your consent. Press ▶ to review it.';
        els.validation.className = 'hint';
        return;
    }
    const run = ++measureRun;
    const isCurrent = () => run === measureRun;
    els.btnStart.disabled = true;
    hideError();
    setTogglesEnabled(false);
    metricsCount = 0;
    clearReadouts();
    resetEmotion();
    try {
        if (!sdk) buildSdk();
        // Open the RGB camera ourselves with auto-exposure restored (see
        // openCamera) and hand it to the SDK. Since the stream is ours, the
        // SDK won't release it — closeCamera() does that on Stop / Reset.
        const stream = await openCamera(isCurrent);
        if (!isCurrent()) return;
        sdk.useMediaStream(stream);
        await sdk.start();
        if (!isCurrent()) return;
        await startRecording();
        if (!isCurrent()) { await stopRecording(); return; }
        window.appShell.setMonitoring(true);
        startQualityTracking();
        coachUI.start();
    } catch (err) {
        if (!isCurrent()) {   // stopMeasurement has cleaned up
            if (failedRun === run) showError(err);
            return;
        }
        closeCamera();
        showError(err);
        // The next start needs a new SDK: a failed one can't be started again.
        if (sdk) {
            try { sdk.destroy(); } catch { /* already destroyed */ }
            sdk = null;
        }
        els.statusBadge.textContent = 'Error';
        els.statusBadge.className = 'status status-error';
        els.btnStart.disabled = false;
        els.btnStop.disabled = true;
        els.btnReset.disabled = true;
        setTogglesEnabled(true);
    }
    updateActivePath();
}

async function stopMeasurement() {
    measureRun++;
    els.btnStop.disabled = true;
    await stopRecording();
    // We own the stream, so release the camera here, before the SDK shuts
    // down: that can take a while. The next Start reopens it.
    closeCamera();
    try { if (sdk) await sdk.stop(); } catch (err) {
        console.error('stop() failed:', err);
    }
    // Destroy the SDK so the next Start picks up any toggle changes —
    // requestedMetrics is fixed at construction time.
    if (sdk) {
        try { sdk.destroy(); } catch { /* already destroyed */ }
        sdk = null;
    }
    els.btnStart.disabled = false;
    setTogglesEnabled(true);
    updateActivePath();
}

async function resetSession() {
    els.btnReset.disabled = true;
    await stopRecording();
    try {
        if (sdk) await sdk.reset();
        hideError();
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

// Measurement plans ------------------------------------------------------------
// Home → one card per plan (1 h / 4 h / 1 day / 1 week). The plan is stored in
// SQLite (db.js), so a day or week survives app restarts. When it ends,
// monitoring stops, the window comes back and shows the results.
const PLAN_CHECK_MS = 10_000;
const RECENT_RESULTS = 3;   // finished sessions listed on the home page
const SVG_NS = 'http://www.w3.org/2000/svg';
const pl = {
    bar:          $('plan-bar'),
    barText:      $('plan-bar-text'),
    barPartial:   $('plan-bar-partial'),
    barEnd:       $('plan-bar-end'),
    cards:        $('plan-cards'),
    title:        $('hero-title'),
    sub:          $('hero-sub'),
    desc:         $('plan-desc'),
    time:         $('plan-time'),
    timeLabel:    $('plan-time-label'),
    path:         $('active-path'),
    pathText:     $('active-path-text'),
    newSession:   $('btn-new-session'),
    resumeCard:   $('resume-card'),
    openTitle:    $('open-title'),
    openState:    $('open-state'),
    openProgress: $('open-progress'),
    openDone:     $('open-done'),
    openLeft:     $('open-left'),
    openGo:       $('open-go'),
    openEnd:      $('open-end'),
    recent:       $('recent-results'),
    all:          $('all-results'),
    seeAll:       $('btn-see-all'),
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
const btnTray = $('btn-tray');
let plan = null;      // active plan row from the DB, or null
let planTimer = null;
let finishingPlan = false;

// Starting or running (Stop is enabled only then).
const isRecording = () => !els.btnStop.disabled;

function formatDuration(ms) {
    const min = Math.max(0, Math.round(ms / 60_000));
    const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    if (d) return `${d} d${h ? ` ${h} h` : ''}`;
    if (h) return `${h} h${m ? ` ${m} min` : ''}`;
    return `${m} min`;
}

function formatDateTime(ms) {
    return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function levelColor(score) {
    if (score == null) return '';
    return (STRESS_CONFIG.score.levels.find((l) => score <= l.max) || STRESS_CONFIG.score.levels.at(-1)).color;
}

function planName(p) {
    const cfg = PLANS[p.kind];
    return `${cfg.title} · ${cfg.label}`;
}

function planStatusText(p) {
    if (p.ends_at == null) return `${planName(p)} · running for ${formatDuration(Date.now() - p.started_at)}`;
    return `${planName(p)} · ${formatDuration(p.ends_at - Date.now())} left`;
}

// Views ------------------------------------------------------------------------
const menu = $('menu');
const views = [...document.querySelectorAll('.view')];

function setView(name) {
    document.body.dataset.view = name;   // moves the background (styles.css)
    hideTip();
    if (name !== 'settings') stopCameraTest();
    else renderDataSettings();
    for (const v of views) v.hidden = v.dataset.view !== name;
    for (const item of menu.querySelectorAll('.menu-item')) {
        if (item.dataset.view === name) item.setAttribute('aria-current', 'page');
        else item.removeAttribute('aria-current');
    }
    document.querySelector('main').scrollTop = 0;
}

// Plan state on every view ------------------------------------------------------
// Elapsed / remaining time: measurement view and the open session on Home.
function updatePlanTimes() {
    pl.bar.hidden = !plan;
    $('plan-ring').classList.toggle('has-progress', plan?.ends_at != null);
    pl.resumeCard.hidden = !plan;
    if (!plan) {
        pl.time.textContent = '—';
        pl.timeLabel.textContent = 'Remaining';
        return;
    }
    pl.barText.textContent = planStatusText(plan);
    const done = Date.now() - plan.started_at;
    pl.openTitle.textContent = planName(plan);
    pl.openDone.textContent = `Done: ${formatDuration(done)}`;
    const progress = pl.openProgress.parentElement;
    if (plan.ends_at == null) {
        pl.time.textContent = formatDuration(done);
        pl.timeLabel.textContent = 'Elapsed';
        pl.openLeft.textContent = 'No end';
        progress.hidden = true;
    } else {
        const left = plan.ends_at - Date.now();
        pl.time.textContent = formatDuration(left);
        pl.timeLabel.textContent = 'Remaining';
        pl.openLeft.textContent = `Left: ${formatDuration(left)}`;
        progress.hidden = false;
        const pct = Math.min(100, (done / (plan.ends_at - plan.started_at)) * 100);
        pl.openProgress.style.width = `${pct}%`;
        $('ring-fill').style.strokeDashoffset = String(100 - pct);
    }
}

// Top bar tab and open-session state: recording, paused (user away) or paused.
function updateActivePath() {
    const running = !!plan && isRecording();
    const recording = running && !autoPaused;
    const state = recording ? 'Recording' : running ? 'Paused (away)' : 'Paused';
    pl.path.classList.toggle('is-active', !!plan);
    pl.path.classList.toggle('is-recording', recording);
    pl.pathText.textContent = plan ? planName(plan) : 'No active plan';
    pl.path.title = plan ? state : '';
    pl.openState.textContent = state;
    pl.openState.className = recording ? 'status status-running' : 'status';
    pl.openGo.textContent = running ? 'Open' : 'Resume';
    btnTray.hidden = !isRecording();
}

function renderPlan() {
    const cfg = plan && PLANS[plan.kind];
    pl.title.textContent = cfg ? cfg.title : 'No session';
    pl.sub.textContent = cfg ? cfg.label : 'Choose a plan on Home';
    pl.desc.textContent = cfg ? cfg.description : 'No active plan: choose one on Home.';
    for (const card of pl.cards.children) card.classList.toggle('is-active', plan?.kind === card.dataset.kind);
    updatePlanTimes();
    updateActivePath();
}

function buildPlanCards() {
    pl.cards.replaceChildren(...Object.entries(PLANS).filter(([, cfg]) => !cfg.hidden).map(([kind, cfg]) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'plan-card';
        card.dataset.kind = kind;
        const badge = document.createElement('span');
        badge.className = 'plan-card-badge';
        badge.textContent = 'Running';
        // Icon on a raised tile, and the duration as a big number ("4" + "hours").
        const head = document.createElement('div');
        head.className = 'plan-card-head';
        const tile = document.createElement('span');
        tile.className = 'plan-card-tile';
        const icon = document.createElementNS(SVG_NS, 'svg');
        icon.setAttribute('class', 'art plan-card-icon');
        icon.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS(SVG_NS, 'use');
        use.setAttribute('href', `#${cfg.icon}`);
        icon.append(use);
        tile.append(icon);
        const [, num = '', unit = cfg.label] = cfg.label.match(/^(\d+)\s+(.*)$/) || [];
        const sub = document.createElement('div');
        sub.className = 'plan-card-duration';
        sub.setAttribute('aria-label', cfg.label);
        const n = document.createElement('span');
        n.className = 'plan-card-num';
        n.textContent = num;
        const u = document.createElement('span');
        u.className = 'plan-card-unit';
        u.textContent = unit;
        sub.append(n, u);
        head.append(tile, sub);
        const title = document.createElement('div');
        title.className = 'plan-card-title';
        title.textContent = cfg.title;
        const desc = document.createElement('div');
        desc.className = 'plan-card-desc';
        desc.textContent = cfg.description;
        const list = document.createElement('ul');
        fillList(list, cfg.results);
        card.append(badge, head, title, desc, list);
        card.addEventListener('click', () => openPlan(kind));
        return card;
    }));
}

// Card of the plan already open → back to its measurement (resumed if paused).
// Another card → a new session (choosePlan asks before replacing).
function openPlan(kind) {
    if (plan?.kind !== kind) {
        choosePlan(kind);
        return;
    }
    setView('measure');
    if (!els.btnStart.disabled && !isRecording()) startMeasurement();
}

function startPlanTimer() {
    clearInterval(planTimer);
    updatePlanTimes();
    planTimer = setInterval(() => {
        updatePlanTimes();
        if (plan?.ends_at != null && Date.now() >= plan.ends_at) finishPlan();
    }, PLAN_CHECK_MS);
}

async function choosePlan(kind) {
    // Don't open a session that can't measure anything.
    if (!API_KEY) { showError({ kind: 'missingKey' }); return; }
    if (!(await requireConsent())) return;
    if (plan && !confirm('A session is already running. End it and start a new one?')) return;
    try {
        if (sessionId !== null || isRecording()) await stopMeasurement();
        plan = await window.store.startPlan(kind);
    } catch (err) {
        alert(`Could not start the session: ${err.message}`);
        return;
    }
    renderPlan();
    setView('measure');
    startPlanTimer();
    await startMeasurement();
}

// Ends the active plan (scheduled end or early) and shows its results.
async function finishPlan() {
    if (!plan || finishingPlan) return;
    finishingPlan = true;
    clearInterval(planTimer);
    planTimer = null;
    try {
        if (sessionId !== null || isRecording()) await stopMeasurement();
        const ended = await window.store.endPlan(plan.id);
        plan = null;
        renderPlan();
        refreshResults();
        showResults(await window.store.planReport(ended.id));
    } catch (err) {
        alert(`Error while ending the session: ${err.message}`);
    } finally {
        finishingPlan = false;
        window.appShell.showWindow();
    }
}

// Finished sessions: latest on Home, all on the Results page -------------------
let resultsAll = [];        // finished sessions, most recent first
let resultFilter = 'all';   // plan kind shown on the Results page

const average = (list) => {
    const scores = list.map((r) => r.score).filter((s) => s != null);
    return scores.length ? Math.round(scores.reduce((a, s) => a + s, 0) / scores.length) : null;
};

const shortDate = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// avg: compare the score with it (lower stress is better).
function resultItem(r, avg) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'result-item';
    const score = document.createElement('div');
    score.className = 'result-score';
    score.textContent = r.score ?? '—';
    if (r.level) score.style.setProperty('--level', r.level.color);
    const text = document.createElement('div');
    text.className = 'result-text';
    const title = document.createElement('div');
    title.className = 'result-title';
    title.textContent = `${r.title} · ${r.label}`;
    const meta = document.createElement('div');
    meta.className = 'result-meta';
    meta.textContent = `${formatDateTime(r.from)} → ${formatDateTime(r.to)} · ${formatMinutes(r.minutes)} measured` +
        (r.level ? ` · ${r.level.label.toLowerCase()} pace` : '');
    text.append(title, meta);
    btn.append(score, text);
    if (avg != null && r.score != null) {
        const diff = r.score - avg;
        const delta = document.createElement('span');
        delta.className = `result-delta ${diff < 0 ? 'is-better' : diff > 0 ? 'is-worse' : ''}`;
        delta.textContent = diff < 0 ? `↓ ${-diff} below average` : diff > 0 ? `↑ ${diff} above average` : 'on average';
        btn.append(delta);
    }
    const arrow = document.createElement('span');
    arrow.className = 'result-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '›';
    btn.append(arrow);
    btn.addEventListener('click', () => openResult(r.id));
    li.append(btn);
    return li;
}

async function openResult(id) {
    try { showResults(await window.store.planReport(id)); } catch (err) { alert(err.message); }
}

function emptyItem(text) {
    const li = document.createElement('li');
    li.className = 'result-empty';
    li.textContent = text;
    return li;
}

function renderResults() {
    const list = resultFilter === 'all' ? resultsAll : resultsAll.filter((r) => r.kind === resultFilter);
    const avg = average(list);
    const name = resultFilter === 'all' ? '' : ` ${PLANS[resultFilter].title}`;
    pl.all.replaceChildren(...(list.length ? list.map((r) => resultItem(r, list.length > 1 ? avg : null)) : [emptyItem('No finished sessions.')]));

    const points = [...list].reverse().map((r) => ({
        x: r.to,
        y: r.score,
        id: r.id,
        color: r.level?.color,
        tip: [r.score == null ? 'No score' : `${r.score} · ${r.level.label.toLowerCase()} pace`, `${r.title} · ${formatDateTime(r.to)}`],
    }));
    const scored = points.filter((p) => p.y != null);
    lineChart($('results-chart'), points, {
        height: 180,
        yDomain: [0, 100],
        yTicks: true,
        dots: true,
        reference: scored.length > 1 ? { y: avg, label: `${name ? name.trim() + ' average' : 'Average'} ${avg}` } : null,
        xLabels: scored.length ? [
            { x: scored[0].x, label: shortDate(scored[0].x), anchor: scored.length > 1 ? 'start' : 'middle' },
            ...(scored.length > 1 ? [{ x: scored.at(-1).x, label: shortDate(scored.at(-1).x), anchor: 'end' }] : []),
        ] : [],
        empty: 'No session with a score to show.',
        title: `Pace of the${name} sessions`,
        onPick: (p) => openResult(p.id),
    });

    for (const chip of $('result-filters').children) chip.setAttribute('aria-pressed', String(chip.dataset.kind === resultFilter));
}

function buildResultFilters() {
    const kinds = Object.entries(PLANS).filter(([kind, cfg]) => !cfg.hidden || resultsAll.some((r) => r.kind === kind));
    $('result-filters').replaceChildren(...[['all', { title: 'All' }], ...kinds].map(([kind, cfg]) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'filter-chip';
        chip.dataset.kind = kind;
        chip.textContent = cfg.title;
        chip.addEventListener('click', () => {
            resultFilter = kind;
            renderResults();
        });
        return chip;
    }));
}

async function refreshResults() {
    try {
        resultsAll = await window.store.planHistory(200);
    } catch (err) {
        console.error('[results] load failed:', err);
        resultsAll = [];
    }
    const avg = average(resultsAll);
    pl.recent.replaceChildren(...(resultsAll.length
        ? resultsAll.slice(0, RECENT_RESULTS).map((r) => resultItem(r, resultsAll.length > 1 ? avg : null))
        : [emptyItem('No finished sessions yet: results will appear here.')]));
    pl.seeAll.hidden = resultsAll.length <= RECENT_RESULTS;
    buildResultFilters();
    renderResults();
}

// CSV: comma-separated, BOM so Excel reads it as UTF-8.
function exportResults() {
    const list = resultFilter === 'all' ? resultsAll : resultsAll.filter((r) => r.kind === resultFilter);
    const avg = average(list);
    const cell = (v) => {
        const s = v == null ? '' : String(v);
        return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [['Plan', 'Duration', 'Start', 'End', 'Minutes measured', 'Pace score', 'Level', 'Difference from average']];
    for (const r of list) {
        rows.push([r.title, r.label, formatDateTime(r.from), formatDateTime(r.to), r.minutes, r.score,
            r.level?.label, r.score != null && avg != null ? r.score - avg : null]);
    }
    const csv = '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `results-${localDayOf(Date.now())}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
$('btn-export').addEventListener('click', exportResults);

// Results popup ---------------------------------------------------------------
function fillBars(bars, components) {
    for (const [key, el] of Object.entries(bars)) {
        const v = components?.[key];
        el.style.width = v == null ? '0' : `${Math.round(v * 100)}%`;
        el.style.background = v == null ? '' : barColor(v);
        el.parentElement.title = v == null ? 'Not measured' : `${Math.round(v * 100)} / 100`;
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
    if (!r) return;
    const s = r.summary, d = s.details, p = r.plan;
    res.title.textContent = `${p.title} · ${p.label}${p.ended_at == null ? ' (partial)' : ''}`;
    res.period.textContent = `From ${formatDateTime(p.from)} to ${formatDateTime(p.to)} · ${formatMinutes(s.minutes)} measured`;
    if (s.score != null) {
        res.score.textContent = s.score;
        res.score.style.setProperty('--level', s.level.color);
        res.level.textContent = `Pace: ${s.level.label}`;
    } else {
        res.score.textContent = '—';
        res.score.style.setProperty('--level', '');
        res.level.textContent = `Not enough data: at least ${STRESS_CONFIG.score.minMinutes} measured minutes are needed.`;
    }
    res.stats.textContent = s.minutes
        ? `${d.stressedMinutes} busy min · ${d.breaks} breaks · longest stretch ${d.longestStretch} min · ` +
          `heartbeat ${fmt(d.pulseRate)} bpm · breathing ${fmt(d.breathingRate)}/min`
        : '';
    fillBars(res.bars, s.components);

    res.timelineLabel.textContent = r.timelineKind === 'load'
        ? `Your pace (heartbeat and breathing) every ${r.timelineUnit}`
        : 'Your pace day by day';
    const every = Math.ceil(r.timeline.length / 12); // keep labels readable
    res.timeline.replaceChildren(...r.timeline.map((b, i) => {
        const col = document.createElement('div');
        col.className = 'res-col';
        const bar = document.createElement('div');
        bar.className = 'res-col-bar';
        bar.style.height = b.value == null ? '2px' : `${Math.max(4, b.value)}%`;
        if (b.value != null) bar.style.background = levelColor(b.value);
        col.title = `${b.label}: ${b.value == null ? 'no data' : b.value + '/100'} (${formatMinutes(b.minutes)})`;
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
        res.burnout.textContent = b.phase ? `${b.label} — ${b.reason}` : `${b.label}. ${b.reason}`;
        res.burnout.style.setProperty('--level', b.color || '');
    }
    res.tipsSection.hidden = !r.tips.length;
    fillList(res.tips, r.tips);
    res.note.textContent = (r.calibrating
        ? 'Still learning your usual rhythm: with little data from previous days, values are compared with general averages. '
        : '') + 'A guide to your habits at the computer, not a measure of your health.';
    pl.results.hidden = false;
}

async function initPlans() {
    buildPlanCards();
    try {
        plan = await window.store.activePlan();
    } catch (err) {
        console.error('[plans] load failed:', err);
        plan = null;
    }
    if (plan?.ends_at != null && Date.now() >= plan.ends_at) {
        // Ended while the app was closed: show its results.
        await finishPlan();
    } else {
        renderPlan();
        if (plan) startPlanTimer();
    }
    refreshResults();
}

els.btnStart.addEventListener('click', () => {
    // Monitoring always belongs to a plan: without one, choose it on Home.
    if (!plan) setView('home');
    else startMeasurement();
});
els.btnStop.addEventListener('click', () => (DEMO && plan ? finishPlan() : stopMeasurement()));
els.btnReset.addEventListener('click', resetSession);

const confirmEnd = () => {
    if (confirm('End the session and see the results?')) finishPlan();
};
pl.barEnd.addEventListener('click', confirmEnd);
pl.openEnd.addEventListener('click', confirmEnd);
pl.barPartial.addEventListener('click', async () => {
    try { showResults(await window.store.planReport(plan?.id)); } catch (err) { alert(err.message); }
});
pl.openGo.addEventListener('click', () => plan && openPlan(plan.kind));
pl.newSession.addEventListener('click', () => setView('home'));
pl.seeAll.addEventListener('click', () => setView('results'));
res.btnClose.addEventListener('click', () => { pl.results.hidden = true; });
res.btnNew.addEventListener('click', () => {
    pl.results.hidden = true;
    setView('home');
});

// While recording, the window can shrink to the heart badge in the top bar.
btnTray.addEventListener('click', () => window.appShell.hideToTray());

menu.addEventListener('click', (e) => {
    const item = e.target.closest('.menu-item');
    if (item) setView(item.dataset.view);
});

async function init() {
    if (!API_KEY) showError({ kind: 'missingKey' });
    try {
        consent = await window.consent.get();
    } catch (err) {
        console.error('[consent] load failed, camera stays off:', err);
    }
    renderDataSettings();
    refreshHistory();
    await initPlans();
    // First launch, or consent not given: ask before anything else.
    requireConsent();
}
init();

// Tray menu → "Stop monitoring".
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
