"""Make the demo pieces that come with the app. They are our own short exercises, so they can be shared freely. Run once: python demos.py"""
import json, re
from pathlib import Path
import transcribe as T

def riff(text):
    """'t d s/f+s/f:marks' items, t and d in sixteenths, separated by commas."""
    out = []
    for item in text.replace('\n', ' ').split(','):
        t, d, what = item.split(); what, _, tech = what.partition(':')
        out += [(int(t), int(d), *map(int, x.split('/')), tech.split('.') if tech else []) for x in what.split('+')]
    return out

def piece(pid, title, bars, key, tempo, tuning, chords):
    """bars: one riff text for each measure."""
    notes = [(m * 16 + t, d, s, f, k) for m, b in enumerate(bars) for t, d, s, f, k in riff(b)]; b = 60 / tempo; M = len(bars); by = {}
    for n in notes: by.setdefault(n[0], []).append(n)
    N = []
    for t in sorted(by):
        g = by[t]; fg = T.fingers({n[2]: n[3] for n in g})[0][2]
        for _, d, s, f, k in sorted(g, key=lambda n: -n[2]):
            N.append(dict(id=f'n{len(N)}', t=t, d=d, pitch=tuning[s - 1] + f, voice='melody', string=s, fret=f, lh=fg.get(s, 0) if f else 0, on=round(t * b / 4, 4), off=round((t + d) * b / 4, 4), tech=k, flags=[]))
    T.line_fingers(N, tuning); T.spell(N, key)
    if T.is_bass(tuning): T.right_hand(N, tuning); [n.update(flags=[]) for n in N]
    else: [n.update(rh='') for n in N]
    P = dict(title=title, composer='', madeWith='comes with the app', silent=True, cents=0, key=key, time=[4, 4], tempo=tempo, tuning=tuning, capo=0, measures=M, beatTimes=[round(i * b, 4) for i in range(M * 4 + 1)], beatOffset=0, chords=[dict(t=t, name=n, flag='') for t, n in chords], barres=[], positions=[], notes=N)
    d = Path(__file__).resolve().parent / 'pieces' / pid; d.mkdir(parents=True, exist_ok=True); (d / 'piece.json').write_text(json.dumps(P, ensure_ascii=False, indent=1), encoding='utf-8')

A = '0 2 6/0:pm, 2 2 6/0:pm, 4 3 6/3+5/5+4/5, 7 1 6/0:pm, 8 2 6/0:pm, 10 2 6/5+5/7+4/7, 12 4 6/3+5/5+4/5'
B = '0 2 6/0:pm, 2 2 6/0:pm, 4 3 6/3+5/5+4/5, 7 1 6/0:pm, 8 2 5/5+4/7+3/7, 10 2 5/4+4/6+3/6, 12 4 5/2+4/4+3/4'
C = '0 8 6/0+5/2+4/2, 8 4 6/3+5/5+4/5, 12 2 6/2:pm, 14 2 6/3:pm'
piece('demo-rock-riff', 'Demo: Rock riff', [A, B, A, C,
  '0 4 3/7:b, 4 2 2/5, 6 2 1/5, 8 2 2/8:b, 10 2 2/5, 12 4 3/7:v', '0 2 3/5:h, 2 2 3/7, 4 2 2/5, 6 2 3/7, 8 2 3/5, 10 2 4/7, 12 4 4/5:v',
  '0 4 2/8:b, 4 2 1/5, 6 2 1/8, 8 4 1/8:b, 12 2 1/5, 14 2 2/8', '0 2 2/5:h, 2 2 2/8, 4 2 2/5, 6 2 3/7, 8 8 3/9:v', A, B, C, '0 16 6/0+5/2+4/2+3/1+2/0+1/0'], 'Em', 116, [64, 59, 55, 50, 45, 40],
  [(0, 'E5'), (64, 'Em'), (128, 'E5'), (176, 'E')])
arp = lambda a, b, c, d, e, f='': f'0 2 {a}, 2 2 {b}, 4 2 {c}, 6 2 {d}, 8 2 {e}, 10 2 {d}, 12 2 {c}, 14 2 {f or b}'
piece('demo-clean-picking', 'Demo: Clean picking', [arp('5/3', '4/2', '3/0', '2/1', '1/0'), arp('6/3', '4/0', '3/0', '2/0', '1/3'), arp('5/0', '4/2', '3/2', '2/1', '1/0'), arp('4/3', '3/2', '2/1', '1/1', '1/3'),
  arp('5/3', '4/2', '3/0', '2/3', '1/0'), arp('6/3', '4/0', '3/0', '2/3', '1/3'), '0 2 4/3, 2 2 3/2, 4 2 2/1, 6 2 1/1, 8 2 6/3, 10 2 4/0, 12 2 3/0, 14 2 2/0', '0 16 5/3+4/2+3/0+2/1+1/0'], 'C', 92, [64, 59, 55, 50, 45, 40],
  [(0, 'C'), (16, 'G'), (32, 'Am'), (48, 'F'), (64, 'C(9)'), (80, 'G'), (96, 'F'), (104, 'G'), (112, 'C')])
G1 = '0 3 3/0, 3 1 3/0:x, 4 2 1/2, 6 2 1/0, 8 1 3/0:x, 9 1 3/0, 10 2 3/3:sl, 12 2 3/5, 14 2 2/2'; G2 = '0 3 4/3, 3 1 4/3:x, 4 2 2/5, 6 2 2/3, 8 1 4/3:x, 9 1 4/3, 10 2 3/2:h, 12 2 3/3, 14 2 3/5'
piece('demo-bass-groove', 'Demo: Bass groove', [G1, G2, G1, '0 3 4/1, 3 1 4/1:x, 4 2 2/3, 6 2 2/1, 8 4 4/0, 12 2 4/3, 14 2 4/4', G1, G2, '0 2 2/7, 2 2 1/5, 4 2 1/7:h, 6 2 1/9, 8 2 1/7, 10 2 1/5, 12 2 2/7, 14 2 2/5', '0 12 3/0:v, 12 2 4/3, 14 2 4/4', '0 16 4/5+2/7'], 'Am', 100, [43, 38, 33, 28],
  [(0, 'Am7'), (16, 'G7'), (32, 'Am7'), (48, 'F'), (56, 'E7'), (64, 'Am7'), (80, 'G7'), (96, 'Am7')])
