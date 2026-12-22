// plans.config.js
//
// Measurement plans offered as cards on the home page. Used by the renderer
// (cards, countdown) and by wellbeing.js (how to build the final report).
//
//   title        card title; label is its subtitle
//   icon         symbol of the icon set in index.html
//   durationMs   null = no end (continuous)
//   hidden       not offered on the home page
//   bucketMin    timeline resolution in the report (minutes); 'day' = per day
//   mode         'session' → one score over the whole period
//                'days'    → a score per day, averaged, plus burnout risk

'use strict';

const HOUR = 3_600_000;

const PLANS = {
    hour: {
        icon: 'i-fast',
        label: '1 hour',
        title: 'Quick Look',
        durationMs: HOUR,
        bucketMin: 10,
        mode: 'session',
        description: 'A snapshot of your pace right now.',
        results: [
            'Pace score for the session',
            'Busy minutes',
            'Trend every 10 minutes',
            'Busiest and calmest moment',
        ],
    },
    halfDay: {
        icon: 'i-focus',
        label: '4 hours',
        title: 'Focus Block',
        durationMs: 4 * HOUR,
        bucketMin: 30,
        mode: 'session',
        description: 'A block of work: breaks and pace.',
        results: [
            'Pace score and trend every 30 minutes',
            'Breaks taken and longest stretch without one',
            'Pace: start of the session against the end',
        ],
    },
    day: {
        icon: 'i-day',
        label: '1 day',
        title: 'Full Day',
        durationMs: 24 * HOUR,
        bucketMin: 60,
        mode: 'session',
        description: 'Your digital habits over a day.',
        results: [
            'Score for the day and hour-by-hour trend',
            'Screen hours and evening use',
            'Breaks and change of pace',
        ],
    },
    week: {
        icon: 'i-week',
        label: '1 week',
        title: 'Full Week',
        durationMs: 7 * 24 * HOUR,
        bucketMin: 'day',
        mode: 'days',
        description: 'Find out how your week at the computer goes.',
        results: [
            'Score for each day and weekly average',
            'Lightest and busiest day',
            'Weekly rhythm (needs at least 3 days)',
        ],
    },
    // No longer offered. Kept so that plans saved with it can still be
    // resumed, ended and shown in the results.
    continuous: {
        icon: 'i-cross-pulse',
        hidden: true,
        label: 'Ongoing',
        title: 'Always on',
        durationMs: null,
        bucketMin: 'day',
        mode: 'days',
        description: 'No end, results whenever you want.',
        results: [
            'Day-by-day trend and overall average',
            'Up-to-date weekly rhythm',
            'Results available at any time',
        ],
    },
};

module.exports = { PLANS };
