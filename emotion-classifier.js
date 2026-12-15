// emotion-classifier.js
//
// Turns the decoded SmartSpectra Metrics stream into "which emotional state
// is this most compatible with", using the ranges in emotions.config.js.
//
// Usage (renderer.js):
//   const classifier = new EmotionClassifier();
//   classifier.add(decodedMetrics);      // on every 'metrics' event
//   const result = classifier.classify(); // whenever you want to refresh UI
//   classifier.reset();                   // on Start / Reset
//
// Scoring, per state:
//   - states whose `requires` parameters aren't measured are skipped.
//   - each parameter the state defines AND that we have a value for gets a
//     match in [0, 1]: 0.8–1 inside the range (1 at its centre), then a
//     linear fall-off to 0 over SETTINGS.tolerance outside it. Expressions
//     score 0.8–1 at/above minConfidence, proportionally less below it.
//   - matchRatio = weighted mean of those matches.
//   - coverage   = share of the state's parameter weight we could measure.
//   - score      = matchRatio * (0.5 + 0.5 * coverage), so a state judged on
//     all its parameters beats one judged on a lucky subset.

'use strict';

const { SETTINGS, EMOTIONAL_STATES } = require('./emotions.config.js');

const RANGE_PARAMS = [
    'pulseRate', 'breathingRate', 'hrvRmssd', 'hrvSdnn',
    'stressIndex', 'blinkRate', 'talking',
];

// Share of a match that depends on how centred a value is in its range.
const CENTRE_BONUS = 0.2;

// Blink rate is meaningless over a few seconds of data.
const MIN_BLINK_SPAN_S = 10;

function toMicros(ts) {
    if (ts == null) return null;
    if (typeof ts === 'number') return ts;
    if (typeof ts.toNumber === 'function') return ts.toNumber(); // Long
    return Number(ts);
}

function mean(arr) {
    if (arr.length === 0) return null;
    let s = 0;
    for (const v of arr) s += v;
    return s / arr.length;
}

function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
}

class EmotionClassifier {
    constructor(options = {}) {
        this.settings = { ...SETTINGS, ...options };
        this.states = EMOTIONAL_STATES;
        this.reset();
    }

    reset() {
        this.buf = {
            pulseRate: [],     // { t, v }
            breathingRate: [], // { t, v }
            hrv: [],           // { t, rmssd, sdnn, baevsky }
            blinking: [],      // { t, on }
            talking: [],       // { t, on }
            expression: [],    // { t, scores: Map<type, confidence> }
        };
        this.latestUs = null;
    }

    // Feed one decoded Metrics message.
    add(metrics) {
        if (!metrics) return;
        const stableOnly = this.settings.stableOnly;
        const keep = (m) => !stableOnly || m.stable;

        for (const m of metrics.cardio?.pulseRate ?? []) {
            if (keep(m) && isFiniteNumber(m.value)) this._push('pulseRate', m.timestamp, { v: m.value });
        }
        for (const m of metrics.breathing?.rate ?? []) {
            if (keep(m) && isFiniteNumber(m.value)) this._push('breathingRate', m.timestamp, { v: m.value });
        }
        for (const h of metrics.cardio?.hrv ?? []) {
            if (!keep(h)) continue;
            this._push('hrv', h.timestamp, { rmssd: h.rmssd, sdnn: h.sdnn, baevsky: h.baevsky });
        }
        // Blinking / talking are on/off detections; `stable` only says the
        // detector has settled, so we keep every sample.
        for (const d of metrics.face?.blinking ?? []) this._push('blinking', d.timestamp, { on: !!d.detected });
        for (const d of metrics.face?.talking ?? [])  this._push('talking',  d.timestamp, { on: !!d.detected });
        for (const e of metrics.face?.expression ?? []) {
            if (!keep(e) || !e.scores?.length) continue;
            const scores = new Map();
            for (const s of e.scores) {
                if (s.type == null || !isFiniteNumber(s.confidence)) continue;
                // Accept both 0–1 and 0–100 confidence scales.
                scores.set(s.type, s.confidence > 1 ? s.confidence / 100 : s.confidence);
            }
            this._push('expression', e.timestamp, { scores });
        }
        this._trim();
    }

    _push(key, ts, sample) {
        const t = toMicros(ts);
        if (t == null) return;
        sample.t = t;
        this.buf[key].push(sample);
        if (this.latestUs === null || t > this.latestUs) this.latestUs = t;
    }

    _trim() {
        if (this.latestUs === null) return;
        const cutoff = this.latestUs - this.settings.windowSeconds * 1e6;
        for (const key of Object.keys(this.buf)) {
            const arr = this.buf[key];
            let i = 0;
            while (i < arr.length && arr[i].t < cutoff) i++;
            if (i > 0) arr.splice(0, i);
        }
    }

