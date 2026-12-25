# Changelog

What changed, newest first. Add a line under "Next" in every pull request that people using the apps would notice.

## Next

- Electric guitar, playing with a pick: alternate picking is the standard, so down and up strokes take turns on every string. After a pause the hand starts with a downstroke, and slow chords are all strummed down.
- Electric guitar: the picking hand swings from the wrist, slow strokes swing further than fast ones, and the pick lifts over the strings it doesn't play. The 3D view marks each stroke with the usual signs, ⊓ for down and V for up; the switch is "Picking-hand letters". The "Picking hand" view looks from below, where the pick can be seen.
- Guitar and electric: a progress bar while a recording is transcribed, with the step it is on. The piano app already had one.
- Classical guitar: index, middle and ring finger never pluck twice in a row, at any speed and in broken chords too, unless a chord leaves no free finger or the video shows it. The thumb helps out on the lower strings.
- Electric guitar, playing with fingers: the hand follows the same rule.
- 3D hands: the thumb sweeps over its strings when it plays two at once, instead of jumping, and reaches the third string. Quick notes before a note, on other strings, are plucked by fingers taking turns.
- Classical guitar: new transcriptions alternate the right-hand fingers. Runs take turns between index and middle, and broken chords keep one finger on each string. The 3D hand plucks with the same fingers. They are still suggestions, marked as unchecked.
- Classical guitar and bass: a right-hand finger you pick yourself, or that was seen in the video, stays when you change the tuning. On bass, the fingers now keep taking turns after such a change.
- Classical guitar: comes with a demo piece, *Lágrima* by Francisco Tárrega, with fingering for both hands. It has no recording; the synth guitar plays it.
- Electric: the guitar's hands can play with a pick or with fingers. The switch is under Display, below Hands. With fingers, the app chooses thumb and fingers for the notes itself. The pick hand has a new, more natural grip.
- All three apps: a normal refresh always loads the newest page after an update. Before, the browser could keep an old one, and the app stayed empty.
- Guitar and electric: the check of strings and fingers can be done by Claude, ChatGPT (Astra) or Gemini. If the AI stops halfway, the app now says so.
- `setup.bat` installs everything the three apps need on a Windows computer, in one step.
- The electric app works without the classical app.
- All three apps are in one GitHub repository.
- The classical and the electric app use the same hand engine. Each app only describes the shape of its own instrument.

## 2026-12-22

**Classical guitar**
- 7 strings, other tunings and a capo, with buttons at the top of the page.
- More playing marks: tremolo, rasgueado, rolled chord, rest stroke, accent, grace notes and taps on the body.
- Realistic 3D hands. They stay out of the guitar's wood, and the fingers no longer overlap.
- New look for exported PDFs, in the style of printed classical guitar editions.
- Compose: import, playing marks, repeats, export, the 3D guitar and warnings for passages that are hard to play.
- Practice tools: video in sync, tempo raise per loop, muting voices, metronome, count-in, rhythm patterns and left-handed view.

**Electric guitar and bass**
- First version: 3D electric guitar and bass, pedalboard, amps and speakers, bends and palm mutes, and three demos.
- Copies the tone of a recording onto the pedals and amp.

**Piano**
- First version: transcribes piano recordings, with corrections and export to PDF, MusicXML and MIDI.

## 2026-12-21

**Classical guitar**
- First version: transcription from a video, an editor, and score and tab that follow the music.
- 3D guitar with lit notes and finger numbers.
- Synthesized nylon-string sound, and a new dark layout.
- Compose: writing and playing your own scores.
