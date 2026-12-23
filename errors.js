// errors.js
//
// Turns the errors the app can meet (missing API key, camera, network, SDK)
// into words for the user: what happened and what to do about it. No DOM here:
// renderer.js shows the result in the banner and in the camera test.

'use strict';

const { SmartSpectraErrorCode: Code } = require('@smartspectra/node-sdk/renderer');

// retry: whether "Try again" can help without restarting the app.
const ERRORS = {
    missingKey: {
        title: 'API key missing',
        message: 'LESS needs a Presage API key to measure. Add the line SPECTRA_API_KEY=your-key to the .env file in the app folder, then restart LESS.',
        retry: false,
    },
    invalidKey: {
        title: 'API key not accepted',
        message: 'Presage did not accept the API key. Check SPECTRA_API_KEY in the .env file, then restart LESS.',
        retry: false,
    },
    noCredit: {
        title: 'No credit left',
        message: 'The credit of your Presage API key is used up. Check your account at physiology.presagetech.com, then try again.',
        retry: true,
    },
    metricNotAllowed: {
        title: 'Measurement not included in your API key',
        message: 'Your API key does not cover everything you chose to measure. Turn off Heart or Face in "What to measure", then try again.',
        retry: true,
    },
    offline: {
        title: 'No internet connection',
        message: 'LESS needs the internet to start measuring. Check your connection, then try again.',
        retry: true,
    },
    network: {
        title: 'Presage cannot be reached',
        message: 'Check your internet connection, and any firewall or VPN, then try again.',
        retry: true,
    },
    server: {
        title: 'Presage is not responding',
        message: 'The problem is on the Presage service, not on your computer. Try again in a few minutes.',
        retry: true,
    },
    stalled: {
        title: 'The measurement is not starting',
        message: 'It is taking too long. A slow connection or a firewall can be the cause: check them, then try again.',
        retry: true,
    },
    noCamera: {
        title: 'No camera found',
        message: 'Connect a webcam, or turn on the one in your computer (some have a switch or a key for it), then try again.',
        retry: true,
    },
    cameraDenied: {
        title: 'Camera access denied',
        message: 'LESS is not allowed to use the camera. Allow it in the privacy settings of your computer, then try again.',
        retry: true,
    },
    cameraBusy: {
        title: 'The camera cannot be opened',
        message: 'Another app may be using it. Close video calls and other camera apps, then try again.',
        retry: true,
    },
    cameraLost: {
        title: 'Camera disconnected',
        message: 'The camera stopped working, so the measurement was stopped. Reconnect it, then try again.',
        retry: true,
    },
    lowFrameRate: {
        title: 'The camera is too slow',
        message: 'There are too few images per second to measure. Add more light, close heavy apps, then try again.',
        retry: true,
    },
    unknown: {
        title: 'The measurement stopped working',
        message: 'Something unexpected happened. Try again; if it keeps happening, restart LESS.',
        retry: true,
    },
};

// getUserMedia rejections (DOMException names).
const BY_NAME = {
    NotFoundError: 'noCamera',
    OverconstrainedError: 'noCamera',
    NotAllowedError: 'cameraDenied',
    SecurityError: 'cameraDenied',
    NotReadableError: 'cameraBusy',
    AbortError: 'cameraBusy',
};

const BY_CODE = {
    [Code.kAuthenticationFailed]: 'invalidKey',
    [Code.kCreditExhausted]: 'noCredit',
    [Code.kNetworkError]: 'network',
    [Code.kServerError]: 'server',
    [Code.kInputUnavailable]: 'cameraBusy',
    [Code.kMetricNotAuthorized]: 'metricNotAllowed',
    [Code.kSustainedLowFrameRate]: 'lowFrameRate',
};

// Without a connection these are most likely just a consequence of it.
const OFFLINE_KINDS = new Set(['invalidKey', 'network', 'server', 'stalled', 'unknown']);

function kindOf(err) {
    if (Object.hasOwn(ERRORS, err.kind ?? '')) return err.kind;
    if (BY_NAME[err.name]) return BY_NAME[err.name];
    if (BY_CODE[err.code]) return BY_CODE[err.code];
    // The SDK's startup watchdog, or no answer from the main process.
    if (err.code === 'SMARTSPECTRA_IPC_TIMEOUT' || /stalled at Starting/i.test(err.message || '')) return 'stalled';
    return 'unknown';
}

// err: an Error, a DOMException, the SDK's { code, message }, or { kind } with
// a key of ERRORS. Returns { kind, title, message, retry, detail }; detail is
// the technical text, '' when there is none.
function describeError(err, { online = true } = {}) {
    let kind = kindOf(err);
    if (!online && OFFLINE_KINDS.has(kind)) kind = 'offline';
    // DOMException.code is an old numeric code that would read as an SDK one.
    const id = BY_NAME[err.name] ? err.name : err.code ? `code ${err.code}` : '';
    return { kind, ...ERRORS[kind], detail: [id, err.message].filter(Boolean).join(': ') };
}

module.exports = { describeError };
