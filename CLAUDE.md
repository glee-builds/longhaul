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
- **Testing:** Node's built-in test runner: `node --test "tests/*.test.mjs"`.

## Design rules

- Adult app: the kids' app rules in `../CLAUDE.md` do not apply (timers and the system keyboard are fine), except the privacy rule above.
- Phone first, portrait, tap targets at least 48px, real `<button>`s, visible focus.
- Colors (light studio look): page light coral `#fbe3d9`, panel `#fff5f0`, text `#1d1614`, muted `#5f524d`, one coral accent: `#e9582c` for fills (dark text on it) and `#a83810` where coral is text (`--accent-ink`), pictures on light blue `#d8effd`. Use the CSS variables in `styles.css`, never raw colours.
- No sound: the app never plays audio. Nothing moves on by a clock; the lifter paces the workout.

## Repo layout

```
index.html, styles.css     the app page (one <main id="app">, bottom nav) and shared design tokens
styles/<screen>.css        one stylesheet per screen
sw.js, version.json        offline cache and update flow (keep the two versions equal)
manifest.webmanifest       Home Screen install info
icons/                     app icon (svg and png)
data/                      exercises, programs (index.json lists them)
src/app.js                 boot and hash router
src/screens/<name>.js      one file per screen (today, preview, log, summary ...): render(root, ctx) -> optional cleanup
src/ui.js, data.js, update.js   DOM helpers, data loader, update helpers
src/state.js, wake.js      workout state glue and keeping the screen awake
src/engine/, store.js      pure workout logic (including engine/log.js, the workout log) and device storage
tools/                     validate-data.mjs
tests/                     node --test tests
docs/decisions.md          decision log
```

New app files must be added to the PRECACHE list in `sw.js` (a test enforces it) and VERSION bumped in both `sw.js` and `version.json` when shipping.

## Preview locally

`python3 -m http.server 8000`, then open http://localhost:8000.
