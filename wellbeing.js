// wellbeing.js
//
// Daily digital-stress score, burnout-risk phase and tips, computed from the
// per-minute rows saved by db.js. Pure functions: no Electron, no database,
// so it can be tested on its own. Parameters and sources: stress.config.js.
//
// Daily score (0–100) = weighted mix of three components, each 0–1:
//   physiology  mean per-minute strain: heart rate, breathing, HRV and the
//               stress index compared with the user's own calm baseline
//   emotions    share of minutes in negative states (anxiety, irritability…)
//               plus half the share in fatigue states
//   habits      longest stretch without a break, total screen time, use late
//               in the evening
// Burnout risk looks at persistence over the last days with data.

'use strict';

const C = require('./stress.config.js');
const { PLANS } = require('./plans.config.js');

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function mean(values) {
    const v = values.filter(isNum);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function percentile(values, p) {
    const v = values.filter(isNum).sort((a, b) => a - b);
    if (!v.length) return null;
    const i = (v.length - 1) * p;
    const lo = Math.floor(i), hi = Math.ceil(i);
    return v[lo] + (v[hi] - v[lo]) * (i - lo);
}

function groupByDay(minutes) {
    const days = new Map();
    for (const m of minutes) {
        if (!days.has(m.day)) days.set(m.day, []);
        days.get(m.day).push(m);
    }
    for (const list of days.values()) list.sort((a, b) => a.ts - b.ts);
    return days;
}

// --- Baseline ---------------------------------------------------------------

// `history`: minutes from previous days only.
function computeBaseline(history) {
    const { minMinutes, percentile: pct, defaults } = C.baseline;
    if (history.length < minMinutes) {
        return { ...defaults, personal: false, minutes: history.length };
    }
    const pick = (field, key) => percentile(history.map((m) => m[field]), pct[key]) ?? defaults[key];
    return {
        pulseRate:     pick('pulse_rate', 'pulseRate'),
        breathingRate: pick('breathing_rate', 'breathingRate'),
        hrvRmssd:      pick('hrv_rmssd', 'hrvRmssd'),
        stressIndex:   pick('stress_index', 'stressIndex'),
        personal: true,
        minutes: history.length,
    };
}

// --- Per minute -------------------------------------------------------------

function minuteStrain(m, base) {
    const s = C.strain;
    const parts = [];
    if (isNum(m.pulse_rate)) {
        parts.push([s.pulseRate.weight, clamp01((m.pulse_rate - base.pulseRate) / s.pulseRate.full)]);
    }
    if (isNum(m.breathing_rate)) {
        parts.push([s.breathingRate.weight, clamp01((m.breathing_rate - base.breathingRate) / s.breathingRate.full)]);
    }
    if (isNum(m.hrv_rmssd) && base.hrvRmssd > 0) {
        const drop = (base.hrvRmssd - m.hrv_rmssd) / base.hrvRmssd;
        parts.push([s.hrvRmssd.weight, clamp01(drop / s.hrvRmssd.full)]);
    }
    if (isNum(m.stress_index) && base.stressIndex > 0) {
        const rise = m.stress_index / base.stressIndex - 1;
        parts.push([s.stressIndex.weight, clamp01(rise / s.stressIndex.full)]);
    }
    if (!parts.length) return null;
    const w = parts.reduce((a, [pw]) => a + pw, 0);
    return parts.reduce((a, [pw, v]) => a + pw * v, 0) / w;
}

// --- Per day ----------------------------------------------------------------

function habitsOf(minutes) {
    const h = C.habits;
    const gapMs = (h.breakMinutes + 1) * 60_000;
    let longest = 0, current = 1, breaks = 0, late = 0;
    for (let i = 0; i < minutes.length; i++) {
        const hour = new Date(minutes[i].ts).getHours();
        if (hour >= h.lateHour || hour < h.earlyHour) late++;
        if (i === 0) continue;
        if (minutes[i].ts - minutes[i - 1].ts > gapMs) {
            breaks++;
            longest = Math.max(longest, current);
            current = 1;
        } else {
            current++;
        }
    }
    if (minutes.length) longest = Math.max(longest, current);
    const screenHours = minutes.reduce((a, m) => a + (m.seconds || 60), 0) / 3600;

    const pen = {
        continuous: clamp01((longest - h.continuous.ok) / (h.continuous.max - h.continuous.ok)),
        screenTime: clamp01((screenHours - h.screenTime.okHours) / (h.screenTime.maxHours - h.screenTime.okHours)),
        late:       clamp01(late / h.lateMaxMinutes),
    };
    const w = h.weights;
    const value = (w.continuous * pen.continuous + w.screenTime * pen.screenTime + w.late * pen.late) /
        (w.continuous + w.screenTime + w.late);
    return { value, longestStretch: longest, breaks, screenHours, lateMinutes: late };
}

function levelOf(score) {
    return C.score.levels.find((l) => score <= l.max) || C.score.levels.at(-1);
}

function dayReport(day, minutes, base) {
    const strains = minutes.map((m) => minuteStrain(m, base)).filter(isNum);
    const physiology = strains.length ? mean(strains) : null;
    const stressedMinutes = strains.filter((v) => v >= C.strain.stressedMinute).length;

    const withEmotion = minutes.filter((m) => m.emotion);
    const share = (table) => withEmotion.length
        ? withEmotion.reduce((a, m) => a + (table[m.emotion] || 0), 0) / withEmotion.length
        : null;
    const negativeShare = share(C.emotions.negative);
    const fatigueShare = share(C.emotions.fatigue);
    const emotions = negativeShare == null ? null : clamp01(negativeShare + 0.5 * fatigueShare);

    const habits = habitsOf(minutes);

    // Weighted mix of the components we could compute.
    const w = C.score.weights;
    const comps = [[w.physiology, physiology], [w.emotions, emotions], [w.habits, habits.value]]
        .filter(([, v]) => isNum(v));
    const enough = minutes.length >= C.score.minMinutes && comps.length > 0;
    const score = enough
        ? Math.round(100 * comps.reduce((a, [cw, v]) => a + cw * v, 0) / comps.reduce((a, [cw]) => a + cw, 0))
        : null;

    return {
        day,
        minutes: minutes.length,
        score,
        level: score == null ? null : levelOf(score),
        components: { physiology, emotions, habits: habits.value },
        details: {
            stressedMinutes,
            negativeShare,
            fatigueShare,
            longestStretch: habits.longestStretch,
            breaks: habits.breaks,
            screenHours: habits.screenHours,
            lateMinutes: habits.lateMinutes,
            pulseRate: mean(minutes.map((m) => m.pulse_rate)),
            breathingRate: mean(minutes.map((m) => m.breathing_rate)),
            hrvRmssd: mean(minutes.map((m) => m.hrv_rmssd)),
            stressIndex: mean(minutes.map((m) => m.stress_index)),
        },
    };
}

// --- Burnout ----------------------------------------------------------------

// `scored`: day reports with a score, most recent first.
function burnoutRisk(scored, base) {
    const b = C.burnout;
    const recent = scored.slice(0, b.windowDays);
    if (recent.length < b.minDays) {
        return { phase: null, label: 'Not enough data', risk: null, color: null,
            days: recent.length, highDays: null, reason: `Needs at least ${b.minDays} days with data.` };
    }
    const highDays = recent.filter((d) => d.score >= C.score.highDay).length;
    const rmssd = mean(recent.map((d) => d.details.hrvRmssd));
    const hrvDown = base.personal && isNum(rmssd) && rmssd < base.hrvRmssd * (1 - b.hrvDrop);
    const fatigue = mean(recent.map((d) => d.details.fatigueShare));
    const tired = isNum(fatigue) && fatigue >= b.fatigueShare;

    let phase = 'none';
    const reasons = [];
    if (highDays >= 1) phase = 'alarm';
    if (highDays >= b.resistanceDays) phase = 'resistance';
    if (highDays >= b.exhaustionDays || (highDays >= b.resistanceDays && (hrvDown || tired))) phase = 'exhaustion';
    reasons.push(`${highDays} of ${recent.length} days with high stress`);
    const signs = [];
    if (hrvDown) signs.push('HRV below your average');
    if (tired) signs.push('frequent tiredness');
    if (signs.length) {
        // They raise the phase only together with repeated high-stress days.
        reasons.push(phase === 'exhaustion' ? signs.join(' · ') : `worth watching: ${signs.join(', ')}`);
    }

    return { phase, ...b.phases[phase], days: recent.length, highDays, reason: reasons.join(' · ') };
}

// --- Tips -------------------------------------------------------------------

function tipsFor(today, burnout) {
    if (!today || today.score == null) return [];
    const d = today.details;
    const h = C.habits;
    const tips = [];
    if (d.longestStretch > h.continuous.ok) {
        tips.push(`You spent ${d.longestStretch} min in a row at the screen: try 25-minute blocks with a 5-minute break, and a long break every 4 blocks (Pomodoro).`);
    }
    if (d.lateMinutes > 0) {
        tips.push(`${d.lateMinutes} min of screen time after ${h.lateHour}:00: in the evening, switch devices off before sleep and keep your phone out of the bedroom.`);
    }
    if (d.screenHours > h.screenTime.okHours) {
        tips.push(`${d.screenHours.toFixed(1)} h in front of the screen: set a time to switch off and periods of full disconnection.`);
    }
    if (isNum(today.components.physiology) && today.components.physiology >= 0.4) {
        tips.push('Your body shows signs of activation: take a few minutes of slow, deep breathing (about 6 breaths a minute).');
    }
    if (isNum(d.negativeShare) && d.negativeShare >= 0.3) {
        tips.push('Many tense minutes: mute non-essential notifications and handle messages and email at set times.');
    }
    if (isNum(d.fatigueShare) && d.fatigueShare >= C.burnout.fatigueShare) {
        tips.push('Signs of tiredness: take breaks away from the screen, ideally moving around.');
    }
    if (burnout?.phase === 'resistance' || burnout?.phase === 'exhaustion') {
        tips.push('Stress has been coming back for several days. If the tiredness stays even on days off, talk to a professional.');
    }
    return tips;
}

// --- Report -----------------------------------------------------------------

// `minutes`: every saved minute (rows from db.js), `today`: 'YYYY-MM-DD'.
function buildReport(minutes, today, historyDays = 30) {
    const byDay = groupByDay(minutes);
    const sinceMs = Date.now() - C.baseline.historyDays * 86_400_000;
    const history = minutes.filter((m) => m.day < today && m.ts >= sinceMs);
    const base = computeBaseline(history);

    const reports = [...byDay.entries()]
        .sort(([a], [b]) => (a < b ? 1 : -1))           // most recent first
        .map(([day, list]) => dayReport(day, list, base));
    const scored = reports.filter((r) => r.score != null);

    const todayReport = reports.find((r) => r.day === today) || dayReport(today, [], base);
    const burnout = burnoutRisk(scored, base);
    const overallScore = scored.length ? Math.round(mean(scored.map((r) => r.score))) : null;

    return {
        today: todayReport,
        days: reports.slice(0, historyDays),
        overall: {
            days: byDay.size,
            scoredDays: scored.length,
            minutes: minutes.length,
            score: overallScore,
            level: overallScore == null ? null : levelOf(overallScore),
        },
        burnout,
        baseline: base,
        calibrating: !base.personal,
        tips: tipsFor(todayReport, burnout),
    };
}

// --- Plan (period) report ------------------------------------------------

// 'YYYY-MM-DD' → 'DD/MM'
// 'YYYY-MM-DD' → 'Dec 19'.
function shortDay(day) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Mean strain (0–100) of a set of minutes, or null.
function strainScore(minutes, base) {
    const v = minutes.map((m) => minuteStrain(m, base)).filter(isNum);
    return v.length ? Math.round(100 * mean(v)) : null;
}

function bucketLabel(ms, sizeMin) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return sizeMin >= 60 ? `${p(d.getHours())}:00` : `${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Report for a measurement plan (see plans.config.js).
// `plan`: { kind, started_at, ends_at, ended_at }, `minutes`: every saved
// minute, `now`: epoch ms.
function buildPlanReport(minutes, plan, now = Date.now()) {
    const cfg = PLANS[plan.kind];
    const from = plan.started_at;
    const to = Math.min(plan.ended_at ?? now, plan.ends_at ?? now, now);
    const inPlan = minutes.filter((m) => m.ts >= from && m.ts <= to).sort((a, b) => a.ts - b.ts);
    const history = minutes.filter((m) => m.ts < from && m.ts >= from - C.baseline.historyDays * 86_400_000);
    const base = computeBaseline(history);

    let summary, timeline, days = null, burnout = null, highlights = [];

    if (cfg.mode === 'session') {
        summary = dayReport('period', inPlan, base);
        // Fixed-size buckets from the start of the plan.
        const size = cfg.bucketMin * 60_000;
        const count = Math.max(1, Math.ceil((to - from) / size));
        timeline = [];
        for (let i = 0; i < count; i++) {
            const start = from + i * size;
            const list = inPlan.filter((m) => m.ts > start && m.ts <= start + size);
            timeline.push({ label: bucketLabel(start, cfg.bucketMin), minutes: list.length, value: strainScore(list, base) });
        }
        const filled = timeline.filter((b) => b.value != null);
        if (filled.length >= 2) {
            const worst = filled.reduce((a, b) => (b.value > a.value ? b : a));
            const best = filled.reduce((a, b) => (b.value < a.value ? b : a));
            highlights.push(`Tensest moment: ${worst.label} (load ${worst.value}/100)`);
            highlights.push(`Calmest moment: ${best.label} (load ${best.value}/100)`);
        }
        // Fatigue: first vs last quarter of the monitored minutes.
        if (plan.kind !== 'hour' && inPlan.length >= 40) {
            const q = Math.floor(inPlan.length / 4);
            const first = strainScore(inPlan.slice(0, q), base);
            const last = strainScore(inPlan.slice(-q), base);
            const fatigueFirst = mean(inPlan.slice(0, q).map((m) => (C.emotions.fatigue[m.emotion] || 0)));
            const fatigueLast = mean(inPlan.slice(-q).map((m) => (C.emotions.fatigue[m.emotion] || 0)));
            if (isNum(first) && isNum(last)) {
                const delta = last - first;
                highlights.push(delta >= 10
                    ? `Fatigue: the load rose from ${first} to ${last} between start and end.`
                    : delta <= -10
                        ? `The load fell from ${first} to ${last}: the tension eased along the way.`
                        : `Steady load between start (${first}) and end (${last}).`);
            }
            if (isNum(fatigueFirst) && isNum(fatigueLast) && fatigueLast - fatigueFirst >= 0.15) {
                highlights.push('Signs of tiredness rising towards the end.');
            }
        }
    } else {
        // Per-day scores inside the plan, averaged.
        const byDay = groupByDay(inPlan);
        days = [...byDay.entries()]
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([day, list]) => dayReport(day, list, base));
        const scored = days.filter((d) => d.score != null);
        const avg = scored.length ? Math.round(mean(scored.map((d) => d.score))) : null;
        summary = dayReport('period', inPlan, base);
        summary.score = avg;
        summary.level = avg == null ? null : levelOf(avg);
        summary.components = {
            physiology: mean(scored.map((d) => d.components.physiology)),
            emotions:   mean(scored.map((d) => d.components.emotions)),
            habits:     mean(scored.map((d) => d.components.habits)),
        };
        timeline = days.map((d) => ({ label: shortDay(d.day), minutes: d.minutes, value: d.score }));
        if (scored.length >= 2) {
            const worst = scored.reduce((a, b) => (b.score > a.score ? b : a));
            const best = scored.reduce((a, b) => (b.score < a.score ? b : a));
            highlights.push(`Most stressful day: ${shortDay(worst.day)} (${worst.score})`);
            highlights.push(`Best day: ${shortDay(best.day)} (${best.score})`);
        }
        burnout = burnoutRisk([...scored].reverse(), base);
    }

    return {
        plan: { ...plan, label: cfg.label, title: cfg.title, from, to },
        summary,
        timeline,
        // Session plans chart the physical load per bucket; day-based plans
        // the daily score.
        timelineKind: cfg.mode === 'session' ? 'load' : 'score',
        timelineUnit: cfg.bucketMin === 'day' ? 'day' : `${cfg.bucketMin} min`,
        days,
        burnout,
        highlights,
        tips: tipsFor(summary, burnout),
        baseline: base,
        calibrating: !base.personal,
    };
}

module.exports = { buildReport, buildPlanReport, computeBaseline, minuteStrain, dayReport, burnoutRisk };
