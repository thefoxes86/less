// coach-ui.js
//
// Renderer side of the live coach (logic in coach.js, numbers in
// coach.config.js). Bundled into dist/renderer.bundle.js with renderer.js.
//
//   - "Right now" card on Measure: tension level, time on screen, blinks.
//   - Reminders: a system notification when the window is in the background,
//     then the dialog with the exercise (paced breathing, 20-20-20, break).
//   - The heart in the top bar, redrawn in the color of the tension level and
//     beating at your heart rate.
//   - Reminder switches in "What to measure", kept in localStorage.

'use strict';

const { Coach, breathingPlan } = require('./coach.js');
const CONFIG = require('./coach.config.js');
const { EmotionClassifier } = require('./emotion-classifier.js');

// Demo mode (LESS_DEMO=1, passed by main.js in the query string): every
// suggestion tile is shown as soon as a measurement runs, so the exercises can
// be shown on cue (demo video, judges). Reminders and their thresholds are
// unchanged.
const DEMO = new URLSearchParams(window.location.search).get('demo') === '1';
if (DEMO) console.log('[coach] demo mode: all suggestions are shown while measuring');

const PREFS_KEY = 'less.coach';
const DEFAULT_PREFS = { breathing: true, eyes: true, breaks: true, pulse: CONFIG.tray.pulse };

const COPY = {
    breathing: {
        title: 'A minute to breathe?',
        body: 'Your breathing and heart have been running faster than usual for a few minutes. A minute of slow breathing is a nice way to pause.',
        go: 'Start',
        later: 'Not now',
    },
    eyes: {
        title: 'Rest your eyes',
        body: `You have been blinking less than usual for a while: it happens to everyone in front of a screen. Look at something about 6 metres away for ${CONFIG.eyes.lookAwaySeconds} seconds.`,
        go: 'Start',
        later: 'Not now',
    },
    break: {
        title: 'Time for a real break',
        body: '', // filled in with the time on screen
        go: 'Take a break',
        later: `In ${CONFIG.breaks.repeatMinutes} min`,
    },
    stretch: {
        title: 'Neck and shoulders',
        body: 'Four slow moves, 15 seconds each, for a break from sitting still at the desk. Move gently, and stop if it feels uncomfortable.',
        go: 'Start',
        later: 'Not now',
    },
    wrists: {
        title: 'Hands and wrists',
        body: 'Four short moves, 10 seconds each, for hands that have been typing and holding the mouse.',
        go: 'Start',
        later: 'Not now',
    },
    posture: {
        title: 'Posture check',
        body: 'Thirty seconds to go through how you are sitting, one step at a time.',
        go: 'Start',
        later: 'Not now',
    },
    water: {
        title: 'Drink some water',
        body: 'It is easy to forget when you are busy. Keep a glass on the desk and have some water now.',
        go: 'Done',
        later: 'Not now',
    },
};

// Guided routines: one step at a time, with a countdown in the circle.
const ROUTINES = {
    stretch: {
        done: 'Shoulders down, jaw loose: notice the difference.',
        steps: [
            { cue: 'Shoulder rolls', text: 'Roll your shoulders backwards, slowly, in wide circles.', seconds: 15 },
            { cue: 'Right', text: 'Tilt your head towards your right shoulder. Keep the left shoulder down.', seconds: 15 },
            { cue: 'Left', text: 'Now towards the left shoulder. Breathe out as you go.', seconds: 15 },
            { cue: 'Chin in', text: 'Pull your chin straight back, as if making a double chin. Hold.', seconds: 15 },
        ],
    },
    wrists: {
        done: 'Hands ready. Repeat it every hour or so of typing.',
        steps: [
            { cue: 'Fists', text: 'Make a fist, then spread your fingers wide. Repeat slowly.', seconds: 10 },
            { cue: 'Circles', text: 'Turn your wrists in slow circles, both directions.', seconds: 10 },
            { cue: 'Pull back', text: 'Arm straight, palm out: gently pull the fingers back with the other hand. Switch halfway.', seconds: 10 },
            { cue: 'Shake', text: 'Let your arms hang and shake your hands loose.', seconds: 10 },
        ],
    },
    posture: {
        done: 'Good. Check again whenever you notice yourself leaning in.',
        steps: [
            { cue: 'Feet', text: 'Both feet flat on the floor, knees at about hip height.', seconds: 6 },
            { cue: 'Back', text: 'Sit back: your lower back against the chair.', seconds: 6 },
            { cue: 'Shoulders', text: 'Let your shoulders drop and relax your arms.', seconds: 6 },
            { cue: 'Screen', text: 'Top of the screen at eye level, about an arm\'s length away.', seconds: 6 },
            { cue: 'Breathe', text: 'One slow breath, from the belly.', seconds: 6 },
        ],
    },
};

