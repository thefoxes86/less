// coach.js
//
// The live coach: turns the SmartSpectra signals into reminders while you
// work. Pure logic (no DOM, no Electron), driven by renderer.js:
//
//   const coach = new Coach();
//   coach.setBaseline(report.baseline);   // your resting values (db.js)
//   coach.start(Date.now());              // on Start
//   coach.presence('present'|'away', t);  // on every validationStatus
//   const { events, status } = coach.tick(snapshot, t); // every tickMs
//   coach.stop();                         // on Stop
//
// tick() returns:
//   status  live values for the UI: tension level, rates, time on screen…
//   events  { type: 'level', level }           the tension level changed
//           { type: 'nudge', kind }            time for a reminder:
//                                              'breathing' | 'eyes' | 'break'
//           { type: 'breakTaken', minutes }    back after a real break
//
// Parameters and the reasoning behind them: coach.config.js.

'use strict';

const CONFIG = require('./coach.config.js');
const STRESS = require('./stress.config.js');
const { minuteStrain } = require('./wellbeing.js');

const MIN = 60_000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// A condition that must hold for a while before it fires, with a lower exit
// threshold (hysteresis) and a cooldown after firing.
class Trigger {
    constructor() {
        this.since = null;
        this.lastFired = -Infinity;
    }

    // high: the entry condition holds. low: the exit condition holds.
    update(high, low, now) {
        if (this.since === null) {
            if (high) this.since = now;
        } else if (low) {
            this.since = null;
        }
    }

    ready(sustainMin, cooldownMin, now) {
        return this.since !== null
            && now - this.since >= sustainMin * MIN
            && now - this.lastFired >= cooldownMin * MIN;
    }

    fire(now) {
        this.lastFired = now;
        this.since = null;   // the condition must build up again
    }
}

class Coach {
    constructor(config = CONFIG) {
        this.cfg = config;
        this.baseline = { ...STRESS.baseline.defaults };
        this.enabled = { breathing: true, eyes: true, breaks: true };
        this.busy = false;
        this.running = false;
        this._resetState(0);
    }

    _resetState(now) {
        this.strain = null;          // smoothed 0–1
        this.levelIndex = null;
        this.lastTick = null;
        this.pending = [];
        this.triggers = { breathing: new Trigger(), eyes: new Trigger() };
        this.stretchStart = now;     // start of the current stretch on screen
        this.awaySince = null;       // face missing since…
        this.lastBreakNudge = null;
        this.lastSnapshot = null;
    }

    setBaseline(b) {
        if (!b) return;
        for (const key of Object.keys(this.baseline)) {
            if (isNum(b[key])) this.baseline[key] = b[key];
        }
    }

    setEnabled(kind, on) {
        if (kind in this.enabled) this.enabled[kind] = !!on;
    }

    // While a reminder or an exercise is on screen, nothing else fires.
    setBusy(on) {
        this.busy = !!on;
    }

    start(now) {
        this._resetState(now);
        this.running = true;
    }

    stop() {
        this.running = false;
        this.strain = null;
        this.levelIndex = null;
    }

    // Is a face in front of the camera? Fed from every validationStatus.
    presence(state, now) {
        if (!this.running) return;
        if (state === 'away') {
            if (this.awaySince === null) this.awaySince = now;
            return;
        }
        if (state !== 'present' || this.awaySince === null) return;
        const away = now - this.awaySince;
        this.awaySince = null;
        if (away >= this.cfg.breaks.awayMinutes * MIN) {
            // A real break: the stretch on screen starts again.
            this.stretchStart = now;
            this.lastBreakNudge = null;
            this.pending.push({ type: 'breakTaken', minutes: Math.round(away / MIN) });
        }
    }

    tick(s, now) {
        const events = this.pending;
        this.pending = [];
        if (!this.running) return { events, status: this.status(now) };
        this.lastSnapshot = s;

        // Live tension level.
        const raw = s ? minuteStrain({
            pulse_rate: s.pulseRate,
            breathing_rate: s.breathingRate,
            hrv_rmssd: s.hrvRmssd,
            stress_index: s.stressIndex,
        }, this.baseline) : null;
        if (isNum(raw)) {
            if (this.strain === null || this.lastTick === null) {
                this.strain = raw;
            } else {
                const dt = (now - this.lastTick) / 1000;
                const alpha = 1 - Math.exp(-dt / this.cfg.level.smoothingSeconds);
                this.strain += alpha * (raw - this.strain);
            }
            const next = this._levelFor(this.strain, this.levelIndex);
            if (next !== this.levelIndex) {
                this.levelIndex = next;
                events.push({ type: 'level', level: this.cfg.level.levels[next] });
            }
        }
        this.lastTick = now;

        // Reminder conditions.
        const b = this.cfg.breathing;
        const br = s?.breathingRate;
        const breathHigh = isNum(br) && br >= this.baseline.breathingRate + b.breathingRise;
        const breathOk = !isNum(br) || br < this.baseline.breathingRate + b.breathingRise - 2;
        const strainKnown = isNum(raw) && this.strain !== null;
        this.triggers.breathing.update(
            (strainKnown && this.strain >= b.enter) || breathHigh,
            (!strainKnown || this.strain < b.exit) && breathOk,
            now,
        );

        const e = this.cfg.eyes;
        const blink = s?.blinkRate;
        this.triggers.eyes.update(
            isNum(blink) && blink <= e.lowBlinkRate,
            !isNum(blink) || blink >= e.recoverBlinkRate,
            now,
        );

        const nudge = this.busy ? null : this._nextNudge(now);
        if (nudge) events.push({ type: 'nudge', kind: nudge });
        return { events, status: this.status(now) };
    }

