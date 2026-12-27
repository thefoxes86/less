---
title: LESS — a quiet coach that reads your breathing, heartbeat and blinks while you work
published: false
tags: devchallenge, presagechallenge, wellbeing, electron
cover_image:
---

<!--
  DRAFT for the DEV submission. Before publishing:
  - check the template: open the "Submission Template" link on
    https://dev.to/challenges/presage-2026-12-09 and keep its headings and opening line;
  - add the cover image (optional) and the demo video (required);
  - replace every TODO;
  - set published: true.
-->

*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09).*

## What I Built

Hours at the computer slip by unnoticed. You only realize you have not blinked properly,
breathed slowly or stood up when your eyes burn and your shoulders ache.

**LESS** is a desktop app (Electron) that sits in your system tray while you work. With your
consent it uses the webcam and the Presage SmartSpectra SDK to read a few live signals:
breathing, heartbeat and how its rhythm varies, blinking, face presence and expressions.
It compares them with **your own resting values** and nudges you with small, well-timed
suggestions:

- 🫁 **Breathing break**: when your breathing and heartbeat stay busier than your resting values
  for a few minutes, LESS offers a one-minute guided exercise that **starts at your own
  breathing pace** and slowly brings it down to about 6 breaths a minute, then shows
  breathing and heartbeat *before → after*.
- 👀 **Rest your eyes (20-20-20)**: when you blink less than usual for a while (a classic sign
  of staring at a screen), LESS asks you to look far away for 20 seconds.
- 🚶 **Real breaks**: after 50 minutes in front of the screen without a pause, LESS reminds you
  to get up. Five minutes away from the camera counts as a break.
- ❤️ **A live heart in the top bar**: it beats at your measured heartbeat and changes color with
  how busy your signals are right now, so you can glance at it like a clock.

Around the coach there is a small set of tools to understand your habits:

- **Measurement plans**: Quick Look (1 hour), Focus Block (4 hours), Full Day, Full Week or
  Always on, each ending with a report: pace score, busy minutes, trend, busiest and calmest moment.
- **Automatic pause**: stand up and leave the desk, and the recording pauses by itself; sit
  back down and it resumes.
- **Daily pace** (Easy, Steady, Busy, Very busy): a 0–100 score from your signals, your mood
  through the day and your habits (longest stretch without a break, screen time, evening use),
  with a trend and small daily tips.
- **Mood**: every minute LESS shows the mood *most compatible* with your signals
  (calm, focused, tired…). It is a heuristic, not a reading of what you feel.

LESS is about everyday habits at the computer. **It is not a medical device and does not
provide diagnoses.**

