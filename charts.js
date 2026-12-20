// charts.js
//
// Small SVG charts for the renderer: a line chart (live values, results over
// time) and a column chart (last days). No library.
//
// Conventions (same as the rest of the UI):
//   - colors come from the --ui-* variables in ui.config.css, so charts follow
//     the light / dark theme;
//   - thin marks: 2px lines, dots r=4 with a 2px surface ring, columns at most
//     24px wide with 4px rounded tops;
//   - hairline, solid gridlines; text always in text colors, never in the
//     data color;
//   - hover / keyboard focus shows a tooltip; it adds detail but every value
//     is also somewhere else on the page.
//
// Each chart redraws itself when its container changes width.

'use strict';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(name, attrs = {}, parent) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (parent) parent.append(node);
    return node;
}

function text(parent, x, y, value, attrs = {}) {
    const t = el('text', { x, y, ...attrs }, parent);
    t.textContent = value;
    return t;
}

// --- Tooltip (one for the whole page) ---------------------------------------
let tip = null;

function showTip(anchorRect, value, label) {
    if (!tip) {
        tip = document.createElement('div');
        tip.className = 'chart-tip';
        tip.setAttribute('role', 'status');
        document.body.append(tip);
    }
    const v = document.createElement('strong');
    v.textContent = value;
    const l = document.createElement('span');
    l.textContent = label;
    tip.replaceChildren(v, l);
    tip.hidden = false;
    const box = tip.getBoundingClientRect();
    const x = Math.min(window.innerWidth - box.width - 8, Math.max(8, anchorRect.left + anchorRect.width / 2 - box.width / 2));
    const above = anchorRect.top - box.height - 8;
    tip.style.left = `${x}px`;
    tip.style.top = `${above > 8 ? above : anchorRect.bottom + 8}px`;
}

function hideTip() {
    if (tip) tip.hidden = true;
}

// --- Redraw on resize ---------------------------------------------------------
const drawers = new WeakMap();
const resizer = new ResizeObserver((entries) => {
    // Next frame: redrawing inside the callback can resize the box again.
    requestAnimationFrame(() => { for (const e of entries) drawers.get(e.target)?.(); });
});

function mount(container, draw) {
    if (!drawers.has(container)) resizer.observe(container);
    drawers.set(container, draw);
    draw();
}

function niceStep(range) {
    const raw = range / 3;
    const p = 10 ** Math.floor(Math.log10(raw || 1));
    return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) || p * 10;
}

// --- Line chart -----------------------------------------------------------------
// points: [{ x: number, y: number|null, color?: css, tip?: [value, label] }]
// options:
//   height, xDomain [min, max], yDomain [min, max] (else from the data),
//   yTicks: true for 3 gridlines with labels,
//   dots: draw every point as a dot (results); else only the last one,
//   endLabel: text after the last point (live values),
//   reference: { y, label }: dashed line across the plot (an average),
//   empty: text shown when there is no point.
function lineChart(container, points, options = {}) {
    mount(container, () => drawLine(container, points, options));
}

