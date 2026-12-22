"""Make the demo piece that comes with the app: Lágrima by Francisco Tárrega (1852-1909), long out of copyright.
The notes come from the Mutopia Project's public domain edition (made from the old print by Ildefonso Alier, Madrid),
set for one guitar again; the fingering was chosen for this app. It has no recording. Run once: python demos.py

One text for each measure, items separated by commas: 'voice t d string/fret/finger+string/fret/finger:marks'.
Voices are m (melody), i (inner), b (bass); t and d are in sixteenths. The mark 'z' means that the right hand doesn't pluck,
because a slur sounds the note. The mark Z puts a doubt on the note, and i, m or a names the plucking finger."""
import json
from pathlib import Path
import transcribe as T

VOICE = dict(m='melody', i='inner', b='bass')
TUNING = [64, 59, 55, 50, 45, 40]
DOUBT = 'The sources differ here: C in one, perhaps D in another.'

MAJOR = [
    'm 0 4 1/4/4, b 0 4 4/2/2, i 2 2 2/0/0, m 4 4 1/5/3, b 4 4 4/4/2, i 6 2 2/0/0, m 8 4 1/7/3, b 8 4 4/6/2, i 10 2 2/0/0',
    'm 0 12 1/2/4, b 0 8 4/1/1, i 2 2 2/0/0:m, i 4 2 3/2/3, i 6 2 2/0/0:m, b 8 4 5/2/2, i 10 2 2/0/0:m',
    'm 0 4 1/12/4, b 0 4 4/11/3, i 2 2 3/9/1, m 4 4 1/11/3, b 4 4 4/9/1, i 6 2 3/9/1, m 8 4 1/9/3, b 8 4 4/7/1, i 10 2 2/7/1',
    'm 0 4 1/7/1, b 0 4 4/9/3, m 2 2 2/9/4:i, b 4 8 3/6/2, m 6 2 2/5/1:m, m 8 2 2/7/4:i, m 10 2 1/5/1:m',
    'm 0 4 1/4/1, b 0 4 3/4/1, i 2 2 2/5/2:m, b 4 4 3/3/2, i 4 2 2/2/1, m 6 4 1/2/1, b 8 4 5/2/1, i 10 2 3/2/1+2/4/3',
    'm 0 8 1/0/0, i 0 8 3/1/1, b 0 4 4/2/2, b 4 4 6/0/0',
]
MAJOR = MAJOR[:2] + MAJOR                                              # measures 3 and 4 repeat 1 and 2
MINOR = [
    'm 0 2 1/3/2:sl, i 0 8 2/0/0, b 0 8 6/0/0, m 2 2 1/8/2:m, m 4 2 1/7/1, m 6 2 1/0/0:m, m 8 2 1/2/1:h, i 8 4 3/2/1+2/4/3, b 8 4 5/2/1, m 10 2 1/3/2:z',
    'm 0 12 1/0/0, b 0 12 6/0/0, i 2 2 3/2/2+2/1/1, i 4 2 3/0/0+2/0/0, i 6 2 4/4/4+3/2/2, i 8 2 4/2/2+3/0/0, i 10 2 4/4/3+3/2/1',
    'i 0 4 3/0/0+2/0/0, b 0 4 6/0/0, m 2 2 1/12/4, b 4 4 4/7/1, m 6 2 1/8/2:m, b 8 4 5/9/3, m 10 2 2/10/4:h',
    'm 0 8 2/7/1:z, i 0 8 3/8/2, b 0 8 6/7/1, i 2 2 4/9/3:h, i 4 2 4/10/4:h.z, i 6 2 4/9/3:z, i 8 4 2/0/0, m 10 2 1/2/1:m',
    'm 0 4 1/3/3, b 0 4 4/2/2, i 2 2 2/0/0, m 4 4 1/5/3, b 4 4 4/4/2, i 6 2 2/0/0, m 8 4 1/7/4, b 8 4 4/5/2, i 10 2 2/0/0',
    'm 0 2 1/10/4:h.m, b 0 12 5/0/0, m 2 2 1/8/2:z, m 4 2 1/7/1, m 6 2 2/10/4:m, m 8 2 2/8/2, m 10 2 2/7/1:m',
    'm 0 4 1/0/0, b 0 4 6/3/2, i 2 2 3/0/0+2/0/0, m 4 4 1/2/3, b 4 4 5/0/0, i 6 2 3/2/2, i 6 2 2/1/1:Z, m 8 4 2/0/0, b 8 4 5/2/2, i 10 2 4/1/1+3/2/3',
    'm 0 8 1/0/0, i 0 8 3/0/0, b 0 4 4/2/2, b 4 4 6/0/0',
]
# measure: [(sixteenth, name)] and [(sixteenth, fret, strings)]
CHORDS = ([[(0, 'E')], [(0, 'B7/D#')], [(0, 'E')], [(0, 'B7/D#')], [(0, 'C#m'), (4, 'E/B'), (8, 'F#m/A')], [(0, 'E/B'), (4, 'F#m7/C#')], [(0, 'E/B'), (4, 'F#7/A#'), (8, 'B7')], [(0, 'E')]],
          [[(0, 'Em'), (8, 'B7')], [(0, 'Em')], [(0, 'Em'), (4, 'Am'), (8, 'F#°')], [(0, 'B7')], [(0, 'Em')], [(0, 'Am6')], [(0, 'Em/G'), (4, 'Am6'), (8, 'B7')], [(0, 'Em')]])