function loadPrefs() {
    try {
        return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
    } catch {
        return { ...DEFAULT_PREFS };
    }
}

function formatMinutes(ms) {
    const min = Math.floor(ms / 60_000);
    const h = Math.floor(min / 60);
    return h ? `${h} h ${min % 60} min` : `${min} min`;
}

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const round = (v) => (v == null ? '—' : String(Math.round(v)));

// --- Heart in the top bar ----------------------------------------------------
const TRAY_SIZE = 32;
const QUALITY_DOT = { good: '#43b05c', warn: '#f5a623', bad: '#e5484d' };

function cssColor(nameOrValue) {
    if (!nameOrValue.startsWith('--')) return nameOrValue;
    return getComputedStyle(document.documentElement).getPropertyValue(nameOrValue).trim() || CONFIG.tray.unknownColor;
}

function drawHeart(ctx, cx, cy, size) {
    // Heart of width/height `size` centred on (cx, cy).
    const s = size / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy + s * 0.9);
    ctx.bezierCurveTo(cx - s * 1.1, cy + s * 0.05, cx - s * 1.0, cy - s * 0.95, cx, cy - s * 0.4);
    ctx.bezierCurveTo(cx + s * 1.0, cy - s * 0.95, cx + s * 1.1, cy + s * 0.05, cx, cy + s * 0.9);
    ctx.closePath();
    ctx.fill();
}

