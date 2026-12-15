// emotions.config.js
//
// Emotional states and the thresholds that describe each one, expressed in
// terms of the parameters SmartSpectra actually measures.
//
// HOW TO READ A STATE
//   Every parameter is optional. A range is { min, max }; either bound can be
//   null (= no limit). A state "matches" a parameter when the live value falls
//   inside its range; `weight` says how much that parameter counts when
//   scoring states against each other (SETTINGS.defaultWeights; a state can
//   override them with its own `weights: { pulseRate: 2, ... }`). Parameters
//   a state doesn't list are ignored for that state. The scoring itself is in
//   emotion-classifier.js.
//
//   `requires: ['expression']` means the state is only considered when that
//   parameter is measured. Use it for states physiology alone can't tell
//   apart (disgust and joy can have the same heart rate).
//
// IMPORTANT
//   These are heuristic reference values for a seated adult at rest, taken
//   from general psychophysiology literature. They are NOT clinical criteria:
//   the same heart rate can mean joy, fear or a flight of stairs. Treat the
//   result as "most compatible state", tune the numbers on real sessions, and
//   prefer states that combine physiology with a facial expression.
//
//   HRV values need a window of at least ~30-60 s of clean signal to be
//   meaningful; heart and breathing rate settle after ~10-15 s.

'use strict';

// ---------------------------------------------------------------------------
// Parameters measured by SmartSpectra.
// `path` is where the value lives in the decoded Metrics message
// (decodeMetrics(buf) in renderer.js). `metric` is the MetricType code that
// must be in `requestedMetrics` for the SDK to produce it.
// ---------------------------------------------------------------------------
const PARAMETERS = {
    pulseRate: {
        label: 'Battito cardiaco',
        unit: 'bpm',
        path: 'cardio.pulseRate[].value',
        metric: 15, // PULSE_RATE  (cardioMetrics)
        // `stable` is set by the SDK when confidence >= 40 (error <= ±3 bpm).
    },
    breathingRate: {
        label: 'Frequenza respiratoria',
        unit: 'atti/min',
        path: 'breathing.rate[].value',
        metric: 2, // BREATHING_RATE  (breathingMetrics)
    },
    hrvRmssd: {
        label: 'HRV – RMSSD',
        unit: 'ms',
        path: 'cardio.hrv[].rmssd',
        metric: 17, // HRV  (cardioMetrics). Higher = more parasympathetic / relaxed.
    },
    hrvSdnn: {
        label: 'HRV – SDNN',
        unit: 'ms',
        path: 'cardio.hrv[].sdnn',
        metric: 17,
    },
    stressIndex: {
        label: 'Indice di stress di Baevsky',
        unit: '',
        path: 'cardio.hrv[].baevsky',
        metric: 17,
        // Reference scale: <50 very relaxed, 50-150 normal, 150-500 stress,
        // >500 strong stress. Check the scale on your own sessions: the SDK
        // reports it unitless and may differ from the textbook scale.
    },
    blinkRate: {
        label: 'Ammiccamenti',
        unit: 'al minuto',
        path: 'face.blinking[].detected',
        metric: 12, // BLINKING  (faceMetrics). Count rising edges per minute.
    },
    talking: {
        label: 'Sta parlando',
        unit: 'frazione 0–1',
        path: 'face.talking[].detected',
        metric: 13, // TALKING  (faceMetrics). Share of samples with detected = true.
    },
    expression: {
        label: 'Espressione del viso',
        unit: 'confidenza 0–1',
        path: 'face.expression[].scores[] { type, confidence }',
        metric: 14, // EXPRESSIONS  (faceMetrics)
    },
};

// ExpressionType values from the SDK protobuf (presage.smartspectra.ExpressionType).
const EXPRESSION = Object.freeze({
    ANGRY: 1,
    CONTEMPT: 2,
    DISGUST: 3,
    FEAR: 4,
    HAPPY: 5,
    NEUTRAL: 6,
    SAD: 7,
    SURPRISE: 8,
});

// ---------------------------------------------------------------------------
// Global evaluation settings.
// ---------------------------------------------------------------------------
const SETTINGS = {
    // Sliding window over which values are averaged before matching.
    windowSeconds: 30,
    // Ignore samples the SDK doesn't mark `stable` (low confidence).
    stableOnly: true,
    // Minimum score (0–1) a state needs to be reported; below it → 'neutral'.
    minMatchScore: 0.6,
    // State returned when nothing matches well enough.
    fallbackState: 'neutral',
    // A state needs at least this many measured parameters to be scored.
    minParameters: 2,
    // How often the UI refreshes the detected state (ms).
    updateIntervalMs: 1000,
    // Outside a range, a parameter's match drops linearly from 1 to 0 over
    // this distance (same unit as the parameter).
    tolerance: {
        pulseRate: 10,
        breathingRate: 4,
        hrvRmssd: 10,
        hrvSdnn: 10,
        stressIndex: 50,
        blinkRate: 5,
        talking: 0.2,
    },
    // Default weight of each parameter when a state doesn't override it.
    defaultWeights: {
        pulseRate: 1.0,
        breathingRate: 1.0,
        hrvRmssd: 0.8,
        hrvSdnn: 0.5,
        stressIndex: 0.8,
        blinkRate: 0.4,
        talking: 0.2,
        expression: 1.5,
    },
};