![Home: choose a measurement plan, today's pace and the tip of the day](https://raw.githubusercontent.com/thefoxes86/less/main/docs/screenshots/home_light.png)

![Measure: live heartbeat, breathing, blinks and mood from the SmartSpectra SDK, with a Rest your eyes suggestion](https://raw.githubusercontent.com/thefoxes86/less/main/docs/screenshots/mesure_light.png)

![Rest your eyes: the 20-20-20 exercise with the live blink rate](https://raw.githubusercontent.com/thefoxes86/less/main/docs/screenshots/exercise_light.png)

## Demo

<!-- TODO: embed the video. YouTube: {% embed https://www.youtube.com/watch?v=VIDEO_ID %} -->
{% embed TODO_VIDEO_URL %}

In the video: the consent screen, live breathing and heartbeat values from the SDK, the heart
in the top bar reacting, a guided breathing exercise paced on my own breathing, the automatic
pause when I leave the desk, and the privacy controls.

## Code

{% github thefoxes86/less %}

Setup is in the README: `npm install`, put your Presage API key in `.env`
(`SPECTRA_API_KEY=…`, see `.env.example`), then `npm start`. It runs on Linux, Windows and
Apple Silicon Macs; the README also covers the Electron sandbox fix needed on Ubuntu 24.04+.
No login is needed: judges only need their own Presage API key.

## How It Responds to Human Signals

**Signals used, all live from `@smartspectra/node-sdk`:**

| Signal | What LESS does with it |
| --- | --- |
| Breathing rate | Breathing break trigger; the exercise starts at your current pace; before → after |
| Pulse rate | Heart in the top bar beats at it; part of the "busy" level; before → after |
| HRV (and the SDK's index of that rhythm) | Part of the "busy" level, compared with your resting values |
| Blinking | 20-20-20 eye reminder when the blink rate stays low |
| Face presence / validation codes | Automatic pause when you leave; real-break reminder after 50 min |
| Expressions, talking | Inputs to the minute-by-minute mood |

**How it reacts in real time.** The renderer starts the SDK on the webcam `MediaStream`
(`@smartspectra/node-sdk/renderer`) and decodes each `metrics` event with
`@smartspectra/node-sdk/messages`. Values are averaged over 60 seconds and compared with the
user's own resting values, learned from previous days of measurements (until then LESS uses average
values and says it is calibrating). Every reminder needs its condition to hold for a few minutes,
has a lower exit threshold so it does not flicker, and a cooldown so it never nags:

- busy level ≥ 0.5, or breathing ≥ resting + 5 breaths/min, for 3 minutes → breathing break
  (cooldown 30 min);
- blink rate ≤ 9/min for 5 minutes → rest your eyes (cooldown 20 min);
- face present for 50 minutes without a 5-minute break → real break, repeated every 15 minutes.

When the window is in the background, a reminder becomes a system notification that opens the
exercise. The heart in the top bar updates continuously.

**SDK integration details.**

- `validationStatus` codes (no face, face too far / too close / too low, lighting, multiple faces)
  drive a status badge and hints such as "Move closer to the camera". The same codes drive the
  automatic pause: no face for 10 s pauses the recording, the face seen again for 3 s resumes it.
- `processingStatus` and `error` events are mapped to clear messages with what to do
  (missing or rejected API key, no webcam, permission denied, camera busy, no network),
  with a "Try again" button where it helps.
- The metrics requested are chosen per session from the toggles in "What to measure"
  (Breathing always, Heart and Face optional).
- SDK telemetry is turned off with `enableTelemetry: false`.

The app started from the SDK's Electron quickstart sample and was substantially rewritten:
consent flow, coach, plans, history, scoring, mood and interface are new.

## Prize Categories

**Best Accessibility or Wellbeing Use** (and the overall award).

LESS turns live physiological signals into small, consent-based wellbeing habits at the computer:
breathing, resting the eyes and taking real breaks.

## Consent and Data Handling

**Asking for consent.** At startup, until you have agreed, LESS shows a consent screen before
the camera is ever used. It explains what is captured, why, what is saved and what is sent, with
"I agree" and "I don't agree". Without consent every action that needs the camera brings the
screen back, and the camera stays off. The Electron main process enforces it too: it refuses the
camera unless consent is on, only grants video to the app's own bundled page, and never grants
the microphone.

**While the camera is on.** "Camera on" with a Stop button is shown on every page of the window;
when the window is hidden, the heart in the system tray shows that the camera is running and its
menu can stop it. The camera also stays on during the automatic pause, to notice when you are back.

![Consent screen shown before the camera is used](https://raw.githubusercontent.com/thefoxes86/less/main/docs/screenshots/camera-consent.png)

**Withdrawing consent.** What to measure → Your data → Withdraw consent. The camera and any
measurement stop immediately. History already saved stays until you delete it.

**What is captured.** Webcam video of face and chest (no audio), from which the SmartSpectra SDK
derives heartbeat and how its rhythm varies, breathing, blinking, talking and facial expression.
LESS never saves images or video.

**Storage and retention.** By default nothing measured is written to disk: results stay in memory
and are gone when LESS closes. If you turn on "Keep a history on this computer" (off by default),
LESS saves one row of averages per minute, plus the times of sessions and plans, in a local,
unencrypted SQLite file in the app's user-data folder. It has no expiry.

**Deletion.** What to measure → Your data → Delete history removes the whole database. Turning
the history off stops saving but keeps what is already there.

**Sharing and third parties.** LESS has no servers, accounts or analytics, and uses no AI services
(the SDK's optional AI insights are not used). The Presage SmartSpectra SDK contacts Presage's
servers to check the API key. Presage describes the vitals as computed on the device; its
[privacy policy](https://api.physiology.presagetech.com/privacypolicy) also allows it to collect
vital signs and use them for research, and explains how to ask for deletion.

**SDK telemetry: off.** The SDK sends session summaries and device diagnostics by default; LESS
turns this off with `enableTelemetry: false`
([SDK telemetry and privacy](https://github.com/Presage-Security/SmartSpectra/blob/main/docs/telemetry-and-privacy.md)).

## Agent Session

<!-- Optional. If you upload a transcript at https://dev.to/agent_sessions/new :
     remove keys, tokens and personal data first, then click "Make Public"
     (uploads are unlisted by default), and embed it here. Otherwise delete this section. -->

I built LESS with Claude Code as a coding agent: I wrote the spec and made the product and
privacy decisions, and the agent helped with implementation, refactors and reviews.
<!-- TODO: embed or delete -->

## Thanks

Thanks to Presage for the SDK and to the DEV team for the challenge. LESS is open source under
the MIT license.
