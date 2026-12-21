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
- **One-sentence idea:** Digital stress is still little known and hard to keep track of: LESS
  helps you improve your digital habits with small daily tips.
- **Challenge category** (choose one or more):
  - [ ] Best Overall Human-Sensing App
  - [ ] Best Game or Interactive Experience
  - [ ] Best Accessibility or Wellbeing Use
- **Presage signals used** (at least one, live): [x] heart rate  [x] breathing  [x] HRV  [x] expressions (blinking, face presence)
- **How the app reacts to the signals:** a live coach (see §3.3) – breathing break paced on your own
  breathing, 20-20-20 eye reminder from the blink rate, real-break reminder from face presence, and
  the heart in the top bar colored by the live tension level and beating at your heart rate.
- **Music / Spotify integration:** no (removed)

The app must **react meaningfully** to the live signals: a signal must change
something visible or audible in the experience, not just be shown as a number.

---

## 2. Tech stack

| Component | Choice |
|---|---|
| Platform | Desktop – **Electron** (≥ 28) |
| Runtime | **Node.js 24 LTS** (minimum 20) |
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

### 3.2 Signal detection
- Run SmartSpectra on the webcam stream and read at least one live signal.
- Handle the states: initializing, face not detected, low light, unreliable signal, API key error.
  Show the user clear messages ("Move closer to the camera", "More light needed").
- Show the signal value in real time (also needed for the demo video).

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
- [ ] Without consent the camera never turns on
- [ ] At least one live Presage signal is read and shown in real time
- [ ] The signal changes the experience in a visible or audible way
- [ ] No medical wording in the interface, the README or the post
- [ ] No keys or tokens in the repository (check the git history too)
- [ ] Common errors handled with clear messages
- [ ] Consent and Data Handling section present and complete
- [ ] Demo video recorded

---

## 9. Challenge judging criteria (keep in mind)

1. **Use of the technology**: deep, visible integration of the Presage signals
2. **Usability and UX**
3. **Originality and creativity**

---

## 10. To be checked

- The full official rules have not been read:
  https://dev.to/page/presage-2026-12-09-contest-rules
- Rules and FAQ: https://dev.to/challenges/presage-2026-12-09