// ---------------------------------------------------------------------------
// Emotional states.
// `expression.any` = at least one of these expressions with confidence >=
// `minConfidence`.
// ---------------------------------------------------------------------------
const EMOTIONAL_STATES = {
    // --- Low arousal / positive ------------------------------------------------
    neutral: {
        label: 'Neutro / calmo',
        color: '#9aa4b2',
        pulseRate:     { min: 60, max: 80 },
        breathingRate: { min: 12, max: 16 },
        hrvRmssd:      { min: 30, max: null },
        hrvSdnn:       { min: 40, max: null },
        stressIndex:   { min: 50, max: 150 },
        blinkRate:     { min: 10, max: 20 },
        expression:    { any: [EXPRESSION.NEUTRAL], minConfidence: 0.5 },
    },
    relaxed: {
        label: 'Rilassato',
        color: '#5cc8a8',
        pulseRate:     { min: 50, max: 70 },
        breathingRate: { min: 6, max: 12 },
        hrvRmssd:      { min: 40, max: null },
        hrvSdnn:       { min: 50, max: null },
        stressIndex:   { min: null, max: 100 },
        blinkRate:     { min: 8, max: 18 },
        expression:    { any: [EXPRESSION.NEUTRAL, EXPRESSION.HAPPY], minConfidence: 0.4 },
    },
    meditative: {
        label: 'Meditativo / respiro profondo',
        color: '#4aa3df',
        pulseRate:     { min: 50, max: 65 },
        breathingRate: { min: 4, max: 8 },
        hrvRmssd:      { min: 50, max: null },
        hrvSdnn:       { min: 60, max: null },
        stressIndex:   { min: null, max: 80 },
        blinkRate:     { min: 0, max: 10 },
        talking:       { min: 0, max: 0.05 },
        expression:    { any: [EXPRESSION.NEUTRAL], minConfidence: 0.4 },
    },
    happy: {
        label: 'Felice / gioioso',
        color: '#f5c542',
        requires:      ['expression'],
        pulseRate:     { min: 70, max: 95 },
        breathingRate: { min: 14, max: 20 },
        hrvRmssd:      { min: 25, max: null },
        stressIndex:   { min: null, max: 200 },
        expression:    { any: [EXPRESSION.HAPPY], minConfidence: 0.6 },
    },

    // --- High arousal / positive ----------------------------------------------
    excited: {
        label: 'Eccitato / euforico',
        color: '#ff8c42',
        pulseRate:     { min: 95, max: 130 },
        breathingRate: { min: 18, max: 28 },
        hrvRmssd:      { min: 15, max: 40 },
        stressIndex:   { min: 150, max: 400 },
        talking:       { min: 0.2, max: 1 },
        expression:    { any: [EXPRESSION.HAPPY, EXPRESSION.SURPRISE], minConfidence: 0.5 },
    },
    surprised: {
        label: 'Sorpreso',
        color: '#c77dff',
        requires:      ['expression'],
        pulseRate:     { min: 75, max: 110 },
        breathingRate: { min: 15, max: 24 },
        blinkRate:     { min: 5, max: 20 },
        expression:    { any: [EXPRESSION.SURPRISE], minConfidence: 0.5 },
    },

    // --- Focus / low energy ---------------------------------------------------
    focused: {
        label: 'Concentrato',
        color: '#3d7bd9',
        pulseRate:     { min: 65, max: 85 },
        breathingRate: { min: 12, max: 18 },
        hrvRmssd:      { min: 20, max: 50 },
        stressIndex:   { min: 100, max: 250 },
        blinkRate:     { min: 3, max: 12 },   // blinking drops during focus
        talking:       { min: 0, max: 0.1 },
        expression:    { any: [EXPRESSION.NEUTRAL], minConfidence: 0.5 },
    },
    bored: {
        label: 'Annoiato',
        color: '#8d8d8d',
        pulseRate:     { min: 55, max: 75 },
        breathingRate: { min: 10, max: 15 },
        hrvRmssd:      { min: 25, max: null },
        blinkRate:     { min: 15, max: 25 },
        talking:       { min: 0, max: 0.1 },
        expression:    { any: [EXPRESSION.NEUTRAL], minConfidence: 0.6 },
    },
    tired: {
        label: 'Stanco / assonnato',
        color: '#6c6f8a',
        pulseRate:     { min: 50, max: 68 },
        breathingRate: { min: 8, max: 14 },
        hrvRmssd:      { min: 30, max: null },
        blinkRate:     { min: 25, max: null }, // frequent blinking = drowsiness
        talking:       { min: 0, max: 0.1 },
        expression:    { any: [EXPRESSION.NEUTRAL, EXPRESSION.SAD], minConfidence: 0.4 },
    },

    // --- Negative / low arousal -----------------------------------------------
    sad: {
        label: 'Triste',
        color: '#4f6d9a',
        requires:      ['expression'],
        pulseRate:     { min: 60, max: 80 },
        breathingRate: { min: 10, max: 16 },
        hrvRmssd:      { min: 15, max: 40 },
        stressIndex:   { min: 100, max: 300 },
        blinkRate:     { min: 5, max: 15 },
        expression:    { any: [EXPRESSION.SAD], minConfidence: 0.5 },
    },
    disgusted: {
        label: 'Disgustato',
        color: '#7a9a3a',
        requires:      ['expression'],
        pulseRate:     { min: 60, max: 85 },  // disgust tends to slow the heart
        breathingRate: { min: 12, max: 18 },
        expression:    { any: [EXPRESSION.DISGUST], minConfidence: 0.5 },
    },
    contemptuous: {
        label: 'Sprezzante',
        color: '#8a6a4f',
        requires:      ['expression'],
        pulseRate:     { min: 65, max: 85 },
        breathingRate: { min: 12, max: 18 },
        expression:    { any: [EXPRESSION.CONTEMPT], minConfidence: 0.5 },
    },

    // --- Negative / high arousal ----------------------------------------------
    stressed: {
        label: 'Stressato',
        color: '#e07a5f',
        pulseRate:     { min: 85, max: 110 },
        breathingRate: { min: 16, max: 24 },
        hrvRmssd:      { min: null, max: 30 },
        hrvSdnn:       { min: null, max: 40 },
        stressIndex:   { min: 150, max: 500 },
        blinkRate:     { min: 20, max: 35 },
    },
    frustrated: {
        label: 'Frustrato',
        color: '#d1495b',
        requires:      ['expression'],
        pulseRate:     { min: 80, max: 105 },
        breathingRate: { min: 16, max: 22 },
        hrvRmssd:      { min: null, max: 35 },
        stressIndex:   { min: 150, max: 400 },
        expression:    { any: [EXPRESSION.ANGRY, EXPRESSION.SAD, EXPRESSION.CONTEMPT], minConfidence: 0.3 },
    },
    angry: {
        label: 'Arrabbiato',
        color: '#c1121f',
        requires:      ['expression'],
        pulseRate:     { min: 90, max: 130 },
        breathingRate: { min: 18, max: 28 },
        hrvRmssd:      { min: null, max: 25 },
        stressIndex:   { min: 200, max: null },
        expression:    { any: [EXPRESSION.ANGRY], minConfidence: 0.5 },
    },
    anxious: {
        label: 'Ansioso',
        color: '#e09f3e',
        pulseRate:     { min: 85, max: 115 },
        breathingRate: { min: 18, max: 26 },
        hrvRmssd:      { min: null, max: 25 },
        hrvSdnn:       { min: null, max: 35 },
        stressIndex:   { min: 200, max: 500 },
        blinkRate:     { min: 20, max: 35 },
        expression:    { any: [EXPRESSION.FEAR, EXPRESSION.NEUTRAL], minConfidence: 0.4 },
    },
    afraid: {
        label: 'Impaurito',
        color: '#7b2cbf',
        requires:      ['expression'],
        pulseRate:     { min: 95, max: 140 },
        breathingRate: { min: 20, max: 30 },
        hrvRmssd:      { min: null, max: 20 },
        stressIndex:   { min: 300, max: null },
        blinkRate:     { min: 25, max: 40 },
        expression:    { any: [EXPRESSION.FEAR], minConfidence: 0.5 },
    },
    panic: {
        label: 'Panico',
        color: '#6a040f',
        pulseRate:     { min: 120, max: 180 },
        breathingRate: { min: 25, max: 40 },
        hrvRmssd:      { min: null, max: 15 },
        stressIndex:   { min: 500, max: null },
        expression:    { any: [EXPRESSION.FEAR, EXPRESSION.SURPRISE], minConfidence: 0.4 },
    },
};

module.exports = {
    PARAMETERS,
    EXPRESSION,
    SETTINGS,
    EMOTIONAL_STATES,
};
