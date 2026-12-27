# Development spec – App for the Presage SmartSpectra SDK Challenge (Round Two)

> Document for the agent developing the application. It contains the challenge constraints, the tech
> stack, the mandatory requirements and the acceptance criteria. Sections marked **[TO BE DEFINED]**
> must be completed by the user before development, or agreed with them.
>
> Last updated: 2026-12-21

---

## 0. Deadline and hard constraints

- **Submission deadline: December 27, 2026, 23:59 PST (December 28, 08:59 Italian time).**
  Plan the work so that the working app, the demo video and the README are ready
  **by December 26**.
- **Individual**, **new** project (do not reuse projects submitted in earlier rounds).
- **No medical claims**: the app must not diagnose, treat, make medical decisions or
  present itself as a medical device. Allowed wording: "wellbeing", "relaxation",
  "awareness", "game". Forbidden: "diagnosis", "treatment", "reduces anxiety", "detects diseases".
- **No hidden monitoring**: the camera turns on only after explicit consent,
  and the user must always be able to see that it is on.
- **No secrets in the repository**: API keys and tokens live in `.env` (excluded from git);
  include `.env.example`.

---

## 1. Application concept [TO BE DEFINED]

- **App name:** LESS
- **One-sentence idea:** Hours at the computer slip by unnoticed: LESS helps you build better
  everyday habits with small tips at the right moment.
- **Challenge category** (chosen 2026-12-24): **Best Accessibility or Wellbeing Use**.
  - "Best Overall Human-Sensing App" is not chosen: every valid entry is judged for it.
  - "Best Game or Interactive Experience" is not entered: LESS is not a game.
  - Several categories can be listed, but an entry wins at most one prize.
- **Presage signals used** (at least one, live): [x] heart rate  [x] breathing  [x] HRV  [x] expressions (blinking, face presence)
- **How the app reacts to the signals:** a live coach (see §3.3) – breathing break paced on your own
  breathing, 20-20-20 eye reminder from the blink rate, real-break reminder from face presence, and
  the heart in the top bar colored by the live tension level and beating at your heart rate.
- **Music / Spotify integration:** no (removed)
- **Main features (as built):** measurement plans with a pace report (§3.5), automatic pause
  when you leave the desk (§3.5), the most compatible emotional state minute by minute (§3.6),
  a daily digital-stress score with tips (§3.7), and the live coach (§3.3).

The app must **react meaningfully** to the live signals: a signal must change
something visible or audible in the experience, not just be shown as a number.

---

## 2. Tech stack

| Component | Choice |
|---|---|
| Platform | Desktop – **Electron** (≥ 28) |
| Runtime | **Node.js 24 LTS** (minimum 22.12, required by Electron 43) |
| Presage SDK | `@smartspectra/node-sdk` (npm) |
| Starting point | the `electron-quickstart` example in the SmartSpectra repo |
| Development system | Ubuntu (Linux x64, glibc ≥ 2.35) |

References:
- SDK: https://github.com/Presage-Security/SmartSpectra
- Node/Electron guide: https://github.com/Presage-Security/SmartSpectra/blob/main/nodejs/README.md
- Documentation: https://smartspectra.presagetech.com
- SDK telemetry and privacy: `docs/telemetry-and-privacy.md` in the SmartSpectra repo
- Model limitations: `docs/model-cards-and-limitations.md` in the SmartSpectra repo
- Presage API key: https://physiology.presagetech.com
- Presage MCP server (setup help): https://mcp.presagetech.com/mcp

Platforms supported by the Node SDK: Linux x64/ARM64, Windows x64, macOS Apple Silicon
(Intel Macs are not supported). Document this in the README.

---

## 3. Functional requirements

### 3.1 Consent and camera (mandatory)
- At startup, **before** accessing the camera, show a consent screen that explains:
  what data is captured, what it is used for, whether it is saved or sent, and the SDK telemetry.
- "I agree" / "I don't agree" buttons. Without consent the camera does **not** turn on.
- An always-visible indicator while the camera is on, with a button to stop it.
- Consent can be withdrawn from the settings.
- In Electron: handle the camera permission request with `session.setPermissionRequestHandler`
  (allow only `media`, and only after consent in the app).
- Implementation notes:
  - The consent screen appears at the first launch and whenever consent has not been given (or was
    withdrawn). Every path that turns on the camera goes through it: starting a plan on Home or
    Measure, "Try the camera" in "What to measure", and the coach exercises that use the live signals.
  - The choice is saved locally (main process). `setPermissionRequestHandler` grants `media` only if
    it is video-only, comes from the bundled `file://` page **and** consent is on, so the
    camera stays off even if the renderer has a bug.
  - Withdrawing consent stops any running measurement and the camera, and returns to the consent
    screen when you next try to measure.
  - The screen also asks whether to keep the local history (§3.4): off by default.
  - The heart in the top bar, the tray icon and the "Stop" button stay visible while the camera
    is on, also when the window is reduced to the icon.
