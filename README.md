# longhaul

A simple, private strength and mobility workout log that runs in the browser, for one adult lifter.
It is meant to be added to an iPhone Home Screen and to work offline.
It plans each session and picks weights from the lifter's own history, shows pictures and form cues for every exercise, and the lifter ticks off sets at their own pace. No sound.
Built with plain HTML, CSS, and JavaScript. No framework, no build step, no outside requests.

**Live:** https://glee-builds.github.io/longhaul/

## Preview locally

From this folder, run:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000 in a browser (the app is at `/`). Press `Ctrl+C` in the terminal to stop the server.
Run the tests with `node --test "tests/*.test.mjs"`.

## Credits

Exercise pictures in `images/exercises/`: [Exercise data by RepDB (repdb.co)](https://repdb.co), used under the RepDB free tier license (in-app use with attribution). They are not covered by this repo's own license and may not be redistributed as a dataset.
