# Development spec – App for the Presage SmartSpectra SDK Challenge (Round Two)

> Document for the agent developing the application. It contains the challenge constraints, the tech
> stack, the mandatory requirements and the acceptance criteria. Sections marked **[TO BE DEFINED]**
> must be completed by the user before development, or agreed with them.
>
> Last updated: 2026-12-20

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

- **App name:** [TO BE DEFINED]
- **One-sentence idea:** [TO BE DEFINED]
- **Challenge category** (choose one or more):
  - [ ] Best Overall Human-Sensing App
  - [ ] Best Game or Interactive Experience
  - [ ] Best Accessibility or Wellbeing Use
- **Presage signals used** (at least one, live): [ ] heart rate  [ ] breathing  [ ] HRV  [ ] expressions
- **How the app reacts to the signals:** [TO BE DEFINED – e.g. "the Spotify music changes with the heart rate"]
- **Spotify integration:** [ ] yes  [ ] no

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
| Music (optional) | Spotify Web API, OAuth **Authorization Code + PKCE** |

References:
- SDK: https://github.com/Presage-Security/SmartSpectra
- Node/Electron guide: https://github.com/Presage-Security/SmartSpectra/blob/main/nodejs/README.md
- Documentation: https://smartspectra.presagetech.com
- SDK telemetry and privacy: `docs/telemetry-and-privacy.md` in the SmartSpectra repo
- Model limitations: `docs/model-cards-and-limitations.md` in the SmartSpectra repo
- Presage API key: https://physiology.presagetech.com
- Presage MCP server (setup help): https://mcp.presagetech.com/mcp
- Spotify Web API: https://developer.spotify.com/documentation/web-api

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

### 3.3 Reacting to the signals [TO BE DEFINED based on the concept]
- Logic that turns the signals into changes in the experience (game, music, visualization…).
- Apply **smoothing** to the values (e.g. a moving average) and thresholds with hysteresis,
  to avoid constant changes at every fluctuation.

### 3.4 Spotify integration (only if planned)
- Login with **Authorization Code + PKCE**: system browser (`shell.openExternal`), local
  server on `http://127.0.0.1:8888/callback` (Spotify does not accept `localhost`), check
  of the `state` parameter, exchange of the code with `code_verifier`. **No client secret in the app.**
- Automatic access-token renewal with the refresh token (expires after about 1 hour).
- Tokens stored **encrypted** with Electron's `safeStorage`; a "Disconnect Spotify" button that deletes them.
- Minimum scopes needed (e.g. `user-read-private user-read-playback-state user-modify-playback-state`).
- Playback control requires **Spotify Premium** and an active Spotify device:
  handle 403/404 errors with clear messages.
- Do **not** use the endpoints no longer available to new apps: audio features, audio analysis,
  recommendations, related artists, 30 s previews. Track selection must use the app's own logic
  (e.g. preset playlists for a "calm" / "active" state).
- Show the Spotify logo and attribution next to the content; do not download or store audio;
  do not use Spotify data to train models.
- The Web Playback SDK (audio inside the app) does **not** work with standard Electron (Widevine is missing):
  use remote control of an active Spotify device.
- The app is in **Development Mode**: only the accounts added in the Spotify dashboard can log in.
  The app must remain usable **without** Spotify too (fallback with local audio or no music).

### 3.5 Data and privacy
- By default, **do not save** biometric data to disk and do not send it to your own servers.
- If a session history is saved, keep it local only, with a button to delete it.
- Decide on and document the SDK telemetry (leave it on and declare it, or turn it off
  as described in `docs/telemetry-and-privacy.md`).

---

## 4. Non-functional requirements

- Starts with `npm install` and `npm start` after filling in `.env`.
- Clear, readable interface; usability and UX are one of the three judging criteria.
- Error handling without crashes (no webcam, wrong API key, no network, Spotify not connected).
- Organized code: main process, preload with `contextBridge`, renderer.
  `contextIsolation: true`, `nodeIntegration: false`.
- Third-party open-source code only if credited in the README and substantially modified.

---

## 5. Expected repository structure

```
/
├── README.md
├── LICENSE
├── .env.example        # PRESAGE_API_KEY=, SPOTIFY_CLIENT_ID=
├── .gitignore          # includes .env, node_modules, dist
├── package.json
├── src/
│   ├── main/           # Electron main process, Spotify OAuth, permissions
│   ├── preload/
│   └── renderer/       # UI, consent, signal display
└── docs/
    └── screenshots/
```

### README contents
1. Description of the app and challenge category
2. Screenshots / GIF and link to the demo video
3. Requirements (operating system, Node, webcam, Presage account, Spotify Premium if used)
4. Step-by-step installation and startup
5. `.env` configuration (how to get the Presage API key and the Spotify Client ID, redirect URI)
6. Instructions for the judges (how to try the app, note on Spotify in Development Mode)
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
- the use of external services (Spotify: scopes requested, where the tokens are stored; any AI services).

---

## 7. Submission material

- [ ] **Public** repository with the complete README
- [ ] **Demo video** (2–4 minutes recommended): consent → live detection with the value visible →
      the app reacting to the signal change → (Spotify) → short explanation of privacy.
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
- [ ] The app works (in reduced mode) without Spotify too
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
- Spotify's rules change often: check quota, scopes and endpoints in the developer dashboard.