- **Status (2026-12-22): implemented** (`consent.js`, `main.js`, consent section of `renderer.js`).
  The coach exercises never turn on the camera themselves: they only use a measurement already running.

### 3.2 Signal detection
- Run SmartSpectra on the webcam stream and read at least one live signal.
- Handle the states: initializing, face not detected, low light, unreliable signal, API key error.
  Show the user clear messages ("Move closer to the camera", "More light needed").
- Show the signal value in real time (also needed for the demo video).
- Status: the SDK validation codes are shown to the user (badge and hints). Errors
  (missing or rejected API key, no webcam, camera permission denied, camera busy or disconnected,
  no network) show a banner with what to do and, when it can help, "Try again" (`errors.js`).

### 3.3 Reacting to the signals (live coach)
Logic in `coach.js`, parameters in `coach.config.js`, UI in `coach-ui.js`. All values are averaged
over 60 s and compared with the user's own resting values (calibration in `stress.config.js`);
every reminder needs its condition to hold for a while, has a lower exit threshold (hysteresis)
and a cooldown.
1. **Breathing break** – tension (heart rate, breathing, HRV, stress index vs resting values) ≥ 0.5,
   or breathing ≥ resting + 5/min, for 3 min → reminder. The exercise starts at the user's own
   breathing pace and slows it to 6 breaths/min in ~75 s; at the end it shows breathing and heart
   rate before → after. Cooldown 30 min.
2. **Rest your eyes (20-20-20)** – blink rate ≤ 9/min for 5 min → 20-second look-away. Cooldown 20 min.
3. **Real breaks** – face in front of the camera for 50 min without a break → reminder, repeated
   every 15 min; no face for 5 min counts as a break and restarts the count (same numbers as the
   daily score).
4. **Live heart in the top bar** – colored by the live tension level (calm → very tense) and
   beating at the measured heart rate; the tooltip and menu show level, bpm and breaths/min.
- With the window in the background a reminder is a system notification; clicking it opens the
  exercise. Each reminder (and the beating heart) can be turned off in "What to measure".
- Manual buttons on Measure ("Breathe for a minute", "Rest your eyes") for the demo.

### 3.4 Data and privacy
- By default, **do not save** biometric data to disk and do not send it to your own servers.
- If a session history is saved, keep it local only, with a button to delete it.
- Decide on and document the SDK telemetry (leave it on and declare it, or turn it off
  as described in `docs/telemetry-and-privacy.md`).
