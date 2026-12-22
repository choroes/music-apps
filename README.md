# Music apps

Three apps that turn a recording into sheet music and help you practise it. They run on your own computer and open in your browser.

| Folder | App | What it is for |
| --- | --- | --- |
| [`guitar/`](guitar/) | Classical guitar | Solo classical and Brazilian guitar with 6 or 7 strings |
| [`electric/`](electric/) | Electric guitar and bass | The same player and editor, with pedals, amps and speakers |
| [`piano/`](piano/) | Piano | Turns a solo piano recording into two-hand sheet music |

![The classical guitar app with its 3D guitar, moving hands, score and tab](docs/images/classical.jpg)

## What the apps do

**Classical guitar, and electric guitar and bass**

- **Transcribe:** paste a YouTube link and get a first draft with score, tab, strings and fingering. Notes the app is unsure about are marked, so you know what to check.
- **Play along:** the score, a 3D guitar with moving hands and the video follow the music together. Listen to the recording, the built-in synth or both.
- **Practise:** change the speed, loop measures, raise the tempo on every loop, and use the metronome or a rhythm pattern. There is a left-handed view too.
- **Change the guitar:** other tunings, a capo, and 7 strings in the classical app.
- **Compose:** write your own music, or import Guitar Pro and MusicXML files.
- **Export:** PDF, Guitar Pro, MusicXML and MIDI from Compose.

The electric app adds a pedalboard with 14 pedals, amps and speakers, and can set them to sound close to a recording.

**Piano**

- Open an audio or video file of solo piano. The app finds the notes, splits them between the hands, and lets you correct them.
- Export PDF, MusicXML and MIDI.

A transcription is a first draft, not a finished score. Rhythm and fingering need the most checking.

## Install

You need a 64-bit Windows 10 or 11 computer, about 5 GB of free space, and an internet connection. 8 GB of memory is enough.

1. At the top of this page on GitHub, press **Code**, then **Download ZIP**.
2. Right-click the ZIP and choose **Extract All**. Pick a folder outside OneDrive, such as your user folder.
3. Open the extracted folder and double-click `setup.bat`. If Windows warns you about an unknown app, choose **More info**, then **Run anyway**.
4. Wait until it says **Ready**. It downloads about 1 GB, so the time depends on your connection.

Setup installs one Python with everything the three apps need, and the models that find the notes. It all stays inside this folder: nothing is installed in Windows itself, and deleting the folder removes everything. If setup stops halfway, start `setup.bat` again.

The classical guitar app opens with a demo, *Lágrima* by Francisco Tárrega, played by the synth guitar. Use **New from link** to transcribe a video, or open Compose to write or import a score. The electric app comes with three demos.

If YouTube links stop working one day, run `setup.bat` again. It fetches the newest YouTube downloader.

To get a newer version of the apps, close them, download the ZIP again and extract it over the old folder. Your songs and the installed parts stay.

Keep the whole folder together. The guitar and electric apps share files in `shared/` and don't work when they are copied out alone.

## Start an app

Double-click `start.bat` in the app's folder. A black window opens, and then the app opens in your browser. Close the black window to stop the app.

| App | Address |
| --- | --- |
| Classical guitar | http://127.0.0.1:8765 |
| Piano | http://127.0.0.1:8770 |
| Electric guitar and bass | http://127.0.0.1:8775 |

Only your own computer can open these addresses.

## Let an AI check the fingering

This is optional, and only for the guitar and electric apps. After the app has found the notes, an AI can look at still pictures from the video and correct strings and fingers. In **New transcription**, choose **Model, then an AI check**, and then the AI you have:

| AI | What you need | Install it, in PowerShell | Then sign in with |
| --- | --- | --- | --- |
| Claude | A paid Claude plan, and [Claude Code](https://code.claude.com/docs/en/setup) | `irm https://claude.ai/install.ps1 \| iex` | `claude auth login` |
| ChatGPT, with Astra | ChatGPT Plus or higher, and [Codex](https://learn.chatgpt.com/docs/non-interactive-mode) | `irm https://chatgpt.com/codex/install.ps1 \| iex` | `codex login` |
| Gemini | A Google account, and [Antigravity CLI](https://antigravity.google/docs/cli/reference/) | `irm https://antigravity.google/cli/install.ps1 \| iex` | `agy login` |

Restart the app after installing one. A free Google account has a small weekly limit, so a long piece may not be checked to the end. If that happens, the app says so and keeps what was checked.

Each AI uses its own standard model, which its maker changes from time to time. In Codex that was Astra in December 2026.

## Your music stays with you

Your songs are saved in the `pieces` and `scores` folders of each app. Git ignores those folders, so recordings and transcriptions never end up in this repository. The exceptions are the demos: three short pieces in the electric app, which were written for it, and *Lágrima* in the classical app, whose composer died in 1909.

Only use recordings that you are allowed to download. If you choose an AI check, still pictures from the video are sent to the AI you pick, under its maker's privacy terms. Everything else stays on your computer.

## More

- [CHANGELOG.md](CHANGELOG.md): what changed and when
- [CONTRIBUTING.md](CONTRIBUTING.md): how to make a change
- [docs/how-it-works.md](docs/how-it-works.md): how the code is organised
- [THIRD-PARTY.md](THIRD-PARTY.md): the open-source work the apps are built on

## License

[MIT](LICENSE). The libraries, fonts and hand model from other projects keep their own licenses, listed in [THIRD-PARTY.md](THIRD-PARTY.md).
