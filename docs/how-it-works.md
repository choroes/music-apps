# How it works

Each app is a small Python server (`server.py`) that only answers your own computer, and a plain web page in `app/`. There is no build step: edit a file and reload.

## Folders

| Path | Contents |
| --- | --- |
| `guitar/`, `electric/`, `piano/` | One app each: Python files at the top, page files in `app/` |
| `shared/` | Page files used by both the guitar and the electric app |
| `shared/hands.js`, `shared/hands/` | The hand engine, and the hand's 3D model and skin |
| `shared/assistants.py` | The AI apps that can check fingering. Python, used by both servers |
| `shared/vendor/` | Other people's libraries and fonts, unchanged |
| `tools/` | Scripts for developers; the apps never run them |
| `setup.bat`, `setup/` | The Windows setup, explained in [setup/README.md](../setup/README.md) |

The guitar and electric servers look for a page file in `app/` first, and then in `shared/`. So `shared/hands.js` is loaded as `./hands.js`. A file with the same name in `app/` would hide the shared one, so don't add one.

The servers send every page file in full each time and never answer "not modified". File dates can't be trusted: a copied, unzipped or downloaded file can be newer and still carry an earlier date.

The electric app began as a copy of the classical app. Files with the same name in `guitar/` and `electric/` are similar but not identical: a fix in one usually has to be made in the other too, by hand.

## From a recording to a score

1. `jobs.py` downloads the video, or reads the file in the piano app, and runs the steps one after another.
2. `detect.py` finds the notes with a neural network, in short sections so that it fits in little memory.
3. `transcribe.py` works out beat, key, voices, strings and fingers. It puts a flag on every note it is unsure of.
4. `hand_check.py` (optional, guitar and electric) lets an AI compare the fingering with pictures from the video. `shared/assistants.py` knows how to ask each one: Claude Code, Codex (ChatGPT) or Antigravity CLI (Gemini).
5. `engrave.py` draws the score with LilyPond, for the screen and for PDF.

The page asks `/api/job` how far the job is. `detect.py` prints `PROGRESS` and a percentage, and `jobs.py` passes it on as `part`. In the guitar and electric apps, `part` is about the current step only, and is empty while that is unknown; `step` and `steps` say which step it is.

## Files in the guitar and electric apps

| File | What it does |
| --- | --- |
| `app/app.js` | The player: score, moving line, correcting notes |
| `app/practice.js` | Video, metronome, rhythm patterns, practice tools |
| `app/synth.js` | The sound: `Nylon` in guitar, `Electric` in electric |
| `app/view3d.js` | The 3D instrument, and `shape()`, which describes it to the hands |
| `app/compose.*`, `app/score.js`, `app/import.js`, `app/export.js` | The Compose section |
| `compose.py`, `sheet.py` | Saving scores, and their PDF |
| `retune.py` | Changing tuning, number of strings or capo |
| `electric/app/rig.js`, `rigview.js`, `match.js` | Pedals and amps, the pedalboard, copying a recording's tone |
| `electric/app/instrument.js` | Tunings. The lowest pitches mean a bass |
| `guitar/demos.py`, `electric/demos.py` | Make the demo pieces |

## A piece on disk

A transcription is `pieces/<name>/piece.json`, next to its sound and video. Every save keeps the earlier version in `versions/`. A Compose score is in `scores/`; its format is described at the top of `app/score.js`.

`silent: true` marks a piece without a recording: the app plays only the synth and shows no video. The demos are such pieces.

The classical app's demo is in `guitar/demos/`, not in `pieces/`. A demo is listed after the person's own pieces, and saving a changed one makes a copy in `pieces/` that is used from then on. Keep demos out of `guitar/pieces/`: that folder can be a link to songs kept elsewhere, and Git would replace the link.

- `pitch` is what sounds: tuning + capo + fret. Frets count from the capo.
- Key, chord names and accidentals are stored as written, without the capo.
- `flags` holds doubts about a note. Never drop a doubt silently.
- `tech` holds playing marks: `h` slur, `sl` slide, `v` vibrato, `nh` and `ah` harmonics, `st` staccato, `x` dead note, `pm` palm mute, `ac` accent, `ap` rest stroke, `arp` rolled chord, `ras` rasgueado, `tr` tremolo. The electric app adds `b` and `bh` for bends and `tp` for taps.
- `grace` holds small notes before a note, and `hits` on the piece holds taps on the body.

## Rules that are easy to break

- **Timing of marks:** `sounds()` in `app.js` and `shared/hands.js` use the same times for tremolo, rasgueado, rolled chords and grace notes. Change both together.
- **Hands:** the engine knows no particular guitar. Everything about the instrument comes in through `shape()` in each `view3d.js`. Test a change to `hands.js` in both apps. With `pick` on in `shape()` the right hand holds a pick; otherwise `pluck()` can choose a finger for notes that have none. Those fingers are only for the 3D view and are never saved in a piece.
- **Pick strokes:** `strokes()` in `shared/hands.js` decides down or up from the notes alone. The hand and the signs in the 3D view both use it, so they always agree. The strokes are not saved in a piece or printed in the score.
- **Right-hand fingers:** `right_hand()` in `transcribe.py` works on the whole piece at once, because taking turns depends on the notes before. i, m and a must not repeat unless the video shows it or a chord needs it; `pluck()` in `shared/hands.js` follows the same rule for the electric guitar. Never call it for one moment only. A letter with no `rh` flag was picked by a person or seen in the video; `chosen()` finds those, and they must stay as they are.
- **Capo:** `server.py` gives `engrave.py` pitches with the capo already taken off. Don't take it off again.
- **LilyPond on Windows:** it misreads some decimal numbers and drops some tab notes. `engrave.py` works around both; keep those lines.
- **Shared classes:** Compose also uses `Guitar3D` from `view3d.js` and the synth. Check Compose after changing them.
- **Memory:** the apps are meant to run on a laptop with 8 GB of memory and no graphics card.
- **AI check:** the AI may only look at the pictures it is given. Keep commands, writing files and the web switched off for every one in `assistants.py`, and check every answer in `hand_check.py`.
- **Model files:** they are opened with `weights_only=True`, so that a model file can never run code.
