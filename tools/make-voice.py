"""Records the app's spoken clips into sounds/voice/ with the open-source Kokoro text-to-speech model.

Usage:
  <kokoro folder>/.venv/bin/python tools/make-voice.py <repo folder> <kokoro folder> [data folder]

The kokoro folder holds kokoro-v1.0.onnx, voices-v1.0.bin and a Python venv with kokoro-onnx,
soundfile and numpy. The optional data folder (default: the repo) is where data/exercises.json and
data/lines.json are read from, for recording a wording change before it lands. Neither the model nor the venv belongs in this repo.
The clip texts come from tools/voice-script.mjs (needs node). Re-runnable: a clip whose text has not
changed is kept, a changed one is recorded again, and a clip no longer in the script is deleted.
sounds/voice/index.json lists every clip with its file, length and text (the text is what decides
whether a clip is up to date, and lets the app match sayText() to a clip).
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

VOICE, SPEED, LANG = "af_heart", 1.0, "en-us"
BITRATE = "48000"  # AAC mono at 24 kHz fails above this
PAD, FADE, PEAK = 0.060, 0.005, 10 ** (-1 / 20)  # 60 ms of silence kept, 5 ms fades, -1 dBFS


def tidy(samples, sr):
    """Trims silence to PAD at each end, peak-normalizes to PEAK, fades in and out."""
    x = np.asarray(samples, dtype=np.float32)
    loud = np.flatnonzero(np.abs(x) > np.abs(x).max() * 0.02)  # about -34 dB under the peak
    pad = int(PAD * sr)
    x = x[max(0, loud[0] - pad): loud[-1] + pad + 1]
    x = x * (PEAK / np.abs(x).max())
    n = int(FADE * sr)
    ramp = np.linspace(0, 1, n, dtype=np.float32)
    x[:n] *= ramp
    x[-n:] *= ramp[::-1]
    return x


def main():
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    repo, kokoro_dir = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    data_root = Path(sys.argv[3]).resolve() if len(sys.argv) == 4 else repo
    out_dir = repo / "sounds" / "voice"
    out_dir.mkdir(parents=True, exist_ok=True)
    script = json.loads(subprocess.run(["node", str(repo / "tools" / "voice-script.mjs"), str(data_root)],
                                       check=True, capture_output=True, text=True).stdout)
    index_path = out_dir / "index.json"
    old = json.loads(index_path.read_text())["clips"] if index_path.exists() else {}

    kokoro = None
    clips, made, kept = {}, 0, 0
    with tempfile.TemporaryDirectory() as tmp:
        for cid, text in script.items():
            m4a = out_dir / f"{cid}.m4a"
            if old.get(cid, {}).get("text") == text and m4a.exists():
                clips[cid] = old[cid]
                kept += 1
                continue
            kokoro = kokoro or Kokoro(str(kokoro_dir / "kokoro-v1.0.onnx"), str(kokoro_dir / "voices-v1.0.bin"))
            samples, sr = kokoro.create(text, voice=VOICE, speed=SPEED, lang=LANG)
            x = tidy(samples, sr)
            wav = Path(tmp) / f"{cid}.wav"
            sf.write(wav, x, sr)
            subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", BITRATE, str(wav), str(m4a)], check=True)
            clips[cid] = {"file": m4a.name, "seconds": round(len(x) / sr, 2), "text": text}
            made += 1
            print(f"  {cid}: {text}")

    removed = [f for f in out_dir.glob("*.m4a") if f.stem not in clips]
    for f in removed:
        f.unlink()
    index_path.write_text(json.dumps({"voice": VOICE, "clips": clips}, indent=1) + "\n")
    size = sum(f.stat().st_size for f in out_dir.glob("*.m4a"))
    print(f"{len(clips)} clips: {made} recorded, {kept} unchanged, {len(removed)} removed; {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