const iconCache = new Map();
function trayIcon(color, quality, big) {
    const key = `${color}|${quality}|${big}`;
    if (iconCache.has(key)) return iconCache.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TRAY_SIZE;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    drawHeart(ctx, TRAY_SIZE * 0.44, TRAY_SIZE * 0.44, TRAY_SIZE * (big ? 0.84 : 0.7));
    if (QUALITY_DOT[quality]) {
        ctx.beginPath();
        ctx.arc(TRAY_SIZE * 0.76, TRAY_SIZE * 0.76, TRAY_SIZE * 0.2, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(TRAY_SIZE * 0.76, TRAY_SIZE * 0.76, TRAY_SIZE * 0.15, 0, Math.PI * 2);
        ctx.fillStyle = QUALITY_DOT[quality];
        ctx.fill();
    }
    const url = canvas.toDataURL('image/png');
    iconCache.set(key, url);
    return url;
}

// --- The coach -----------------------------------------------------------------
function createCoachUI({ ValidationCode }) {
    const $ = (id) => document.getElementById(id);
    const ui = {
        card: $('coach-card'),
        level: $('coach-level'),
        meter: $('coach-meter-fill'),
        screen: $('coach-screen'),
        blink: $('coach-blink'),
        breath: $('coach-breath'),
        message: $('coach-message'),
        suggestCard: $('suggest-card'),
        suggestions: document.querySelectorAll('[data-suggest]'),
        overlay: $('coach-overlay'),
        visual: $('coach-visual'),
        circle: $('coach-circle'),
        cue: $('coach-cue'),
        title: $('coach-title'),
        text: $('coach-text'),
        live: $('coach-live'),
        later: $('coach-later'),
        go: $('coach-go'),
    };

    const coach = new Coach();
    const classifier = new EmotionClassifier({ windowSeconds: CONFIG.windowSeconds });
    const prefs = loadPrefs();
    for (const kind of ['breathing', 'eyes', 'breaks']) coach.setEnabled(kind, prefs[kind]);

    let tickTimer = null;
    let beatTimer = null;
    let status = coach.status(Date.now());
    let quality = null;
    let latest = { breath: null, pulse: null }; // last raw samples
    let dialog = null;  // { kind, stage, ... } while the overlay is open
    let startedAt = 0;  // Date.now() of Start
    const snoozed = {};       // kind → Date.now() until which it stays hidden
    const lastDone = {};      // kind → Date.now() it was last done
    let postureSamples = [];  // { t, bad }

    const PRESENCE = {
        [ValidationCode.kNoFaceFound]: 'away',
        [ValidationCode.kOk]: 'present',
        [ValidationCode.kFaceNotCentered]: 'present',
        [ValidationCode.kFaceSizeOutOfRange]: 'present',
        [ValidationCode.kFaceTooClose]: 'present',
        [ValidationCode.kFaceTooFar]: 'present',
        [ValidationCode.kFaceTooHigh]: 'present',
        [ValidationCode.kFaceTooLow]: 'present',
        [ValidationCode.kFaceNotForward]: 'present',
        [ValidationCode.kMultipleFacesFound]: 'present',
        [ValidationCode.kExcessiveMotion]: 'present',
    };

    const POSTURE_BAD = new Set([
        ValidationCode.kFaceTooClose,
        ValidationCode.kFaceTooLow,
        ValidationCode.kFaceNotCentered,
        ValidationCode.kFaceNotForward,
    ]);

    // --- Suggestions: shown only when the state calls for them ------------------------
    const SC = CONFIG.suggestions;
    const sinceMs = (kind, from) => Date.now() - Math.max(from, lastDone[kind] || 0);

    // Why each tile is needed right now, or null.
    function suggestionReason(kind) {
        const s = status;
        const now = Date.now();
        switch (kind) {
            case 'breathing':
                return s.strain != null && s.strain >= CONFIG.breathing.enter
                    ? `${s.level?.label || 'Busy'} pace` : null;
            case 'eyes':
                return s.blinkRate != null && s.blinkRate <= CONFIG.eyes.lowBlinkRate
                    ? `${Math.round(s.blinkRate)} blinks/min` : null;
            case 'posture': {
                const recent = postureSamples.filter((p) => now - p.t <= SC.postureWindowSeconds * 1000);
                if (recent.length < 10) return null;
                const share = recent.filter((p) => p.bad).length / recent.length;
                return share >= SC.postureShare ? 'Leaning in or slouching' : null;
            }
            case 'stretch':
                return s.onScreenMs >= SC.stretchMinutes * 60_000 && sinceMs(kind, 0) >= SC.stretchMinutes * 60_000
                    ? `${formatMinutes(s.onScreenMs)} at the desk` : null;
            case 'wrists':
                return s.onScreenMs >= SC.wristsMinutes * 60_000 && sinceMs(kind, 0) >= SC.wristsMinutes * 60_000
                    ? `${formatMinutes(s.onScreenMs)} of typing` : null;
            case 'water':
                return sinceMs(kind, startedAt) >= SC.waterMinutes * 60_000
                    ? `Nothing in ${formatMinutes(sinceMs(kind, startedAt))}` : null;
            case 'break':
                return s.onScreenMs >= CONFIG.breaks.continuousMinutes * 60_000
                    ? `${formatMinutes(s.onScreenMs)} without a break` : null;
            default:
                return null;
        }
    }

    function renderSuggestions() {
        const now = Date.now();
        let any = false;
        for (const tile of ui.suggestions) {
            const kind = tile.dataset.suggest;
            const sub = tile.querySelector('.suggest-sub');
            if (sub.dataset.default === undefined) sub.dataset.default = sub.textContent;
            const reason = !status.running ? null
                : DEMO ? (suggestionReason(kind) || sub.dataset.default)
                : !(snoozed[kind] > now) ? suggestionReason(kind) : null;
            tile.hidden = !reason;
            if (reason) {
                any = true;
                sub.textContent = reason;
            }
        }
        ui.suggestCard.hidden = !any;
    }

    function snooze(kind) {
        snoozed[kind] = Date.now() + SC.snoozeMinutes * 60_000;
        renderSuggestions();
    }

    function markDone(kind) {
        lastDone[kind] = Date.now();
        snooze(kind);
    }

    // --- Settings switches --------------------------------------------------
    for (const [key, id] of [['breathing', 'coach-pref-breathing'], ['eyes', 'coach-pref-eyes'], ['breaks', 'coach-pref-breaks'], ['pulse', 'coach-pref-pulse']]) {
        const input = $(id);
        if (!input) continue;
        input.checked = !!prefs[key];
        input.addEventListener('change', () => {
            prefs[key] = input.checked;
            try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
            if (key === 'pulse') restartBeat();
            else coach.setEnabled(key, input.checked);
        });
    }

    // --- Live card ----------------------------------------------------------------
    function render() {
        const s = status;
        const lvl = s.level;
        ui.level.textContent = !s.running ? 'Not measuring' : lvl ? lvl.label : 'Reading your signals…';
        ui.card.style.setProperty('--level', lvl ? `var(${lvl.color})` : '');
        ui.meter.style.width = s.strain == null ? '0' : `${Math.round(Math.max(0.03, s.strain) * 100)}%`;
        ui.screen.textContent = !s.running ? '—' : s.onBreak ? 'On a break' : formatMinutes(s.onScreenMs);
        ui.blink.textContent = round(s.blinkRate);
        ui.breath.textContent = round(s.breathingRate);
    }

    function setMessage(text) {
        ui.message.textContent = text;
    }

    // --- Heart in the top bar -------------------------------------------------------
    function heartColor() {
        return cssColor(status.level ? status.level.color : CONFIG.tray.unknownColor);
    }

    let lastIcon = null;
    function sendIcon(big) {
        const url = trayIcon(heartColor(), quality, big);
        if (url === lastIcon) return;
        lastIcon = url;
        window.appShell.setTrayIcon(url);
    }

    function beat() {
        clearTimeout(beatTimer);
        beatTimer = null;
        if (!status.running) return;
        const bpm = latest.pulse ?? status.pulseRate;
        if (!prefs.pulse || !bpm) {
            sendIcon(false);
            // No heart rate yet: look again in a while.
            beatTimer = setTimeout(beat, 2000);
            return;
        }
        sendIcon(true);
        setTimeout(() => status.running && sendIcon(false), CONFIG.tray.beatMs);
        beatTimer = setTimeout(beat, 60_000 / Math.min(180, Math.max(40, bpm)));
    }

    function restartBeat() {
        clearTimeout(beatTimer);
        beatTimer = null;
        if (status.running) beat();
    }

    function sendTrayStatus() {
        const s = status;
        if (!s.running) return;
        const parts = [s.level ? s.level.label : 'Reading your signals'];
        if (s.pulseRate != null) parts.push(`${Math.round(s.pulseRate)} bpm`);
        if (s.breathingRate != null) parts.push(`${Math.round(s.breathingRate)} breaths/min`);
        window.appShell.setTrayStatus(parts.join(' · '));
    }

    // --- Tick ------------------------------------------------------------------------
    function tick() {
        const now = Date.now();
        const { events, status: next } = coach.tick(classifier.snapshot(), now);
        status = next;
        for (const ev of events) {
            if (ev.type === 'level') {
                if (!prefs.pulse) sendIcon(false);
            } else if (ev.type === 'breakTaken') {
                setMessage(`Welcome back: a ${ev.minutes}-minute break, counted. The time on screen starts again.`);
            } else if (ev.type === 'nudge') {
                remind(ev.kind);
            }
        }
        render();
        renderSuggestions();
        sendTrayStatus();
        if (dialog?.kind === 'breathing' && dialog.stage === 'run') {
            if (latest.breath != null) dialog.breaths.push({ t: now, v: latest.breath });
            if (latest.pulse != null) dialog.pulses.push({ t: now, v: latest.pulse });
        }
    }

    // --- Reminders -------------------------------------------------------------------
    function copyFor(kind) {
        const c = { ...COPY[kind] };
        if (kind === 'break' && !status.running) {
            c.body = 'Stand up, stretch, drink some water, look out of the window. A few minutes away from the screen do more than you think.';
        } else if (kind === 'break') {
            c.body = `You have been in front of the screen for ${formatMinutes(status.onScreenMs)} without a break. ` +
                'Stand up, stretch, drink some water, look out of the window. ' +
                `LESS counts it as a break once you have been away for ${CONFIG.breaks.awayMinutes} minutes.`;
        }
        return c;
    }

    function remind(kind) {
        const c = copyFor(kind);
        setMessage(`Suggested: ${c.title.toLowerCase().replace(/\?$/, '')}.`);
        window.appShell.nudge(kind, c.title, c.body.split('. ')[0] + '.');
    }

    // --- Dialog ----------------------------------------------------------------------
    function openOffer(kind) {
        if (!COPY[kind]) return;
        if (dialog?.stage === 'run') return; // don't interrupt an exercise
        stopDialogTimers();
        const c = copyFor(kind);
        dialog = { kind, stage: 'offer' };
        coach.setBusy(true);
        ui.overlay.dataset.kind = kind;
        ui.overlay.dataset.stage = 'offer';
        ui.visual.hidden = true;
        ui.title.textContent = c.title;
        ui.text.textContent = c.body;
        ui.live.textContent = '';
        ui.later.hidden = false;
        ui.later.textContent = c.later;
        ui.go.textContent = c.go;
        ui.overlay.hidden = false;
        ui.go.focus();
    }

    function closeDialog() {
        stopDialogTimers();
        dialog = null;
        coach.setBusy(false);
        ui.overlay.hidden = true;
        ui.circle.style.transform = '';
    }

    function stopDialogTimers() {
        if (dialog?.raf) cancelAnimationFrame(dialog.raf);
        if (dialog?.timer) clearInterval(dialog.timer);
    }

    function startBreathing() {
        const startBreath = status.breathingRate ?? latest.breath;
        const startPulse = status.pulseRate ?? latest.pulse;
        const plan = breathingPlan(startBreath);
        dialog = { kind: 'breathing', stage: 'run', plan, startBreath, startPulse, breaths: [], pulses: [], t0: performance.now() };
        ui.overlay.dataset.stage = 'run';
        ui.visual.hidden = false;
        ui.title.textContent = 'Breathe with the circle';
        ui.text.textContent = `It starts at your pace (${Math.round(plan.startRate)} breaths a minute) and slows down to ${plan.targetRate}. Breathe in as it grows, out as it shrinks.`;
        ui.later.hidden = true;
        ui.go.textContent = 'Stop';
        let lastCue = null;
        const frame = () => {
            const t = (performance.now() - dialog.t0) / 1000;
            const p = plan.at(t);
            ui.circle.style.transform = `scale(${(0.45 + 0.55 * p.size).toFixed(3)})`;
            const cue = p.inhale ? 'Breathe in' : 'Breathe out';
            if (cue !== lastCue) { ui.cue.textContent = cue; lastCue = cue; }
            const left = Math.max(0, Math.ceil(plan.duration - t));
            ui.live.textContent = (latest.breath != null ? `Your breathing now: ${Math.round(latest.breath)} /min · ` : '') +
                `pace ${p.rate.toFixed(1)} /min · ${left} s`;
            if (p.done) return finishBreathing();
            dialog.raf = requestAnimationFrame(frame);
        };
        dialog.raf = requestAnimationFrame(frame);
    }

    function finishBreathing() {
        const d = dialog;
        stopDialogTimers();
        // End values: the last 20 seconds of the exercise.
        const cutoff = Date.now() - 20_000;
        const endBreath = mean(d.breaths.filter((x) => x.t >= cutoff).map((x) => x.v)) ?? latest.breath;
        const endPulse = mean(d.pulses.filter((x) => x.t >= cutoff).map((x) => x.v)) ?? latest.pulse;
        const lines = [];
        if (d.startBreath != null && endBreath != null) lines.push(`Breathing ${Math.round(d.startBreath)} → ${Math.round(endBreath)} /min`);
        if (d.startPulse != null && endPulse != null) lines.push(`heartbeat ${Math.round(d.startPulse)} → ${Math.round(endPulse)} bpm`);
        dialog = { kind: 'breathing', stage: 'done' };
        ui.overlay.dataset.stage = 'done';
        ui.visual.hidden = true;
        ui.title.textContent = 'Well done';
        ui.text.textContent = lines.length
            ? lines.join(' · ') + '.'
            : 'Start a measurement to see how your breathing changes during the exercise.';
        ui.live.textContent = 'Slow breathing is a quick way to unwind between tasks.';
        ui.go.textContent = 'Close';
        setMessage('Breathing break done.');
        markDone('breathing');
        ui.go.focus();
    }

    function startEyes() {
        let left = CONFIG.eyes.lookAwaySeconds;
        dialog = { kind: 'eyes', stage: 'run' };
        ui.overlay.dataset.stage = 'run';
        ui.visual.hidden = false;
        ui.circle.style.transform = 'scale(1)';
        ui.title.textContent = 'Look far away';
        ui.text.textContent = 'Find something about 6 metres away (a window, the end of the room) and look at it. Blink slowly a few times.';
        ui.later.hidden = true;
        ui.go.textContent = 'Stop';
        const render = () => {
            ui.cue.textContent = `${left}`;
            ui.live.textContent = status.blinkRate != null ? `Blinks now: ${Math.round(status.blinkRate)} /min` : '';
        };
        render();
        dialog.timer = setInterval(() => {
            left -= 1;
            if (left > 0) return render();
            stopDialogTimers();
            dialog = { kind: 'eyes', stage: 'done' };
            ui.overlay.dataset.stage = 'done';
            ui.visual.hidden = true;
            ui.title.textContent = 'Done';
            ui.text.textContent = 'Every 20 minutes, look 20 feet (6 metres) away for 20 seconds: the 20-20-20 rule.';
            ui.live.textContent = '';
            ui.go.textContent = 'Close';
            setMessage('Eye break done.');
            markDone('eyes');
        }, 1000);
    }

    function startRoutine(kind) {
        const r = ROUTINES[kind];
        let i = 0;
        let left = r.steps[0].seconds;
        dialog = { kind, stage: 'run' };
        ui.overlay.dataset.stage = 'run';
        ui.visual.hidden = false;
        ui.circle.style.transform = 'scale(1)';
        ui.later.hidden = true;
        ui.go.textContent = 'Stop';
        const render = () => {
            const step = r.steps[i];
            ui.title.textContent = step.cue;
            ui.text.textContent = step.text;
            ui.cue.textContent = `${left}`;
            ui.live.textContent = `Step ${i + 1} of ${r.steps.length}`;
        };
        render();
        dialog.timer = setInterval(() => {
            left -= 1;
            if (left > 0) return render();
            i += 1;
            if (i < r.steps.length) {
                left = r.steps[i].seconds;
                return render();
            }
            stopDialogTimers();
            dialog = { kind, stage: 'done' };
            ui.overlay.dataset.stage = 'done';
            ui.visual.hidden = true;
            ui.title.textContent = 'Done';
            ui.text.textContent = r.done;
            ui.live.textContent = '';
            ui.go.textContent = 'Close';
            setMessage(`${COPY[kind].title} done.`);
            markDone(kind);
            ui.go.focus();
        }, 1000);
    }

    ui.go.addEventListener('click', () => {
        if (!dialog) return;
        if (dialog.stage !== 'offer') return closeDialog();
        if (dialog.kind === 'breathing') return startBreathing();
        if (dialog.kind === 'eyes') return startEyes();
        if (ROUTINES[dialog.kind]) return startRoutine(dialog.kind);
        if (dialog.kind === 'water') {
            closeDialog();
            markDone('water');
            return setMessage('Water: done. Keep a glass on the desk.');
        }
        // Break: close and step away; the window goes back to the top bar.
        closeDialog();
        markDone('break');
        setMessage('Enjoy the break: LESS counts it while you are away.');
        if (status.running) window.appShell.hideToTray();
    });
    ui.later.addEventListener('click', () => {
        if (dialog?.stage === 'offer') snooze(dialog.kind);
        closeDialog();
    });
    ui.overlay.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeDialog();
    });
    for (const tile of ui.suggestions) {
        tile.addEventListener('click', () => openOffer(tile.dataset.suggest));
    }
    window.appShell.onNudgeOpen(openOffer);

    // --- Hooks for renderer.js ----------------------------------------------------------
    return {
        setBaseline(b) { coach.setBaseline(b); },

        start() {
            classifier.reset();
            latest = { breath: null, pulse: null };
            quality = null;
            lastIcon = null;
            coach.start(Date.now());
            startedAt = Date.now();
            postureSamples = [];
            for (const k of Object.keys(snoozed)) delete snoozed[k];
            status = coach.status(Date.now());
            clearInterval(tickTimer);
            tickTimer = setInterval(tick, CONFIG.tickMs);
            setMessage('LESS will suggest a short break when your signals ask for one.');
            render();
            restartBeat();
        },

        stop() {
            clearInterval(tickTimer);
            tickTimer = null;
            clearTimeout(beatTimer);
            beatTimer = null;
            coach.stop();
            status = coach.status(Date.now());
            if (dialog?.stage === 'offer') closeDialog();
            setMessage('Start a measurement to get reminders.');
            render();
            renderSuggestions();
        },

        metrics(decoded) {
            classifier.add(decoded);
            const last = (arr) => (arr && arr.length ? arr[arr.length - 1].value : null);
            const br = last(decoded.breathing?.rate);
            const pr = last(decoded.cardio?.pulseRate);
            if (br != null) latest.breath = br;
            if (pr != null) latest.pulse = pr;
        },

        validation(code) {
            const now = Date.now();
            coach.presence(PRESENCE[code] || null, now);
            if (PRESENCE[code] === 'present') {
                postureSamples.push({ t: now, bad: POSTURE_BAD.has(code) });
                const cutoff = now - SC.postureWindowSeconds * 1000;
                if (postureSamples.length > 500 || postureSamples[0].t < cutoff) {
                    postureSamples = postureSamples.filter((p) => p.t >= cutoff);
                }
            }
        },

        // Camera signal quality (renderer.js) → dot on the heart.
        setQuality(level) {
            quality = level;
            if (status.running) sendIcon(false);
        },
    };
}

module.exports = { createCoachUI };
