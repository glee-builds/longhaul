# longhaul

A simple, private strength and mobility coach that runs in the browser, for one adult lifter.
It is meant to be added to an iPhone Home Screen and to work offline.
It will pick weights from the lifter's own history, count sets and rests, and speak each step.
Built with plain HTML, CSS, and JavaScript. No framework, no build step, no outside requests.
The audio test page from Phase 0 is still available at `/audio-test.html`.

**Live:** https://glee-builds.github.io/longhaul/

## Preview locally

From this folder, run:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000 in a browser (the app is at `/`, the audio test at `/audio-test.html`). Press `Ctrl+C` in the terminal to stop the server.
Run the tests with `node --test "tests/*.test.mjs"` (plain `node --test` also picks up `src/audio-test.js` by its name, so point it at the folder).

## Credits

Exercise pictures in `images/exercises/`: [Exercise data by RepDB (repdb.co)](https://repdb.co), used under the RepDB free tier license (in-app use with attribution). They are not covered by this repo's own license and may not be redistributed as a dataset.