function drawLine(container, points, o) {
    const width = container.clientWidth;
    const height = o.height || 140;
    if (!width) return;
    const data = points.filter((p) => p.y != null);
    if (!data.length) {
        const empty = document.createElement('div');
        empty.className = 'chart-empty';
        empty.style.height = `${height}px`;
        empty.textContent = o.empty || 'No data';
        container.replaceChildren(empty);
        return;
    }

    const pad = { top: 12, right: o.endLabel ? 64 : 12, bottom: o.xLabels ? 22 : 8, left: o.yTicks ? 32 : 8 };
    const [x0, x1] = o.xDomain || [Math.min(...data.map((p) => p.x)), Math.max(...data.map((p) => p.x))];
    let [y0, y1] = o.yDomain || [Math.min(...data.map((p) => p.y)), Math.max(...data.map((p) => p.y))];
    if (!o.yDomain) {
        const step = niceStep(Math.max(4, y1 - y0));
        y0 = Math.floor((y0 - step / 2) / step) * step;
        y1 = Math.ceil((y1 + step / 2) / step) * step;
    }
    const sx = (x) => pad.left + (x1 === x0 ? (width - pad.left - pad.right) / 2 : ((x - x0) / (x1 - x0)) * (width - pad.left - pad.right));
    const sy = (y) => pad.top + (1 - (y - y0) / (y1 - y0 || 1)) * (height - pad.top - pad.bottom);

    const svg = el('svg', { class: 'chart', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img' });
    if (o.title) el('title', {}, svg).textContent = o.title;

    if (o.yTicks) {
        const step = niceStep(y1 - y0);
        for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) {
            el('line', { class: 'chart-grid', x1: pad.left, x2: width - pad.right, y1: sy(v), y2: sy(v) }, svg);
            text(svg, pad.left - 6, sy(v) + 4, v, { class: 'chart-axis', 'text-anchor': 'end' });
        }
    } else {
        el('line', { class: 'chart-grid', x1: pad.left, x2: width - pad.right, y1: height - pad.bottom, y2: height - pad.bottom }, svg);
    }
    for (const l of o.xLabels || []) {
        text(svg, sx(l.x), height - 6, l.label, { class: 'chart-axis', 'text-anchor': l.anchor || 'middle' });
    }

    if (o.reference != null) {
        const y = sy(o.reference.y);
        el('line', { class: 'chart-ref', x1: pad.left, x2: width - pad.right, y1: y, y2: y }, svg);
        text(svg, width - pad.right, y - 5, o.reference.label, { class: 'chart-axis', 'text-anchor': 'end' });
    }

    // Area wash + line, broken where a value is missing.
    let path = '';
    let area = '';
    let run = [];
    const flush = () => {
        if (!run.length) return;
        path += run.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
        if (!o.dots) {
            area += `M${sx(run[0].x).toFixed(1)},${sy(y0)}` +
                run.map((p) => `L${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('') +
                `L${sx(run.at(-1).x).toFixed(1)},${sy(y0)}Z`;
        }
        run = [];
    };
    for (const p of points) {
        if (p.y == null) flush();
        else run.push(p);
    }
    flush();
    if (area) el('path', { class: 'chart-area', d: area }, svg);
    el('path', { class: 'chart-line', d: path }, svg);

    const marks = o.dots ? data : [data.at(-1)];
    for (const p of marks) {
        el('circle', { class: 'chart-dot', cx: sx(p.x), cy: sy(p.y), r: 5, style: p.color ? `fill: ${p.color}` : '' }, svg);
    }
    if (o.endLabel) {
        const last = data.at(-1);
        text(svg, sx(last.x) + 10, sy(last.y) + 4, o.endLabel, { class: 'chart-value' });
    }

    // Crosshair: snaps to the nearest point, anywhere in the plot.
    const cross = el('line', { class: 'chart-cross', y1: pad.top, y2: height - pad.bottom, visibility: 'hidden' }, svg);
    const hit = el('rect', { class: 'chart-hit', x: pad.left, y: 0, width: Math.max(1, width - pad.left - pad.right), height, tabindex: 0 }, svg);
    let focusIndex = data.length - 1;
    const pointAt = (i) => {
        const p = data[i];
        cross.setAttribute('x1', sx(p.x));
        cross.setAttribute('x2', sx(p.x));
        cross.setAttribute('visibility', 'visible');
        const r = svg.getBoundingClientRect();
        showTip({ left: r.left + sx(p.x) - 4, top: r.top + sy(p.y) - 4, width: 8, height: 8, bottom: r.top + sy(p.y) + 4 }, ...(p.tip || [String(p.y), '']));
    };
    hit.addEventListener('pointermove', (e) => {
        const r = svg.getBoundingClientRect();
        const mx = e.clientX - r.left;
        let best = 0;
        data.forEach((p, i) => { if (Math.abs(sx(p.x) - mx) < Math.abs(sx(data[best].x) - mx)) best = i; });
        focusIndex = best;
        pointAt(best);
    });
    const leave = () => { cross.setAttribute('visibility', 'hidden'); hideTip(); };
    hit.addEventListener('pointerleave', leave);
    hit.addEventListener('blur', leave);
    hit.addEventListener('focus', () => pointAt(focusIndex));
    hit.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        focusIndex = Math.max(0, Math.min(data.length - 1, focusIndex + (e.key === 'ArrowLeft' ? -1 : 1)));
        pointAt(focusIndex);
    });
    if (o.onPick) hit.addEventListener('click', () => o.onPick(data[focusIndex]));

    container.replaceChildren(svg);
}

// --- Column chart -----------------------------------------------------------------
// items: [{ label, value: number|null, color, tip: [value, label], highlight? }]
// The highlighted column (today) gets its value on the cap; the others in
// the tooltip.
function columnChart(container, items, options = {}) {
    mount(container, () => drawColumns(container, items, options));
}

function drawColumns(container, items, o) {
    const width = container.clientWidth;
    const height = o.height || 130;
    if (!width) return;
    const pad = { top: 20, bottom: 22 };
    const max = o.max || Math.max(1, ...items.map((i) => i.value || 0));
    const slot = width / items.length;
    const barW = Math.min(24, slot * 0.6);
    const base = height - pad.bottom;
    const sy = (v) => base - (v / max) * (base - pad.top);

    const svg = el('svg', { class: 'chart', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img' });
    if (o.title) el('title', {}, svg).textContent = o.title;
    el('line', { class: 'chart-grid', x1: 0, x2: width, y1: base, y2: base }, svg);

    items.forEach((item, i) => {
        const cx = slot * i + slot / 2;
        const g = el('g', { class: 'chart-col', tabindex: 0, 'aria-label': `${item.label}: ${item.tip?.[0] ?? item.value}` }, svg);
        el('rect', { class: 'chart-hit', x: slot * i, y: 0, width: slot, height }, g);
        if (item.value == null) {
            el('rect', { class: 'chart-col-empty', x: cx - barW / 2, y: base - 2, width: barW, height: 2, rx: 1 }, g);
        } else {
            const top = sy(item.value);
            const h = Math.max(4, base - top);
            const r = Math.min(4, barW / 2, h);
            // Rounded top, square bottom on the baseline.
            const x = cx - barW / 2;
            const y = base - h;
            el('path', {
                class: 'chart-col-bar',
                d: `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + barW - r}Q${x + barW},${y} ${x + barW},${y + r}V${base}Z`,
                style: `fill: ${item.color}`,
            }, g);
            if (item.highlight) text(g, cx, y - 6, String(item.value), { class: 'chart-value', 'text-anchor': 'middle' });
        }
        text(g, cx, height - 6, item.label, { class: `chart-axis${item.highlight ? ' is-strong' : ''}`, 'text-anchor': 'middle' });
        const show = () => {
            const rect = g.querySelector('.chart-col-bar, .chart-col-empty').getBoundingClientRect();
            showTip(rect, ...(item.tip || [String(item.value), item.label]));
        };
        g.addEventListener('pointerenter', show);
        g.addEventListener('focus', show);
        g.addEventListener('pointerleave', hideTip);
        g.addEventListener('blur', hideTip);
    });
    container.replaceChildren(svg);
}

module.exports = { lineChart, columnChart, hideTip };
