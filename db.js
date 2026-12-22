// db.js — main process only.
//
// Local SQLite store for the monitoring history, using the SQLite built into
// Electron's Node (node:sqlite), so there's nothing to install or rebuild.
// The file lives in the app's userData folder (heartbeat.db), but only if the
// user chose to keep the history (consent.js). Otherwise the same database is
// kept in memory: reports work, and everything is gone when the app closes.
//
// What is stored: one row per monitored MINUTE with averaged vitals and the
// dominant emotional state. No video frames, no images.
// Daily figures and the overall average are SQL views over those minutes, so
// every new session automatically adds to its day and to the overall mean.

'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { DatabaseSync } = require('node:sqlite');
const { buildReport, buildPlanReport } = require('./wellbeing.js');
const { PLANS } = require('./plans.config.js');

const SCHEMA_VERSION = 3;
const DB_FILE = 'heartbeat.db';

let db = null;
let stmts = null;
let persistent = false;   // true: heartbeat.db, false: memory only

// Folders the app used before it was renamed LESS (dev run, packaged build).
// The history found there is copied over once, so the rename loses nothing.
const OLD_APP_DIRS = ['smartspectra-electron-quickstart', 'SmartSpectra Quickstart'];

function adoptOldHistory(file) {
    if (fs.existsSync(file)) return;
    for (const dir of OLD_APP_DIRS) {
        const old = path.join(app.getPath('appData'), dir, DB_FILE);
        if (!fs.existsSync(old)) continue;
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            // The -wal file may hold the latest minutes: copy it with the db.
            for (const suffix of ['', '-wal', '-shm']) {
                if (fs.existsSync(old + suffix)) fs.copyFileSync(old + suffix, file + suffix);
            }
            console.log(`[db] history copied from ${old}`);
        } catch (err) {
            console.error('[db] could not copy the old history:', err);
        }
        return;
    }
}

const dbFile = () => path.join(app.getPath('userData'), DB_FILE);

// Every place the history can be, including the copies left by the old names.
const historyFiles = () => [
    dbFile(),
    ...OLD_APP_DIRS.map((dir) => path.join(app.getPath('appData'), dir, DB_FILE)),
];

// Switches between disk and memory. What was in memory is dropped.
function setPersistent(on) {
    if (persistent === !!on) return;
    close();
    persistent = !!on;
}

function hasSavedHistory() {
    return historyFiles().some((f) => fs.existsSync(f));
}

// Deletes every recorded minute, session and plan, on disk and in memory.
// The old copies go too, or adoptOldHistory would bring them back.
function deleteHistory() {
    close();
    for (const file of historyFiles()) {
        for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
    }
}

function open() {
    if (db) return db;
    if (persistent) {
        adoptOldHistory(dbFile());
        db = new DatabaseSync(dbFile());
    } else {
        db = new DatabaseSync(':memory:');
    }
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    migrate();
    prepare();
    return db;
}

