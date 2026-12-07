# longhaul

A simple, private strength and mobility coach that runs in the browser, for one adult lifter.
It is meant to be added to an iPhone Home Screen and to work offline.
It will pick weights from the lifter's own history, count sets and rests, and speak each step.
Built with plain HTML, CSS, and JavaScript. No framework, no build step, no outside requests.
Phase 0 (this version) is only an audio test page, to learn which audio method lets cues play over a podcast.

**Live:** https://glee-builds.github.io/longhaul/

## Preview locally

From this folder, run:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000 in a browser. Press `Ctrl+C` in the terminal to stop the server.
Run the tests with `node --test "tests/*.test.mjs"` (plain `node --test` also picks up `src/audio-test.js` by its name, so point it at the folder).
