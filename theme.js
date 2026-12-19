// theme.js
//
// Light / dark theme. Sets data-theme on <html>; the colors of each theme are
// the --ui-* variables in ui.config.css. Loaded in <head>, before the page is
// drawn, so the right theme shows from the first frame.

'use strict';

(() => {
    const KEY = 'theme';
    const root = document.documentElement;
    const saved = localStorage.getItem(KEY);

    // Until the user chooses, follow the system.
    root.dataset.theme = saved === 'dark' || saved === 'light'
        ? saved
        : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

    document.addEventListener('DOMContentLoaded', () => {
        const toggle = document.getElementById('theme-switch');
        const sync = () => toggle.setAttribute('aria-checked', String(root.dataset.theme === 'dark'));
        toggle.addEventListener('click', () => {
            root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
            localStorage.setItem(KEY, root.dataset.theme);
            sync();
        });
        sync();
    });
})();
