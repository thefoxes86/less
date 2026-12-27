# LESS

**Hours at the computer slip by unnoticed: LESS helps you build better everyday habits
with small tips at the right moment.**

LESS is a desktop app (Electron) built on the
[Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra). While you work,
it reads live signals from your webcam (breathing, heartbeat and its rhythm, blinking, face
presence and expressions) and turns them into a gentle live coach and a daily view of your
pace at the computer.

Built for the [Presage SmartSpectra SDK Challenge](https://dev.to/challenges/presage-2026-12-09).
Prize category: **Best Accessibility or Wellbeing Use** (and the overall award, which covers every entry).

> LESS is about everyday habits at the computer. **This is not a medical device and does not
> provide diagnoses.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home_dark.png">
  <img src="docs/screenshots/home_light.png" alt="Home: choose a measurement plan, today's pace, last 7 days and the tip of the day">
</picture>

<table>
<tr>
<td width="50%">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/mesure_dark.png">
  <img src="docs/screenshots/mesure_light.png" alt="Measure: live heartbeat, breathing, blinks and mood from the SmartSpectra SDK, with a Rest your eyes suggestion">
</picture>

**Measure**: live values from the SDK, signal quality, "Camera on" with Stop, and a suggestion
triggered by a low blink rate.

</td>
<td width="50%">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/exercise_dark.png">
  <img src="docs/screenshots/exercise_light.png" alt="Rest your eyes: a 20-second look-away exercise showing the live blink rate">
</picture>

**Rest your eyes**: the 20-20-20 exercise, opened from the suggestion, with the live blink rate.

</td>
</tr>
<tr>
<td width="50%">

<img src="docs/screenshots/camera-consent.png" alt="Consent screen: what is captured, what it is for, what is saved and sent, SDK telemetry off">

**Consent**: shown before the camera is ever used.

</td>
<td width="50%">

<img src="docs/screenshots/consent-data-page.png" alt="Your data: withdraw consent, optional local history, delete history">

**Your data**: withdraw consent, opt-in local history, delete history.

</td>
</tr>
</table>

<!-- Demo video: link here -->

## What LESS does

- **Live coach**: reacts to your signals while you work:
  - **Breathing break**: when your heartbeat and breathing stay busier than your own
    resting values for a few minutes, LESS suggests a guided breathing exercise that starts
    at your own breathing pace and slowly brings it down, then shows the before → after.
  - **Rest your eyes (20-20-20)**: when you blink less than usual for a while, LESS reminds
    you to look away for 20 seconds.
  - **Real breaks**: after 50 minutes in front of the screen without a break, LESS reminds
    you to get up. Five minutes away counts as a break.
  - **Live heart in the top bar**: colored by how busy your signals are right now and beating
    at your measured heartbeat.
- **Measurement plans**: Quick Look (1 hour), Focus Block (4 hours), Full Day, Full Week or
  Always on, each ending with a report.
- **Automatic pause**: when you leave the desk the recording pauses, and it resumes when you
  are back.
- **Daily pace**: a 0–100 score (Easy, Steady, Busy, Very busy) from your signals compared with
  your own resting values, your mood through the day and your habits (longest stretch without
  a break, screen time, evening use), with a trend and small daily tips.
- **Mood**: every minute LESS shows the mood most compatible with your signals (calm, focused,
  tired…). It is a heuristic, not a reading of what you feel.
- **Clear errors**: missing or rejected API key, no webcam, camera permission denied, camera busy,
  no network: each shows what to do.

The window can be reduced to the heart icon in the system tray: the measurement keeps
running in the background and reminders arrive as system notifications.

## Requirements

| Requirement | Notes |
| --- | --- |
| Operating system | Linux x64/ARM64 (Ubuntu 22.04 or newer), Windows x64, macOS on Apple Silicon. Intel Macs are not supported by the SDK. |
| Node.js 22.12+ | Node 24 LTS recommended. Needed by Electron 43. |
| A webcam | Built-in or USB. |
| A Presage API key | From <https://physiology.presagetech.com/>. |
| Network | The SDK checks the API key with Presage's servers. |

## Install and run

```bash
git clone https://github.com/thefoxes86/less.git
cd less
npm install
cp .env.example .env     # then put your API key in .env
npm start
```

`.env` holds a single line:

```
SPECTRA_API_KEY=your-key
```

`.env` is excluded from git. The key can also be set in the shell environment instead.

`npm install` downloads the SDK and its native runtime for every platform, so it is large.
`npm start` bundles the renderer with esbuild and launches Electron.

### Ubuntu 24.04 and newer: Electron sandbox

Recent Ubuntu releases restrict unprivileged user namespaces, so Electron falls back to its
SUID sandbox helper and stops at launch with:

```
The SUID sandbox helper binary was found, but is not configured correctly.
```

Fix it once (repeat after reinstalling Electron):

```bash
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
npm start
```

Or, for local development only, start without the Chromium sandbox:

```bash
npm run start:dev
```

### VS Code terminals

VS Code integrated terminals export `ELECTRON_RUN_AS_NODE=1`, which makes Electron run as
plain Node and the app exit immediately. Launch with it cleared:
`env -u ELECTRON_RUN_AS_NODE npm start`, or use another terminal.

## Trying LESS (for the judges)

Tip: the suggestions appear only when your signals call for them. To try every exercise right
away, start LESS in demo mode: `npm run start:demo` (Linux, without the Chromium sandbox), or
`LESS_DEMO=1 npm start`. In demo mode all the suggestion tiles are shown while a measurement
runs, the pace score needs 1 measured minute instead of 15, and **Stop** ends the plan and opens
its results right away (instead of waiting for the end of the plan). The live values and the
reminders are unchanged.

1. Start LESS and read the consent screen. Choose **I agree** (the local history can stay off).
2. On **Home**, pick a plan, for example **Quick Look**. The camera turns on, "Camera on"
   appears with a Stop button, and the live values (breathing, heartbeat) appear on **Measure**.
3. Sit in front of the camera with your face centered and enough light; the badge and hints
   tell you if you need to move.
4. Watch the heart in the top bar change color and beat with your heartbeat.
5. On **Measure**, the **Suggestions** card offers **Breathe**, **Rest your eyes** or
   **Neck & shoulders** when your signals call for them; open one to try the guided exercise.
6. Get up and leave the desk for about 10 seconds: the recording pauses; come back and it resumes.
7. Stop the plan to see its report in **Results**.
8. **Habits** shows the daily pace, trend and tips.
9. In **What to measure → Your data** you can withdraw consent or delete the history.

## Consent and Data Handling

**Asking for consent.** At startup, until you have agreed, LESS shows a consent
screen before the camera is ever used. It explains what is captured, why, what is
saved and what is sent, with "I agree" and "I don't agree". Without consent every
action that needs the camera (starting or resuming a plan, trying the camera)
brings the screen back, and the camera stays off. The Electron main process
enforces it too: it refuses the camera unless consent is on, and never grants the
microphone ([consent.js](consent.js), [main.js](main.js)).

**While the camera is on.** "Camera on" with a Stop button is shown on every page of
the window; when the window is hidden, the heart in the system tray shows that
monitoring is running and its menu can stop it. The camera also stays on during the
automatic pause, to notice when you are back.

**Withdrawing consent.** What to measure → Your data → Withdraw consent. The camera
and any measurement stop immediately. History already saved stays until you delete it.

**What is captured.** Webcam video of face and chest (no audio), from which the
SmartSpectra SDK derives heartbeat and how its rhythm varies (including the SDK's index of
that rhythm), breathing, blinking, talking and facial expression. LESS never saves images or video.

**Storage and retention.** By default nothing measured is written to disk: results stay in
memory and are gone when LESS closes. If you turn on "Keep a history on this
computer" (off by default), LESS saves one row of averages per minute, plus the times
of sessions and plans, in an unencrypted SQLite file, `heartbeat.db`, in the app's
user-data folder (`~/.config/LESS` on Linux, `~/Library/Application Support/LESS` on
macOS, `%APPDATA%\LESS` on Windows). It has no expiry. Your choices are kept in
`consent.json` in the same folder; the theme and reminder settings are also local.

**Deletion.** What to measure → Your data → Delete history removes the whole
database, including copies left by earlier versions of the app. Turning the history
off stops saving but keeps what is already there. CSV files you exported are yours to
delete.

**Sharing and third parties.** LESS has no servers, accounts or analytics, and uses no
AI services (the SDK's optional AI insights are not used). The Presage SmartSpectra SDK
contacts Presage's servers to check the API key. Presage describes the vitals as
computed on the device; its [privacy policy](https://api.physiology.presagetech.com/privacypolicy)
also allows it to collect vital signs and use them for research, and says how to ask for deletion.

**SDK telemetry: off.** The SDK sends session summaries and device diagnostics by
default; LESS turns this off with `enableTelemetry: false` in [renderer.js](renderer.js).
See [SDK telemetry and privacy](https://github.com/Presage-Security/SmartSpectra/blob/main/docs/telemetry-and-privacy.md).

LESS is about everyday habits at the computer. This is not a medical device and does not
provide diagnoses.

## Project structure

| File | Purpose |
| --- | --- |
| [main.js](main.js) | Main process: window, tray, IPC, loads `.env`, grants the camera only with consent. |
| [preload.js](preload.js) | Preload script, exposes the app APIs to the renderer through `contextBridge`. |
| [consent.js](consent.js) | Camera consent and history choice, saved locally by the main process. |
| [db.js](db.js) | Local SQLite storage (in memory unless the history is on). |
| [renderer.js](renderer.js) | Renderer entry: SDK lifecycle, live values, recording, plans, reports. Bundled by esbuild. |
| [errors.js](errors.js) | Maps SDK and camera errors to clear messages with what to do. |
| [coach.js](coach.js), [coach-ui.js](coach-ui.js), [coach.config.js](coach.config.js) | Live coach: reminder logic, exercises and their parameters. |
| [wellbeing.js](wellbeing.js), [stress.config.js](stress.config.js) | Daily pace score, calibration on your resting values, tips. |
| [emotion-classifier.js](emotion-classifier.js), [emotions.config.js](emotions.config.js) | Mood most compatible with the signals. |
| [plans.config.js](plans.config.js) | Measurement plans. |
| [charts.js](charts.js) | Live and history charts. |
| [index.html](index.html), [styles.css](styles.css), [ui.config.css](ui.config.css), [theme.js](theme.js) | Interface and themes. |
| [docs/presage-app-specs.md](docs/presage-app-specs.md) | Development spec and challenge checklist. |

The renderer runs with `contextIsolation: true` and `nodeIntegration: false`.

## Package for distribution

```bash
npm run dist:linux   # Linux   → dist/*.AppImage (Ubuntu 22.04+)
npm run dist:win     # Windows → dist/*.exe (NSIS installer)
npm run dist:mac     # macOS   → dist/*.dmg (Apple Silicon)
```

A single `npm install` brings the SDK's native runtime for every platform, and
electron-builder copies only the target's package into each installer
(`extraResources` in [package.json](package.json)), outside `app.asar` so the native
libraries can load. At runtime [main.js](main.js) points `SMARTSPECTRA_CAPI_PATH` there.
Cross-building needs the usual electron-builder tooling (`wine` for Windows, `docker` for the
AppImage, a macOS host for a signed `.dmg`). On macOS,
[build/entitlements.mac.plist](build/entitlements.mac.plist) grants camera access and allows the
SDK's libraries under the hardened runtime.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `The SUID sandbox helper binary was found, but is not configured correctly` (Linux) | Ubuntu 24.04+ restricts user namespaces, so Electron needs its sandbox helper owned by root. | See [Ubuntu 24.04 and newer](#ubuntu-2404-and-newer-electron-sandbox). |
| "API key missing" or "API key not accepted" in the app | API key missing or wrong. | Put `SPECTRA_API_KEY=your-key` in the `.env` file in the app folder, then restart. |
| App exits immediately with `Cannot read properties of undefined (reading 'whenReady')` or `Cannot find module 'electron'` | `ELECTRON_RUN_AS_NODE=1` is set, common in VS Code terminals. | `env -u ELECTRON_RUN_AS_NODE npm start`, or use another terminal. |
| `Failed to load device keys` in the terminal with **Heart** on | Your API key is not enabled for the heart metrics. | Turn **Heart** off in "What to measure" before starting, or use a key provisioned for them. |
| Crash on launch (macOS) with `Library validation failed` | The hardened runtime rejected the SDK's unsigned libraries. | Check that `build/entitlements.mac.plist` includes `com.apple.security.cs.disable-library-validation`, or re-sign the libraries. |
| `LoadLibrary failed` (Windows) | Native package missing from the build. | For a packaged app, check that `resources/smartspectra/` contains the DLLs; for development, run `npm install` again. |

## Credits

- [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra)
  (`@smartspectra/node-sdk`): all the live signals.
- The app started from the SDK's Electron quickstart sample and was substantially rewritten.
- [Electron](https://www.electronjs.org/), [esbuild](https://esbuild.github.io/),
  [electron-builder](https://www.electron.build/).

## License

[MIT](LICENSE). The SmartSpectra SDK is distributed under its own terms.
