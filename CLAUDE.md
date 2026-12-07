# longhaul: working rules for Claude Code

Shared rules for all coding projects are in `../CLAUDE.md`, and they apply here. This file adds this project's rules. The full decision history is in `docs/decisions.md`; when a decision changes, update that file and note why.

## Workflow

- **Never commit directly to `main`.** The first commit was the only exception. All work goes on a branch and reaches `main` through a pull request. Merge once checks pass.
- Model use: cheaper models build (in parallel where tasks don't share files); the planner designs and reviews each phase before it is accepted.

## Locked decisions

- **Code:** plain HTML, CSS, and JavaScript ES modules. No framework, no build step, no dependencies.
- **Repo:** public. Nothing personal goes in any file, commit, branch name, or PR text: no names, emails, weights, workout history, age, or height. Say "the lifter" or "the owner".
- **Hosting:** GitHub Pages from `main`.
- **Data:** on the device only (IndexedDB in later phases). Starting weights arrive by importing a file on the phone, never through the repo.
- **Privacy:** no analytics, no ads, no tracking, no external network requests (no CDNs, web fonts, third-party scripts).
- **Testing:** Node's built-in test runner: `node --test "tests/*.test.mjs"`. (Plain `node --test` treats `src/audio-test.js` as a test file because of its name.)

## Design rules

- Adult app: the kids' app rules in `../CLAUDE.md` do not apply (timers and the system keyboard are fine), except the privacy rule above.
- Phone first, portrait, tap targets at least 48px, real `<button>`s, visible focus.
- Colors (studio look): page `#101418`, panel `#1c232b`, text white, muted `#93a0ad`, one coral accent `#ff8a5c`, pictures on light blue `#d8effd`. Use the CSS variables in `styles.css`, never raw colours.
- Audio must start from a user tap (iOS requirement).

## Repo layout

```
index.html, styles.css     the app page (one <main id="app">, bottom nav) and shared design tokens
styles/<screen>.css        one stylesheet per screen
sw.js, version.json        offline cache and update flow (keep the two versions equal)
audio-test.html/.css       the Phase 0 audio test page, at /audio-test.html
manifest.webmanifest       Home Screen install info
icons/                     app icon (svg and png)
sounds/chime.wav           short chime clip, made by tools/make-chime.mjs
sounds/voice/              recorded voice clips + index.json, made by tools/voice-script.mjs and tools/make-voice.py
data/                      exercises, programs (index.json lists them), spoken lines
src/app.js                 boot and hash router
src/screens/<name>.js      one file per screen: render(root, ctx) -> optional cleanup
src/ui.js, data.js, update.js   DOM helpers, data loader, update helpers
src/state.js, audio.js     workout state glue and all sound
src/engine/, store.js      pure workout logic and device storage
src/audio-test.js          audio test page logic
tools/                     make-chime.mjs, validate-data.mjs
tests/                     node --test tests
docs/decisions.md          decision log
```

New app files must be added to the PRECACHE list in `sw.js` (a test enforces it) and VERSION bumped in both `sw.js` and `version.json` when shipping.

## Preview locally

`python3 -m http.server 8000`, then open http://localhost:8000.
