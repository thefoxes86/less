// splash.js
//
// Start-up screen: the LESS heart beats in the middle of the window with the
// name below it, then both are swallowed downwards, the app shows up and the
// heart pops back in at the logo's place in the sidebar. Plain script (not
// bundled), loaded before the renderer.
//
// With "reduce motion" turned on in the system, the screen just fades out.

'use strict';

(() => {
    const splash = document.getElementById('splash');
    if (!splash) return;

    const MIN_MS = 4200;   // keep the beating heart on screen at least this long
    const SINK_MS = 1100;  // heart and name swallowed downwards
    const POP_MS = 700;    // heart reappears as the sidebar logo
    const FADE_MS = 700;   // reduced motion: the splash only fades out
    const t0 = performance.now();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

    document.body.classList.add('is-splashing');

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const loaded = document.readyState === 'complete'
        ? Promise.resolve()
        : new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));

    function finish() {
        document.body.classList.remove('is-splashing');
        splash.remove();
    }

    async function run() {
        await loaded;
        await wait(Math.max(0, MIN_MS - (performance.now() - t0)));

        const heart = splash.querySelector('.splash-heart');
        const logo = document.querySelector('.sidebar .logo');
        if (reduce || !heart || !logo || !heart.animate) {
            splash.classList.add('is-leaving');
            await wait(FADE_MS);
            return finish();
        }

        // Stop the beat where it is, then swallow heart and name downwards:
        // a small lift, then they drop, stretch and shrink into the bottom.
        const beatNow = getComputedStyle(heart).transform;
        heart.classList.add('is-still');
        const mark = splash.querySelector('.splash-mark');
        const drop = window.innerHeight * 0.6;

        splash.classList.add('is-sinking');   // background starts to fade
        heart.animate(
            [{ transform: beatNow && beatNow !== 'none' ? beatNow : 'none' }, { transform: 'none' }],
            { duration: 150, fill: 'forwards' },
        );
        await mark.animate(
            [
                { transform: 'translateY(0) scale(1, 1)', opacity: 1, offset: 0 },
                { transform: 'translateY(-18px) scale(1.04, 0.96)', opacity: 1, offset: 0.22 },
                { transform: `translateY(${drop * 0.45}px) scale(0.7, 1.25)`, opacity: 0.9, offset: 0.7 },
                { transform: `translateY(${drop}px) scale(0.05, 0.6)`, opacity: 0, offset: 1 },
            ],
            { duration: SINK_MS, easing: 'cubic-bezier(0.55, 0, 0.75, 0.2)', fill: 'forwards' },
        ).finished;

        finish();

        // The heart comes back as the logo: grows from nothing with a small bounce.
        await logo.animate(
            [
                { transform: 'scale(0)', opacity: 0 },
                { transform: 'scale(1.25)', opacity: 1, offset: 0.6 },
                { transform: 'scale(0.92)', offset: 0.8 },
                { transform: 'scale(1)', opacity: 1 },
            ],
            { duration: POP_MS, easing: 'ease-out' },
        ).finished;
    }

    // Never leave the app hidden behind the splash, whatever happens above.
    run().catch(finish);
    setTimeout(() => { if (splash.isConnected) finish(); }, MIN_MS + SINK_MS + 4000);
})();