BARRES = ([[], [], [], [], [(0, 9, 4), (8, 7, 4)], [(4, 5, 3)], [(0, 4, 3), (4, 2, 5)], []],
          [[(8, 2, 5)], [], [], [(0, 7, 6)], [], [(0, 7, 2)], [], []])

def pluck(voice, i, many):
    """Thumb for the bass, ring finger for the melody, index and middle finger between them."""
    return 'p' if voice == 'b' else 'a' if voice == 'm' else 'im'[i] if many > 1 else 'i'

def piece(pid, title, composer, parts, key, tempo, beats=3):
    """parts: which of the two sections to play, in order."""
    bars = [(s, m) for s in parts for m in range(len((MAJOR, MINOR)[s]))]; b = 60 / tempo; L = beats * 4; N = []
    for k, (s, m) in enumerate(bars):
        for item in (MAJOR, MINOR)[s][m].split(','):
            v, t, d, what = item.split(); what, _, marks = what.partition(':'); marks = marks.split('.') if marks else []; t, d = int(t) + k * L, int(d); chord = what.split('+')
            for i, x in enumerate(chord):
                string, fret, lh = map(int, x.split('/'))
                N.append(dict(t=t, d=d, pitch=TUNING[string - 1] + fret, voice=VOICE[v], string=string, fret=fret, lh=lh, rh='' if 'z' in marks else next((x for x in marks if x in 'ima'), '') or pluck(v, i, len(chord)),
                              on=round(t * b / 4, 4), off=round((t + d) * b / 4, 4), tech=[x for x in marks if x not in 'zZima'], flags=[dict(kind='pitch', why=DOUBT)] if 'Z' in marks else []))
    N.sort(key=lambda n: (n['t'], n['pitch'])); N = [dict(id=f'n{i}', **n) for i, n in enumerate(N)]; T.spell(N, key)
    P = dict(title=title, composer=composer, madeWith='comes with the app', silent=True, cents=0, key=key, time=[beats, 4], tempo=tempo, tuning=TUNING, capo=0, measures=len(bars),
             beatTimes=[round(i * b, 4) for i in range(len(bars) * beats + 1)], beatOffset=0, chords=[dict(t=k * L + t, name=n, flag='') for k, (s, m) in enumerate(bars) for t, n in CHORDS[s][m]],
             barres=[dict(t=k * L + t, fret=f, strings=n) for k, (s, m) in enumerate(bars) for t, f, n in BARRES[s][m]], positions=[], notes=N)
    d = Path(__file__).resolve().parent / 'demos' / pid; d.mkdir(parents=True, exist_ok=True); (d / 'piece.json').write_text(json.dumps(P, ensure_ascii=False, indent=1), encoding='utf-8', newline='\n')

if __name__ == '__main__': piece('demo-lagrima', 'Demo: Lágrima', 'Francisco Tárrega', [0, 0, 1, 1, 0], 'E', 60)