    _nextNudge(now) {
        const { breathing: tb, eyes: te } = this.triggers;
        if (this.enabled.breathing && tb.ready(this.cfg.breathing.sustainMinutes, this.cfg.breathing.cooldownMinutes, now)) {
            tb.fire(now);
            return 'breathing';
        }
        if (this.enabled.eyes && te.ready(this.cfg.eyes.sustainMinutes, this.cfg.eyes.cooldownMinutes, now)) {
            te.fire(now);
            return 'eyes';
        }
        const k = this.cfg.breaks;
        const here = this.awaySince === null || now - this.awaySince < k.minAwaySeconds * 1000;
        const due = now - this.stretchStart >= k.continuousMinutes * MIN
            && (this.lastBreakNudge === null || now - this.lastBreakNudge >= k.repeatMinutes * MIN);
        if (this.enabled.breaks && here && due) {
            this.lastBreakNudge = now;
            return 'break';
        }
        return null;
    }

    // First level whose max is >= strain, but stay on the current one until
    // the strain is `hysteresis` past its boundary.
    _levelFor(strain, current) {
        const levels = this.cfg.level.levels;
        const h = this.cfg.level.hysteresis;
        let idx = levels.findIndex((l) => strain <= l.max);
        if (idx < 0) idx = levels.length - 1;
        if (current === null) return idx;
        if (idx > current && strain <= levels[current].max + h) return current;
        const floor = current > 0 ? levels[current - 1].max : 0;
        if (idx < current && strain > floor - h) return current;
        return idx;
    }

    status(now) {
        const s = this.lastSnapshot || {};
        const awayMs = this.awaySince === null ? 0 : now - this.awaySince;
        return {
            running: this.running,
            strain: this.strain,
            level: this.levelIndex === null ? null : this.cfg.level.levels[this.levelIndex],
            pulseRate: isNum(s.pulseRate) ? s.pulseRate : null,
            breathingRate: isNum(s.breathingRate) ? s.breathingRate : null,
            blinkRate: isNum(s.blinkRate) ? s.blinkRate : null,
            onScreenMs: this.running ? Math.max(0, now - this.stretchStart - awayMs) : 0,
            awayMs,
            onBreak: awayMs >= this.cfg.breaks.awayMinutes * MIN,
        };
    }
}

// Paced breathing: the pace starts at the user's own rate and slows down
// linearly to the target over the ramp, then stays there. Returns the timing
// of the whole exercise; phase is computed analytically, so it never drifts.
function breathingPlan(startRate, config = CONFIG.breathing.exercise) {
    const c = config;
    const r0 = Math.min(c.maxStartRate, Math.max(c.minStartRate, isNum(startRate) ? startRate : c.defaultStartRate));
    const r1 = Math.min(c.targetRate, r0);
    const ramp = c.seconds * c.rampShare;
    // Breaths completed after t seconds.
    const cycles = (t) => (t <= ramp
        ? (r0 * t + ((r1 - r0) * t * t) / (2 * ramp)) / 60
        : (r0 * ramp + ((r1 - r0) * ramp) / 2) / 60 + (r1 * (t - ramp)) / 60);
    // End on a whole breath.
    const total = Math.ceil(cycles(c.seconds));
    const duration = ramp + ((total - cycles(ramp)) * 60) / r1;
    return {
        startRate: r0,
        targetRate: r1,
        duration,
        breaths: total,
        // At t seconds: current pace, inhale/exhale and size of the circle (0–1).
        at(t) {
            const tt = Math.min(Math.max(t, 0), duration);
            const rate = tt <= ramp ? r0 + ((r1 - r0) * tt) / ramp : r1;
            const frac = cycles(tt) % 1;
            const inhale = frac < c.inhaleShare;
            const p = inhale ? frac / c.inhaleShare : (frac - c.inhaleShare) / (1 - c.inhaleShare);
            const ease = (1 - Math.cos(Math.PI * p)) / 2;
            return { rate, inhale, size: inhale ? ease : 1 - ease, done: t >= duration };
        },
    };
}

module.exports = { Coach, breathingPlan };