function migrate() {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version >= SCHEMA_VERSION) return;
    db.exec(`
        CREATE TABLE IF NOT EXISTS sessions (
            id          INTEGER PRIMARY KEY,
            started_at  INTEGER NOT NULL,  -- epoch ms
            ended_at    INTEGER,           -- epoch ms, NULL while running / after a crash
            day         TEXT    NOT NULL   -- local date YYYY-MM-DD of started_at
        );

        CREATE TABLE IF NOT EXISTS minutes (
            id              INTEGER PRIMARY KEY,
            session_id      INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            ts              INTEGER NOT NULL,  -- epoch ms at the end of the minute
            day             TEXT    NOT NULL,  -- local date YYYY-MM-DD
            seconds         REAL    NOT NULL,  -- seconds of data actually covered
            pulse_rate      REAL,              -- bpm
            breathing_rate  REAL,              -- breaths/min
            hrv_rmssd       REAL,              -- ms
            hrv_sdnn        REAL,              -- ms
            stress_index    REAL,              -- Baevsky, unitless
            blink_rate      REAL,              -- blinks/min
            talking         REAL,              -- share 0–1
            emotion         TEXT,              -- id from emotions.config.js
            emotion_score   REAL               -- 0–1
        );
        CREATE INDEX IF NOT EXISTS minutes_day ON minutes(day);
        CREATE INDEX IF NOT EXISTS minutes_ts ON minutes(ts);

        -- Measurement plans chosen on the start screen (plans.config.js).
        CREATE TABLE IF NOT EXISTS plans (
            id          INTEGER PRIMARY KEY,
            kind        TEXT    NOT NULL,  -- hour | halfDay | day | week | continuous
            started_at  INTEGER NOT NULL,  -- epoch ms
            ends_at     INTEGER,           -- epoch ms, NULL for continuous
            ended_at    INTEGER            -- epoch ms when finished, NULL while active
        );
        CREATE INDEX IF NOT EXISTS minutes_session ON minutes(session_id);

        -- One row per day: everything recorded that day, all sessions summed.
        CREATE VIEW IF NOT EXISTS daily_summary AS
        SELECT
            day,
            COUNT(DISTINCT session_id)  AS sessions,
            COUNT(*)                    AS minutes,
            AVG(pulse_rate)             AS pulse_rate,
            AVG(breathing_rate)         AS breathing_rate,
            AVG(hrv_rmssd)              AS hrv_rmssd,
            AVG(hrv_sdnn)               AS hrv_sdnn,
            AVG(stress_index)           AS stress_index,
            AVG(blink_rate)             AS blink_rate,
            MIN(ts)                     AS first_ts,
            MAX(ts)                     AS last_ts
        FROM minutes
        GROUP BY day;

        -- Overall average across every recorded minute.
        CREATE VIEW IF NOT EXISTS overall_summary AS
        SELECT
            COUNT(DISTINCT day)         AS days,
            COUNT(DISTINCT session_id)  AS sessions,
            COUNT(*)                    AS minutes,
            AVG(pulse_rate)             AS pulse_rate,
            AVG(breathing_rate)         AS breathing_rate,
            AVG(hrv_rmssd)              AS hrv_rmssd,
            AVG(hrv_sdnn)               AS hrv_sdnn,
            AVG(stress_index)           AS stress_index,
            AVG(blink_rate)             AS blink_rate
        FROM minutes;

    `);
    // v1 → v2: music is no longer tracked; drop its columns from databases
    // created by v1 (a fresh v2 schema above never has them).
    const cols = db.prepare("SELECT name FROM pragma_table_info('minutes')").all().map((c) => c.name);
    for (const col of ['music_source', 'music_track_id', 'music_title', 'music_artist']) {
        if (cols.includes(col)) db.exec(`ALTER TABLE minutes DROP COLUMN ${col}`);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}

function prepare() {
    stmts = {
        startSession: db.prepare('INSERT INTO sessions (started_at, day) VALUES (?, ?)'),
        endSession:   db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL'),
        insertMinute: db.prepare(`
            INSERT INTO minutes (
                session_id, ts, day, seconds,
                pulse_rate, breathing_rate, hrv_rmssd, hrv_sdnn, stress_index,
                blink_rate, talking, emotion, emotion_score
            ) VALUES (
                $sessionId, $ts, $day, $seconds,
                $pulseRate, $breathingRate, $hrvRmssd, $hrvSdnn, $stressIndex,
                $blinkRate, $talking, $emotion, $emotionScore
            )`),
        startPlan:  db.prepare('INSERT INTO plans (kind, started_at, ends_at) VALUES (?, ?, ?)'),
        endPlan:    db.prepare('UPDATE plans SET ended_at = ? WHERE id = ? AND ended_at IS NULL'),
        activePlan: db.prepare('SELECT * FROM plans WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'),
        planById:   db.prepare('SELECT * FROM plans WHERE id = ?'),
        lastPlan:   db.prepare('SELECT * FROM plans WHERE ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1'),
        endedPlans: db.prepare('SELECT * FROM plans WHERE ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT ?'),
        allMinutes: db.prepare(`
            SELECT ts, day, seconds, pulse_rate, breathing_rate, hrv_rmssd, hrv_sdnn,
                   stress_index, blink_rate, talking, emotion
            FROM minutes ORDER BY ts`),
        daily:   db.prepare('SELECT * FROM daily_summary ORDER BY day DESC LIMIT ?'),
        day:     db.prepare('SELECT * FROM daily_summary WHERE day = ?'),
        overall: db.prepare('SELECT * FROM overall_summary'),
        dayEmotions: db.prepare(`
            SELECT emotion, COUNT(*) AS minutes FROM minutes
            WHERE day = ? AND emotion IS NOT NULL
            GROUP BY emotion ORDER BY minutes DESC`),
        allEmotions: db.prepare(`
            SELECT emotion, COUNT(*) AS minutes FROM minutes
            WHERE emotion IS NOT NULL
            GROUP BY emotion ORDER BY minutes DESC`),
    };
}

