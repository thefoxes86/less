// coach.config.js
//
// Parameters of the live coach (logic in coach.js): how LESS reacts to the
// signals WHILE you work, with a reminder at the right moment.
//
//   level     live tension level (calm → very tense) from heart rate,
//             breathing, HRV and stress index against YOUR resting values.
//             Drives the heart in the top bar and the "Right now" card.
//   breathing a one-minute paced-breathing break when the tension stays high.
//   eyes      the 20-20-20 rule when you blink less than usual for a while.
//   breaks    a nudge to step away after a long stretch in front of the
//             screen, measured from the face being in front of the camera.
//
// Every trigger needs the condition to hold for a while (sustain) and has an
// exit threshold lower than the entry one (hysteresis), so a single spike or
// a fluctuation around the threshold never fires a reminder. After a reminder
// the same kind stays quiet for `cooldownMinutes`.
//
// These are wellbeing defaults, NOT clinical criteria. Tune them on real use.

'use strict';

const STRESS = require('./stress.config.js');

module.exports = {
    // How often the coach looks at the signals.
    tickMs: 5000,
    // Window over which the signals are averaged before anything else.
    windowSeconds: 60,

    // --- Live tension level ----------------------------------------------------
    level: {
        // Exponential smoothing of the per-tick strain (0–1), in seconds.
        smoothingSeconds: 45,
        // The level changes only when the strain is this far past a boundary.
        hysteresis: 0.05,
        // First level whose `max` is >= the smoothed strain.
        levels: [
            { max: 0.25, id: 'calm',     label: 'Calm',          color: '--ui-stress-low' },
            { max: 0.5,  id: 'light',    label: 'A little tense', color: '--ui-stress-moderate' },
            { max: 0.75, id: 'tense',    label: 'Tense',         color: '--ui-stress-high' },
            { max: 1,    id: 'veryTense', label: 'Very tense',   color: '--ui-stress-severe' },
        ],
    },

    // --- 1. Paced-breathing break ---------------------------------------------
    breathing: {
        enter: 0.5,               // smoothed strain that starts the count…
        exit: 0.35,               // …and the one that resets it
        // Breathing alone can also trigger it: this many breaths/min above
        // your resting rate (even if heart and HRV look fine).
        breathingRise: 5,
        sustainMinutes: 3,
        cooldownMinutes: 30,
        exercise: {
            seconds: 75,          // length of the guided break
            targetRate: 6,        // breaths/min reached at the end (slow breathing)
            rampShare: 0.7,       // share of the time spent slowing down
            inhaleShare: 0.4,     // inhale 40 %, exhale 60 % of each breath
            defaultStartRate: 12, // used when no live breathing value is available
            minStartRate: 8,
            maxStartRate: 20,
        },
    },

    // --- 2. Eyes: 20-20-20 --------------------------------------------------------
    // At rest people blink ~15–20 times a minute; in front of a screen it often
    // halves, which dries the eyes. Needs the Face signals.
    eyes: {
        lowBlinkRate: 9,          // blinks/min that starts the count…
        recoverBlinkRate: 12,     // …and the one that resets it
        sustainMinutes: 5,
        cooldownMinutes: 20,
        lookAwaySeconds: 20,      // look ~6 m (20 ft) away for 20 s
    },

    // --- 3. Real breaks ---------------------------------------------------------
    // Same numbers as the daily score (stress.config.js → habits), so what the
    // coach calls a break is what the report counts as one.
    breaks: {
        // No face in front of the camera for this long = a real break.
        awayMinutes: STRESS.habits.breakMinutes,
        // Time in front of the screen before the first nudge…
        continuousMinutes: STRESS.habits.continuous.ok,
        // …and between the next ones if you keep going.
        repeatMinutes: 15,
        // Shorter absences are ignored (looking away, someone at the door).
        minAwaySeconds: 20,
    },

    // --- 4. Suggestions under the camera -------------------------------------------
    // Each tile shows up only while its condition holds; after you do it (or
    // press "Not now") it stays hidden for `snoozeMinutes`.
    suggestions: {
        snoozeMinutes: 20,
        // Signal-based: breathing uses breathing.enter, eyes uses eyes.lowBlinkRate.
        stretchMinutes: 45,       // on screen without a break
        wristsMinutes: 60,
        waterMinutes: 60,         // since the start or the last glass
        // Posture: share of the last `postureWindowSeconds` with the face too
        // close, too low, off-centre or turned away.
        postureWindowSeconds: 120,
        postureShare: 0.5,
        // Break: same threshold as the break reminder (breaks.continuousMinutes).
    },

    // --- 5. Heart in the top bar -------------------------------------------------
    tray: {
        // Beat the heart at your heart rate. Each beat redraws the tray icon
        // twice: turn it off if your panel flickers.
        pulse: true,
        beatMs: 160,              // how long the heart stays "big" on a beat
        unknownColor: '#e8707a',  // before there's enough signal for a level
    },
};