- What the app stores when the history is on: one row per monitored minute in SQLite
  (`heartbeat.db` in the app's userData folder, `db.js`) with averaged heart rate, breathing, HRV,
  stress index and the dominant emotional state. Never images or video.
- Status (2026-12-22): implemented. The history is opt-in; when off, the same database lives in
  memory, so results (and open plans, multi-day ones included) are lost when the app closes.
  "Delete history" is in "What to measure". SDK telemetry is **off** (`enableTelemetry: false`).

### 3.5 Measurement plans and recording
- Plans offered as cards on Home (`plans.config.js`): **Quick Look** (1 hour), **Focus Block**
  (4 hours), **Full Day** (1 day), **Full Week** (1 week), **Always on** (ongoing, no end).
  Each one ends with a report (Results): pace score, busy minutes, trend, busiest and
  calmest moment. Multi-day plans give a score per day.
- Wording (2026-12-22): the plans were renamed from "Fast Check-up" and "Continuous monitoring"
  with the wording review (§0, §3.7). Use the new names in the README, the video and the post.
- While recording, the window can be reduced to the heart icon in the top bar; the measurement
  continues in the background.
- **Automatic pause:** no face for 10 s (including the "face too low" code the SDK reports when you
  stand up) pauses the recording: the partial minute is saved and the clock stops. The face seen
  continuously for 3 s resumes it. Short glances away don't count.

### 3.6 Emotional state
- Every minute the app picks the **most compatible** state (calm, focused, tired, stressed,
  anxious…) from heart rate, breathing, HRV, stress index, blinks, talking and facial expression
  (`emotions.config.js`, `emotion-classifier.js`).
- Heuristic reference values, not clinical criteria: the interface must present it as
  "most compatible state", never as a reading of what the user feels.

### 3.7 Wellbeing: daily digital-stress score
- Daily score 0–100 (`wellbeing.js`, parameters in `stress.config.js`) from three components:
  physiology compared with the user's own resting values, share of minutes in negative or tired
  states, and habits (longest stretch without a break, screen time, evening use).
- A trend over the last days and small daily tips.
- The physiology is calibrated on the user's own calm values; until there is enough history the
  report says it is still calibrating.
- Wording (2026-12-22): the interface speaks only of everyday habits at the computer. The score is
  the **pace** (Easy, Steady, Busy, Very busy), burnout risk is **Weekly rhythm**, the emotional
  state is the **mood**, heart rate is the **heartbeat**; HRV and the stress index are not shown.
  Use the same words in the README, the video and the post. The names used in the code and in the
  database are unchanged and never shown.

---

## 4. Non-functional requirements

- Starts with `npm install` and `npm start` after filling in `.env`.
- Clear, readable interface; usability and UX are one of the three judging criteria.
- Error handling without crashes (no webcam, wrong API key, no network).
- Organized code: main process, preload with `contextBridge`, renderer.
  `contextIsolation: true`, `nodeIntegration: false`.
- Third-party open-source code only if credited in the README and substantially modified.

---

## 5. Expected repository structure

```
/
├── README.md
├── LICENSE
├── .env.example        # SPECTRA_API_KEY=
├── .gitignore          # includes .env, node_modules, dist
├── package.json
├── src/
│   ├── main/           # Electron main process, permissions, local storage
│   ├── preload/
│   └── renderer/       # UI, consent, signal display
└── docs/
    └── screenshots/
```

### README contents
1. Description of the app and challenge category
2. Screenshots / GIF and link to the demo video
3. Requirements (operating system, Node, webcam, Presage account)
4. Step-by-step installation and startup
5. `.env` configuration (how to get the Presage API key)
6. Instructions for the judges (how to try the app)
7. **Consent and Data Handling** section (see §6)
8. Disclaimer: "This is not a medical device and does not provide diagnoses"
9. Credits (SDK, libraries, third-party code)
10. License

---

## 6. "Consent and Data Handling" section (mandatory, in the DEV post too)

It must explain:
- how camera consent is requested and how it is withdrawn;
- what data is captured;
- whether and where it is saved, for how long, and how to delete it;
- whether it is shared or sent to third parties;
- the SmartSpectra SDK telemetry (on or off);
- the use of external services (any AI services or network calls besides the SDK).

---

## 7. Submission material

- [ ] **Public** repository with the complete README
- [ ] **Demo video** (2–4 minutes recommended): consent → live detection with the value visible →
      the app reacting to the signal change → short explanation of privacy.
      The SDK and the live signal must be clearly recognizable.
- [ ] Draft of the **DEV post** using the official template, tags `#presagechallenge` `#devchallenge`
- [ ] (Optional) Transcript of the agent session for dev.to/agent_sessions/new,
      **cleaned** of keys, tokens and personal data

---

## 8. Acceptance criteria

- [ ] The app starts on Ubuntu by following only the README
- [x] Without consent the camera never turns on
- [ ] At least one live Presage signal is read and shown in real time
- [ ] The signal changes the experience in a visible or audible way
- [ ] No medical wording in the interface, the README or the post
- [ ] No keys or tokens in the repository (check the git history too)
- [ ] Common errors handled with clear messages
- [ ] Consent and Data Handling section present and complete (README done, DEV post missing)
- [ ] Demo video recorded

---

## 9. Challenge judging criteria (keep in mind)

1. **Use of the technology**: deep, visible integration of the Presage signals
2. **Usability and UX**
3. **Originality and creativity**

---

## 10. To be checked

- Consent, privacy and submission rules checked on 2026-12-22; general rules
  (https://dev.to/page/official-hackathon-rules) read on 2026-12-24. Key points: individual entry,
  one per participant, in English; development started in the entry period (first commit
  2026-12-15, period from 2026-12-09); credit prior work (the SDK quickstart); no license
  required; categories are optional and several can be listed, but only one prize can be won;
  "Best Overall" is judged on all entries, not chosen; an agent session upload must be made public. Contest rules:
  https://dev.to/page/presage-2026-12-09-contest-rules
- Rules and FAQ: https://dev.to/challenges/presage-2026-12-09

---

## 11. What is missing (checked against the code on 2026-12-22)

In priority order:
1. ~~**Consent** (§3.1)~~: done.
2. ~~**History** (§3.4)~~: done, opt-in with "Delete history".
3. ~~**Telemetry** (§3.4, §6)~~: done, turned off and documented.
4. ~~**README** (§5, §6)~~: rewritten for LESS. Still missing: screenshot files, demo video link.
5. ~~**Files**~~: `.env.example`, `LICENSE` (MIT), `docs/screenshots/` added (screenshots still to take).
6. ~~**Errors** (§3.2)~~: done (`errors.js`).
7. ~~**Wording** (§3.7)~~: done.
8. ~~**Challenge category** (§1)~~: Best Accessibility or Wellbeing Use.
9. ~~**`package.json`**~~: `@smartspectra/node-sdk` pinned to 3.5.0, `engines.node >= 22.12.0`.
10. **Submission** (§7): demo video, DEV post, rules (§10).
11. Optional: move the code into `src/main|preload|renderer` (§5).