// Local calendar date, so "today" matches the user's clock.
function localDay(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function num(v) {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v, max = 300) {
    return v == null ? null : String(v).slice(0, max);
}

// --- API --------------------------------------------------------------------

function startSession() {
    open();
    const now = Date.now();
    const { lastInsertRowid } = stmts.startSession.run(now, localDay(now));
    return Number(lastInsertRowid);
}

function endSession(sessionId) {
    open();
    stmts.endSession.run(Date.now(), Number(sessionId));
}

function saveMinute(sessionId, m) {
    open();
    const ts = Date.now();
    stmts.insertMinute.run({
        sessionId:     Number(sessionId),
        ts,
        day:           localDay(ts),
        seconds:       num(m.seconds) ?? 0,
        pulseRate:     num(m.pulseRate),
        breathingRate: num(m.breathingRate),
        hrvRmssd:      num(m.hrvRmssd),
        hrvSdnn:       num(m.hrvSdnn),
        stressIndex:   num(m.stressIndex),
        blinkRate:     num(m.blinkRate),
        talking:       num(m.talking),
        emotion:       str(m.emotion, 40),
        emotionScore:  num(m.emotionScore),
    });
}

// Today, the last `days` days and the overall average, with how many minutes
// were spent in each emotional state.
function summary(days = 30) {
    open();
    const today = localDay(Date.now());
    return {
        today: {
            ...(stmts.day.get(today) || { day: today, sessions: 0, minutes: 0 }),
            emotions: stmts.dayEmotions.all(today),
        },
        days: stmts.daily.all(Number(days) || 30),
        overall: {
            ...stmts.overall.get(),
            emotions: stmts.allEmotions.all(),
        },
    };
}

// Digital-stress report: today's score, history, overall average, burnout
// risk and tips (see wellbeing.js / stress.config.js).
function report(days = 30) {
    open();
    const minutes = stmts.allMinutes.all().map((r) => ({ ...r }));
    return buildReport(minutes, localDay(Date.now()), Number(days) || 30);
}

// --- Plans ------------------------------------------------------------------

function plainRow(r) {
    return r ? { ...r } : null;
}

// Starts a plan, closing any plan still open.
function startPlan(kind) {
    open();
    const cfg = PLANS[kind];
    if (!cfg) throw new Error(`Unknown measurement type: ${kind}`);
    const active = stmts.activePlan.get();
    if (active) stmts.endPlan.run(Date.now(), active.id);
    const now = Date.now();
    const { lastInsertRowid } = stmts.startPlan.run(kind, now, cfg.durationMs == null ? null : now + cfg.durationMs);
    return plainRow(stmts.planById.get(Number(lastInsertRowid)));
}

function activePlan() {
    open();
    return plainRow(stmts.activePlan.get());
}

// Ends a plan (at its scheduled end if that has already passed).
function endPlan(id) {
    open();
    const plan = stmts.planById.get(Number(id));
    if (!plan || plan.ended_at != null) return plainRow(plan);
    const end = plan.ends_at != null ? Math.min(Date.now(), plan.ends_at) : Date.now();
    stmts.endPlan.run(end, plan.id);
    return plainRow(stmts.planById.get(plan.id));
}

// Report of a plan; without an id, of the active plan or else the last one.
function planReport(id) {
    open();
    const plan = id != null ? stmts.planById.get(Number(id)) : (stmts.activePlan.get() || stmts.lastPlan.get());
    if (!plan) return null;
    const minutes = stmts.allMinutes.all().map((r) => ({ ...r }));
    return buildPlanReport(minutes, { ...plan });
}

// Finished plans, most recent first, each with its score (Results page).
function planHistory(limit = 50) {
    open();
    const plans = stmts.endedPlans.all(Math.max(1, Math.min(500, Number(limit) || 50)));
    if (!plans.length) return [];
    const minutes = stmts.allMinutes.all().map((r) => ({ ...r }));
    return plans.map((p) => {
        const r = buildPlanReport(minutes, { ...p });
        return {
            id: p.id,
            kind: p.kind,
            title: r.plan.title,
            label: r.plan.label,
            from: r.plan.from,
            to: r.plan.to,
            minutes: r.summary.minutes,
            score: r.summary.score,
            level: r.summary.level,
        };
    });
}

function close() {
    if (db) db.close();
    db = null;
    stmts = null;
}

function registerIpc(ipcMain) {
    const handlers = {
        startSession, endSession, saveMinute, summary, report,
        startPlan, activePlan, endPlan, planReport, planHistory,
        hasSavedHistory, deleteHistory,
    };
    for (const [name, fn] of Object.entries(handlers)) {
        ipcMain.handle(`db:${name}`, async (_event, ...args) => {
            try {
                return { ok: true, data: fn(...args) ?? null };
            } catch (err) {
                console.error(`[db] ${name} failed:`, err);
                return { ok: false, error: err.message };
            }
        });
    }
}

module.exports = { registerIpc, setPersistent, close, localDay };