    // Averaged values over the window. Missing parameters are null.
    snapshot() {
        const b = this.buf;
        const hrvField = (f) => mean(b.hrv.map((h) => h[f]).filter(isFiniteNumber));

        let blinkRate = null;
        if (b.blinking.length > 1) {
            const spanS = (b.blinking[b.blinking.length - 1].t - b.blinking[0].t) / 1e6;
            if (spanS >= MIN_BLINK_SPAN_S) {
                let blinks = 0;
                for (let i = 1; i < b.blinking.length; i++) {
                    if (b.blinking[i].on && !b.blinking[i - 1].on) blinks++;
                }
                blinkRate = (blinks / spanS) * 60;
            }
        }

        const talking = b.talking.length
            ? b.talking.filter((d) => d.on).length / b.talking.length
            : null;

        let expression = null;
        if (b.expression.length) {
            const sums = new Map();
            for (const e of b.expression) {
                for (const [type, c] of e.scores) sums.set(type, (sums.get(type) || 0) + c);
            }
            expression = new Map();
            for (const [type, sum] of sums) expression.set(type, sum / b.expression.length);
        }

        return {
            pulseRate:     mean(b.pulseRate.map((s) => s.v)),
            breathingRate: mean(b.breathingRate.map((s) => s.v)),
            hrvRmssd:      hrvField('rmssd'),
            hrvSdnn:       hrvField('sdnn'),
            stressIndex:   hrvField('baevsky'),
            blinkRate,
            talking,
            expression, // Map<ExpressionType, mean confidence 0–1>
        };
    }

    _weight(state, param) {
        return state.weights?.[param] ?? this.settings.defaultWeights[param] ?? 1;
    }

    // Inside a closed range the match goes from 1 at the centre to
    // 1 - CENTRE_BONUS at the edges, so overlapping states are told apart by
    // which one the value sits more squarely in.
    _rangeMatch(param, range, value) {
        const { min, max } = range;
        let dist = 0;
        if (min != null && value < min) dist = min - value;
        else if (max != null && value > max) dist = value - max;
        if (dist === 0) {
            if (min == null || max == null || max === min) return 1;
            const half = (max - min) / 2;
            return 1 - CENTRE_BONUS * Math.abs(value - (min + half)) / half;
        }
        const tol = this.settings.tolerance[param] || 1;
        return Math.max(0, (1 - CENTRE_BONUS) * (1 - dist / tol));
    }

    // At/above minConfidence: 1 - CENTRE_BONUS rising to 1 at confidence 1.
    // Below it: proportional.
    _expressionMatch(rule, expression) {
        let best = 0;
        for (const type of rule.any) best = Math.max(best, expression.get(type) || 0);
        const min = rule.minConfidence ?? 0.5;
        if (best < min) return (1 - CENTRE_BONUS) * (best / min);
        return 1 - CENTRE_BONUS * (min < 1 ? (1 - best) / (1 - min) : 0);
    }

    _scoreState(state, snap) {
        for (const req of state.requires ?? []) {
            if (snap[req] == null) return null;
        }
        let totalW = 0, measuredW = 0, matched = 0, measuredCount = 0;
        for (const param of RANGE_PARAMS) {
            if (!state[param]) continue;
            const w = this._weight(state, param);
            totalW += w;
            if (snap[param] == null) continue;
            measuredW += w;
            measuredCount++;
            matched += w * this._rangeMatch(param, state[param], snap[param]);
        }
        if (state.expression) {
            const w = this._weight(state, 'expression');
            totalW += w;
            if (snap.expression) {
                measuredW += w;
                measuredCount++;
                matched += w * this._expressionMatch(state.expression, snap.expression);
            }
        }
        if (measuredCount < this.settings.minParameters || measuredW === 0) return null;
        const matchRatio = matched / measuredW;
        const coverage = measuredW / totalW;
        return { matchRatio, coverage, score: matchRatio * (0.5 + 0.5 * coverage) };
    }

    // Returns { state, ranking, snapshot }.
    //   state:   best state ({ id, label, color, score, ... }), the fallback
    //            state when nothing reaches minMatchScore, or null while there
    //            isn't enough data yet.
    //   ranking: every scorable state, best first.
    classify() {
        const snapshot = this.snapshot();
        const ranking = [];
        for (const [id, state] of Object.entries(this.states)) {
            const s = this._scoreState(state, snapshot);
            if (s) ranking.push({ id, label: state.label, color: state.color, ...s });
        }
        ranking.sort((a, b) => b.score - a.score);

        if (ranking.length === 0) return { state: null, ranking, snapshot };

        let state = ranking[0];
        if (state.score < this.settings.minMatchScore) {
            const id = this.settings.fallbackState;
            const fb = this.states[id];
            state = { id, label: fb.label, color: fb.color, score: state.score, fallback: true };
        }
        return { state, ranking, snapshot };
    }
}

module.exports = { EmotionClassifier };
