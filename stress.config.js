// stress.config.js
//
// Parameters of the daily "digital stress" score and of the burnout-risk
// estimate (logic in wellbeing.js).
//
// Where the ideas come from
//   - Stress as the response when demands exceed resources; phases
//     alarm → resistance → exhaustion (Selye; Lazarus & Folkman), and the
//     smartphone sound raising heart rate — Politecnico di Torino,
//     "Stress digitale" (Molino, 2023/24).
//   - Digital stress → distress → burnout as a gradual progression when
//     stress becomes chronic; risk factors: hyperconnection, no real breaks,
//     blurred work/life boundaries, after-hours availability; symptoms:
//     anxiety, irritability, persistent fatigue, sleep problems — Unobravo,
//     "Burnout digitale"; Unipol Changes, "Gestire lo stress digitale".
//   - Interruptions, multitasking, and the Pomodoro rhythm (focused blocks
//     with a break, a longer one every 4 blocks) — ISPER HR Review,
//     "Stress digitale" (Fasoli & Bonanomi, 2020).
//
// None of these sources gives numeric cut-offs: the numbers below are
// reasonable defaults, NOT clinical criteria. Tune them on real data.
// The result is a wellbeing indicator, not a diagnosis.

'use strict';

module.exports = {
    // --- Personal baseline ---------------------------------------------------
    // Physiology is judged against the user's OWN calm values, computed from
    // previous days. Until there is enough history, population defaults are
    // used and the report says it is still calibrating.
    baseline: {
        historyDays: 30,          // days looked back (today excluded)
        minMinutes: 120,          // monitored minutes needed for a personal baseline
        // Percentile of the user's own minutes taken as "calm" value.
        percentile: {
            pulseRate: 0.25,      // a low-ish heart rate
            breathingRate: 0.25,
            hrvRmssd: 0.75,       // a high-ish HRV
            stressIndex: 0.25,
        },
        defaults: {               // seated adult at rest
            pulseRate: 70,
            breathingRate: 14,
            hrvRmssd: 40,
            stressIndex: 150,
        },
    },

    // --- Per-minute physiological strain (0–1) -------------------------------
    // Each signal gives 0 at baseline and 1 at `full` distance from it; the
    // minute's strain is the weighted mean of the signals measured.
    strain: {
        pulseRate:     { weight: 1.0, full: 20 },   // +20 bpm above baseline
        breathingRate: { weight: 0.8, full: 6 },    // +6 breaths/min
        hrvRmssd:      { weight: 1.0, full: 0.5 },  // RMSSD 50 % below baseline
        stressIndex:   { weight: 0.8, full: 1.0 },  // Baevsky index doubled
        // A minute counts as "under stress" above this strain.
        stressedMinute: 0.5,
    },

    // --- Emotional states (ids from emotions.config.js) ----------------------
    emotions: {
        // Anxiety, irritability, tension (the sources' emotional symptoms).
        negative: { stressed: 1, anxious: 1, frustrated: 1, angry: 1, afraid: 1, panic: 1, sad: 0.6 },
        // Persistent fatigue (exhaustion symptom).
        fatigue:  { tired: 1, bored: 0.3 },
    },

    // --- Digital habits ------------------------------------------------------
    habits: {
        // Gap between monitored minutes that counts as a real break.
        breakMinutes: 5,
        // Longest stretch without a break: no penalty up to `ok` minutes
        // (about two Pomodoro blocks), full penalty at `max`.
        continuous: { ok: 50, max: 120 },
        // Daily time in front of the screen (monitored minutes).
        screenTime: { okHours: 4, maxHours: 9 },
        // Screen use late in the evening disturbs sleep.
        lateHour: 21,             // from 21:00…
        earlyHour: 6,             // …to 06:00
        lateMaxMinutes: 60,       // full penalty at 1 h of late use
        weights: { continuous: 1.0, screenTime: 0.8, late: 1.0 },
    },

    // --- Daily score (0–100) -------------------------------------------------
    score: {
        weights: { physiology: 0.45, emotions: 0.25, habits: 0.30 },
        minMinutes: 15,           // fewer monitored minutes → no score for the day
        levels: [                 // first level whose `max` is >= score
            { max: 30,  id: 'low',      label: 'Easy',     color: 'var(--ui-stress-low)' },
            { max: 50,  id: 'moderate', label: 'Steady',     color: 'var(--ui-stress-moderate)' },
            { max: 70,  id: 'high',     label: 'Busy',       color: 'var(--ui-stress-high)' },
            { max: 100, id: 'veryHigh', label: 'Very busy', color: 'var(--ui-stress-severe)' },
        ],
        highDay: 50,              // a day at/above this counts as a high-stress day
    },

    // Shown as "Weekly rhythm": the internal names never reach the interface.
    // --- Burnout risk (multi-day) --------------------------------------------
    // Stress → distress → burnout: what matters is persistence, not one bad day.
    burnout: {
        windowDays: 7,            // last N days WITH data
        minDays: 3,               // fewer days → not enough data
        resistanceDays: 3,        // high-stress days → "resistance" phase
        exhaustionDays: 5,        // high-stress days → "exhaustion" phase…
        hrvDrop: 0.15,            // …or RMSSD down 15 % vs personal baseline
        fatigueShare: 0.25,       // …or ≥25 % of minutes in fatigue states
        phases: {
            none:       { label: 'Balanced',          color: 'var(--ui-stress-low)' },
            alarm:      { label: 'Some busy days',    color: 'var(--ui-stress-moderate)' },
            resistance: { label: 'A busy stretch',    color: 'var(--ui-stress-high)' },
            exhaustion: { label: 'Time to slow down', color: 'var(--ui-stress-severe)' },
        },
    },
};
