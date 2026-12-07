# Decisions log

Every project decision, when it was made, and why. When a decision changes, don't delete the old row: mark it as replaced and add a new row explaining what changed and why.

| Date | Area | Decision | Reason |
|---|---|---|---|
| 2026-12-06 | Code | Plain HTML, CSS, JavaScript ES modules. No framework, no build step, no dependencies | Every file stays readable for a beginner |
| 2026-12-06 | Workflow | After the first commit, never commit directly to `main`; every change goes through a branch and a pull request. Merge once checks pass | Gives a review step before anything reaches `main` |
| 2026-12-06 | Platform | Web app added to the Home Screen | No Xcode or App Store wanted |
| 2026-12-06 | Repo | Public, named `longhaul` | Free GitHub Pages. Holds only generic programs and code |
| 2026-12-06 | Hosting | GitHub Pages from `main` | Same as the other apps |
| 2026-12-06 | Data | IndexedDB on the device behind one `store.js`. Export and import a backup file | Safari can clear storage; history must survive |
| 2026-12-06 | Personal data | Never in the repo, commits or PRs. Starting weights arrive by importing a file on the phone | Public repo |
| 2026-12-06 | Units | lb per dumbbell. Loads limited to what the plates can make (settings: handle weight, plate pairs, max) | Matches the lifter's equipment |
| 2026-12-06 | Exercise examples | Short written cues plus original simple line drawings | Photo dataset image rights are unclear and the repo is public |
| 2026-12-06 | Testing | `node --test` for logic. GitHub Actions on every PR from Phase 1. Driven in a real browser at each phase gate | Catch problems early |
| 2026-12-06 | Repo | Public is fine | Owner decision |
| 2026-12-06 | Devices | iPhone and an iPad. The phone is nearby with the screen on during a workout, so the player keeps the screen awake | Owner decision |
| 2026-12-06 | Voice | Spoken intro per exercise (what it is, weight, reps) plus one form tip. Should sound like a good AI voice. Voice source is an open question | Owner decision |
| 2026-12-06 | Sounds | Countdown beeps, last-3-seconds chime for rest and sets, hold-time ticks for timed moves, a halfway cue | Owner decision |
| 2026-12-06 | Features | Keep weekly rings, personal records, a calendar of sessions, and a post-workout summary | Owner decision |
| 2026-12-06 | Exercises | Jumps are OK. Barbell is left out: dumbbells and bench only | Owner decision |
| 2026-12-06 | Icon | Dumbbell with a sunrise (`icons/icon.svg`) | Owner decision |
| 2026-12-06 | Updates | Visible way to get the newest version ("Check for updates" in Settings); the app also updates itself when reopened | Owner decision |
| 2026-12-06 | Two devices | Usable on iPhone and iPad with the same history. Phase 2 ships file backup and restore. Automatic sync is Phase 5 and needs the owner's choice of method | Owner decision |
| 2026-12-06 | Audio | All sound goes through one `audio.js` so the method can change. Phase 0 tests which method lets cues play over a podcast on the phone | Biggest technical risk |
| 2026-12-06 | Voice source | Recorded clips made offline with an open text-to-speech model, played with a volume boost. The built-in browser voice is only a fallback: it was too quiet over a podcast and sounded poor | Owner test on the phone |
| 2026-12-07 | Two devices | Automatic sync (Phase 5): each device encrypts the whole export with a key derived from a 20-character secret code (AES-GCM via WebCrypto) and swaps it through a small self-hosted Worker in `sync-server/` that stores only ciphertext. Merge is the existing later-`updatedAt`-wins import. Server address and code stay in `localStorage` on each device; the workout in progress never syncs. Sync is off until the owner turns it on, so by default the app still makes no outside requests | The server cannot read the data, the address is typed in Settings rather than kept in the public repo, no dependencies |
| 2026-12-07 | Redesign | Picture-led screens with shared pieces in `src/ui.js` (picture tiles, strips, progress bars, badges, drawn SVG icons). The player shows a large crossfading start/end picture, very large target type, one primary action, and a fixed Back / Pause / Skip bar; Pause opens a full-screen sheet and survives closing the app | Easier to follow mid-set from a distance, on phone and tablet |
| 2026-12-07 | Programs | Progress is kept per program: switching resumes where it stopped, restarting from session 1 is a separate confirmed action, and a finished run records `completions` and `lastCompletedAt`. Old records without `completions` count a finished run as 1 | Never lose another program's progress; Today never dead-ends after a finish |
| 2026-12-07 | Program pictures | Each program card uses its first lift with a picture that no earlier program already uses | Most programs start with the same lift, so the list looked identical |
| 2026-12-07 | Look ("Studio, picture first") | Replaces the green, cream and amber palette. Page `#101418`, panels `#1c232b`, white text, muted `#93a0ad`, one coral accent `#ff8a5c` (main button, small uppercase labels, key highlights; dark text on it). Tokens live once in `styles.css`. Pictures sit on light blue `#d8effd`, measured from the pictures' own background so there is no seam. The player picture runs edge to edge across the top with the progress over it and a short fade into the page; cards on Today and Programs lead with a wide picture banner. Numbers sit in chips. No outlines, no side stripes, no gradients other than the picture fade. The app icon uses the same colours | Owner chose direction C from a mockup: the picture leads, calmer and more modern |
| 2026-12-07 | Settings layout | Sound and rest length first, then equipment (its detail folded); sync, backup and starting weights are folded cards; About last with the RepDB credit always visible | Settings had grown long; the everyday choices come first |
