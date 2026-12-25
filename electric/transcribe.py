"""Build an editable draft from detected notes, with no human or Claude input.

Beats come from the audio's pulse corrected by the bass, voices from pitch and overlap, strings and
fingers from a search for the easiest hand movement. Judgement calls are flagged on the note.
"""
import itertools, json, math, sys
import numpy as np

OPEN = [64, 59, 55, 50, 45, 40]; BASS = [43, 38, 33, 28]
def is_bass(tuning): return tuning[0] <= 52           # as in app/instrument.js
def top(tuning): return 24 if is_bass(tuning) else 22  # last fret
def usual(tuning): return 4 if is_bass(tuning) else 6
NAMES_S = 'C C# D D# E F F# G G# A A# B'.split()
NAMES_F = 'C Db D Eb E F Gb G Ab A Bb B'.split()

# ---------- pulse ----------
def beats(notes, end, bass_top=50):
    """Steady pulse that lands on the bass: score tempi by how well bass and chord attacks fit, then track it."""
    on = np.array([n['on'] for n in notes]); w = np.array([2.0 if n['pitch'] <= bass_top else .5 for n in notes])
    best = (-1, .6)
    for p in np.arange(.40, 1.01, .0025):                    # 60 to 150 beats a minute
        # local windows, so slow drift does not smear the score
        s = 0
        for a in np.arange(0, end, 12):
            m = (on >= a) & (on < a + 12)
            if m.sum() > 6:
                bz = w[m] > 1
                s += abs((w[m] * np.exp(2j * np.pi * on[m] / p)).sum()) + .35 * abs(np.exp(8j * np.pi * on[m] / p).sum()) + .3 * abs((bz * np.exp(2j * np.pi * on[m] / p)).sum())
        s *= math.exp(-.5 * (math.log2(p / .62) / .5) ** 2)
        if s > best[0]: best = (s, p)
    p = best[1]
    # dynamic programming over attack times: reward strong attacks one beat apart
    step = .01; T = int(end / step) + 200; e = np.zeros(T)
    rich = sum(n['pitch'] <= bass_top for n in notes) * p / end > .6      # a steady bass is the better clock
    for n in notes:
        k = int(n['on'] / step); e[max(0, k - 1):k + 2] += 2.0 if n['pitch'] <= bass_top - 3 * rich else .12 if rich else .45
    P = int(round(p / step)); D = np.zeros(T); B = np.full(T, -1)
    lo, hi = int(P * .72), int(P * 1.38); lag = np.arange(lo, hi + 1); pen = -26 * np.log(lag / P) ** 2
    for t in range(T):
        D[t] = e[t]
        if t >= hi:
            c = D[t - lag] + pen; j = int(np.argmax(c))
            if c[j] > 0: D[t] += c[j]; B[t] = t - lag[j]
    t = int(np.argmax(D[-3 * P:]) + T - 3 * P); out = []
    while t >= 0: out.append(t * step); t = B[t]
    out = out[::-1]
    first = min(on)
    while out[0] > first - .05: out.insert(0, out[0] - p)
    return [float(b) for b in out], 60 / p

def quantise(notes, bt):
    b = np.array(bt)
    for n in notes:
        x = 4 * np.interp(n['on'], b, np.arange(len(b))); q = int(round(x)); n['t'] = q; n['dev'] = x - q
        n['span'] = 4 * (np.interp(n['off'], b, np.arange(len(b))) - np.interp(n['on'], b, np.arange(len(b))))

def downbeat(notes, bpb):
    """Which beat starts the bar: chords and bass pitches tend to change there."""
    score = np.zeros(bpb); last = None
    for n in sorted(notes, key=lambda n: n['on']):
        if n['voice'] == 'bass' and n['t'] % 4 == 0:
            if last is not None and n['pitch'] != last: score[n['t'] // 4 % bpb] += 1
            last = n['pitch']
    return int(np.argmax(score))

# ---------- voices ----------
def voices(notes):
    notes.sort(key=lambda n: (n['t'], n['pitch']))
    for n in notes: n['voice'] = None
    low = np.array([n['pitch'] for n in notes]); cut = min(50, int(np.percentile(low, 28)) + 1)
    by = {}
    for n in notes: by.setdefault(n['t'], []).append(n)
    for g in by.values():
        if g[0]['pitch'] <= 47 or (g[0]['pitch'] <= cut and len(g) > 1 and g[1]['pitch'] - g[0]['pitch'] >= 5): g[0]['voice'] = 'bass'
        for n in g:
            if n['pitch'] <= 45: n['voice'] = 'bass'
    for i, n in enumerate(notes):
        if n['voice']: continue
        over = any(m['pitch'] > n['pitch'] and m['voice'] != 'bass' and (m['t'] == n['t'] or (m['t'] < n['t'] and m['off'] - n['on'] > .28)) for m in notes[max(0, i - 14):i + 6])
        n['voice'] = 'inner' if over or n['pitch'] < 57 else 'melody'
        if n['voice'] == 'melody' and n['pitch'] <= 57: n['flags'].append(['voice', 'Low for the melody; could be an inner voice.'])

def durations(notes, end):
    for v in ('bass', 'inner', 'melody'):
        ts = sorted({n['t'] for n in notes if n['voice'] == v})
        for i, t in enumerate(ts):
            g = [n for n in notes if n['voice'] == v and n['t'] == t]; gap = (ts[i + 1] if i + 1 < len(ts) else end) - t
            L = max(1, max(round(n['span']) for n in g)); d = gap if gap <= L + 1 else L
            for n in g: n['d'] = max(1, d)

# ---------- hands ----------
def fingers(frets):
    """Cheapest left-hand fingering for {string: fret} at one moment. Returns a list of (cost, base, {string: finger})."""
    f = {s: x for s, x in frets.items() if x > 0}
    if not f: return [(0, None, {s: 0 for s in frets})]
    lo, hi = min(f.values()), max(f.values()); span = hi - lo
    if span > 4: return [(60 + 10 * span, lo, {s: 1 for s in f})]
    order = sorted(f, key=lambda s: (f[s], -s)); same = [s for s in order if f[s] == lo]
    found = {}
    for barre in ([False, True] if len(same) > 1 else [False]):
        rest = [s for s in order if not (barre and s in same)]; k0 = 2 if barre else 1
        if len(rest) > 5 - k0: continue
        if barre and any(frets.get(s) == 0 for s in range(min(same), max(same) + 1)): continue
        for combo in itertools.combinations(range(k0, 5), len(rest)):
            g = dict(zip(rest, combo))
            if barre: g.update({s: 1 for s in same})
            pos = [f[s] - (g[s] - 1) for s in g]
            for base in ([lo] if barre else sorted({max(1, x) for x in range(min(pos), max(pos) + 1)})):
                c = (1.6 if barre else 0) + sum(abs(x - base) for x in pos) * .9 + (.4 if span == 4 else 0) + .12 * len(rest)
                if base not in found or c < found[base][0]: found[base] = (c, base, {**{s: 0 for s in frets if frets[s] == 0}, **g})
    return sorted(found.values(), key=lambda r: r[0])[:3] or [(45, lo, {s: 1 for s in f})]

def options(ps, tuning, keep=40):
    ch = [[(s + 1, p - o) for s, o in enumerate(tuning) if 0 <= p - o <= top(tuning)] for p in ps]
    if any(not c for c in ch): ch = [c or [(1, max(0, p - tuning[0]))] for c, p in zip(ch, ps)]
    res = []
    for combo in itertools.product(*ch):
        if len({s for s, _ in combo}) < len(combo): continue
        if any(a[0] < b[0] for a, b in zip(combo, combo[1:])) and len(combo) > 2: pass
        for c, base, g in fingers(dict(combo)):
            res.append((c + .07 * sum(f for _, f in combo) + .5 * sum(f > 12 for _, f in combo) + .6 * sum(f > 17 for _, f in combo), base, combo, g))
    res.sort(key=lambda r: r[0]); return res[:keep]

def hands(notes, tuning, fixed=None):
    """Viterbi over attack moments; notes still sounding must stay reachable and on their own string."""
    by = {}
    for n in notes: by.setdefault(n['t'], []).append(n)
    ts = sorted(by); prev = [(0, None, None, {}, None)]; hist = []
    for t in ts:
        g = sorted(by[t], key=lambda n: n['pitch'])
        if len(g) > len(tuning): g = g[:1] + g[1 - len(tuning):]
        opt = options([n['pitch'] for n in g], tuning) or [(99, None, tuple((min(len(tuning), i + 1), 0) for i, _ in enumerate(g)), {})]
        cur = []
        for c, base, combo, fg in opt:
            b = None
            for j, (pc, pbase, pcombo, pfg, _) in enumerate(prev):
                k = pc + c
                if base and pbase: k += .55 * abs(base - pbase) + (.5 if base != pbase else 0)
                if pcombo:
                    here = dict(combo)
                    for (s, f), m in zip(pcombo, hist[-1][1]):
                        ringing = m['t'] + m['d'] > t
                        if ringing and s in here and here[s] != f: k += 1.6
                        if ringing and f and base and not (base - 1 <= f <= base + 4): k += 1.3
                        if ringing and f and any(x != s and fg.get(x) == pfg.get(s) and here[x] != f for x in fg if fg[x]): k += .9   # finger already busy
                        if f and here.get(s) == f and fg.get(s) != pfg.get(s): k += .8
                        if m['pitch'] in [n['pitch'] for n in g] and (s, f) not in combo: k += 1.2
                if b is None or k < b[0]: b = (k, j)
            cur.append((b[0], base or prev[b[1]][1], combo, fg, b[1]))
        hist.append((opt, g, cur)); prev = cur
    j = int(np.argmin([c[0] for c in prev]))
    for (opt, g, cur) in reversed(hist):
        c, base, combo, fg = opt[j]
        seen = {}; [seen.setdefault(x[2], x[0]) for x in opt]; alt = sorted(seen.values())
        for n, (s, f) in zip(g, combo):
            n['string'], n['fret'], n['lh'] = s, f, fg.get(s, 0) if f else 0
            if len(alt) > 1 and alt[1] - alt[0] < .5 and f: n['flags'].append(['string', 'Another string would be about as easy to play.'])
        j = cur[j][4]
    for t, g in by.items():
        used = set()
        for n in g:
            if 'string' not in n:
                c = [(s + 1, n['pitch'] - o) for s, o in enumerate(tuning) if 0 <= n['pitch'] - o <= top(tuning) and s + 1 not in used]
                n['string'], n['fret'] = c[0] if c else (len(tuning), 0); n['lh'] = 1 if n['fret'] else 0
                n['flags'].append(['pitch', 'Too many notes at once to play; one may be false.'])
            used.add(n['string'])

def line_fingers(notes, tuning):
    """Left-hand fingers for passages of single notes, one finger for each fret, moving the hand as little as possible. Chords keep the fingers they have."""
    low = is_bass(tuning); by = {}
    for n in notes: by.setdefault(n['t'], []).append(n)
    def ways(g):
        f = [n for n in g if n['fret']]
        if not f: return None
        if len(f) > 1: return [(0, min(max(1, n['fret'] - n['lh'] + 1) for n in f), None)]
        x = f[0]['fret']; out = []
        for p in range(max(1, x - 4), x + 1):
            k = x - p; fg = ({0: (1, 0), 1: (2, .1), 2: (4, .1), 3: (4, .7)} if low and p < 5 else {0: (1, 0), 1: (2, 0), 2: (3, .05), 3: (4, .1), 4: (4, .9)}).get(k)
            if fg: out.append((fg[1], p, fg[0]))
        return out
    prev = [(0, None, None, None)]; hist = []
    for t in sorted(by):
        g = by[t]; w = ways(g)
        if not w: continue
        x = next(n['fret'] for n in g if n['fret']); cur = []
        for c, p, fg in w:
            k = [q[0] + c + (0 if q[1] is None else .45 * abs(p - q[1]) + (.8 if p != q[1] else 0)) + (.5 if fg and fg == q[2] and x != q[3] and p == q[1] else 0) for q in prev]
            j = int(np.argmin(k)); cur.append((k[j], p, fg, x, j))
        hist.append((g, cur)); prev = cur
    j = int(np.argmin([c[0] for c in prev])) if hist else 0
    for g, cur in reversed(hist):
        if cur[j][2]:
            for n in g:
                if n['fret']: n['lh'] = cur[j][2]
        j = cur[j][4]

GUESS = 'Follows a common pattern; not checked against the video.'
def chosen(n):
    """A letter without a doubt on it was picked by a person or seen in the video."""
    return bool(n.get('rh')) and not any((f['kind'] if isinstance(f, dict) else f[0]) == 'rh' for f in n['flags'])

def right_hand(notes, tuning=None, keep=lambda n: False):
    """A guitar is played with a pick, so its notes carry no letters. On bass, index and middle finger take turns. Notes in `keep` stay as they are."""
    if not (tuning and is_bass(tuning)):
        for n in notes:
            if not keep(n): n['rh'] = ''
        return
    f = 'i'; last = None
    for n in sorted(notes, key=lambda n: (n['t'], n['string'])):
        if last is not None and n['string'] > last: f = {'i': 'm', 'm': 'i'}[f]            # crossing to a lower string: the same finger falls onto it
        if keep(n): f = n['rh'] if n.get('rh') in ('i', 'm') else f
        else:
            n['rh'] = f; n['flags'] = [x for x in n['flags'] if (x['kind'] if isinstance(x, dict) else x[0]) != 'rh'] + [['rh', GUESS]]
        f = 'm' if f == 'i' else 'i'; last = n['string']

def letters(notes, tuning, keep):
    """The same for a finished piece, where a doubt has a name and a reason."""
    right_hand(notes, tuning, keep)
    for n in notes: n['flags'] = [dict(kind=f[0], why=f[1]) if isinstance(f, list) else f for f in n['flags']]

def single(notes, end):
    """Electric parts are written as one line: notes struck together share a stem and last until the next ones."""
    for n in notes:
        n['voice'] = 'melody'; n['flags'] = [f for f in n['flags'] if f[0] != 'voice']
    durations(notes, end)

# ---------- harmony ----------
MAJ = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88]; MIN = [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]
def find_key(notes):
    h = np.zeros(12)
    for n in notes: h[n['pitch'] % 12] += min(1.5, n['off'] - n['on'])
    c = [(np.corrcoef(np.roll(p, k), h)[0, 1], k, m) for k in range(12) for p, m in ((MAJ, ''), (MIN, 'm'))]
    _, k, m = max(c); names = ('C','Db','D','Eb','E','F','F#','G','Ab','A','Bb','B') if not m else ('C','C#','D','Eb','E','F','F#','G','G#','A','Bb','B')
    return names[k] + m

QUAL = [('', (0,4,7), ()), ('m', (0,3,7), ()), ('7', (0,4,10), (7,)), ('m7', (0,3,10), (7,)), ('maj7', (0,4,11), (7,)), ('m(maj7)', (0,3,11), (7,)),
        ('dim7', (0,3,6,9), ()), ('m7b5', (0,3,6,10), ()), ('6', (0,4,9), (7,)), ('m6', (0,3,9), (7,)), ('7(#5)', (0,4,8,10), ())]
EXT = {'7': {2:'9',1:'b9',3:'#9',6:'#11',9:'13',8:'b13'}, 'm7': {2:'9',5:'11'}, 'maj7': {2:'9',6:'#11',9:'13'}, '6': {2:'9'}, 'm6': {2:'9'}, '': {2:'9'}, 'm': {2:'9'}, 'm(maj7)': {2:'9'}}
def chord_at(notes, a, b, flat):
    w = np.zeros(12); bass = None
    for n in notes:
        o = min(b, n['t'] + n['d']) - max(a, n['t'])
        if o <= 0: continue
        w[n['pitch'] % 12] += o * (.5 if n['voice'] == 'melody' and n['t'] % 4 else .8 if n['voice'] == 'melody' else 1)
        if n['voice'] == 'bass' and (bass is None or n['pitch'] < bass[0]): bass = (n['pitch'], n['t'])
    if w.sum() == 0: return None
    w /= w.max(); best = []
    for r in range(12):
        for q, need, opt in QUAL:
            have = sum(min(w[(r + i) % 12], .7) for i in need); miss = sum(w[(r + i) % 12] < .12 for i in need)
            other = sum(w[(r + i) % 12] for i in range(12) if i not in need and i not in opt)
            s = have / len(need) * 2 + .12 * len(need) - 1.0 * miss - .55 * other + (.45 if bass and bass[0] % 12 == r else 0) + sum(.1 for i in opt if w[(r + i) % 12] > .12)
            best.append((s, r, q))
    best.sort(reverse=True); s, r, q = best[0]; nm = NAMES_F if flat else NAMES_S
    if r in (10, 3) and flat is False and q in ('', 'maj7', '6'): nm = NAMES_F
    ext = [e for i, e in EXT.get(q, {}).items() if w[(r + i) % 12] > .45]
    name = nm[r] + q + (f"({','.join(ext)})" if ext else '')
    if bass and bass[0] % 12 != r: name += '/' + nm[bass[0] % 12]
    return name, ('Close call between this and ' + nm[best[1][1]] + best[1][2] + '.') if best[0][0] - best[1][0] < .18 else ''

def chords(notes, measures, mlen, flat):
    out = []; half = mlen // 2 if mlen >= 8 else mlen
    low = {t: min(n['pitch'] for n in notes if n['voice'] == 'bass' and n['t'] == t) for t in {n['t'] for n in notes if n['voice'] == 'bass'}}
    for m in range(measures):
        a = m * mlen; b1 = [p for t, p in low.items() if a <= t < a + half]; b2 = [p for t, p in low.items() if a + half <= t < a + mlen]
        spans = [(a, a + half), (a + half, a + mlen)] if b1 and b2 and b1[0] % 12 != b2[0] % 12 and half < mlen else [(a, a + mlen)]
        for x, y in spans:
            early = sum(1 for n in notes if n['t'] == x - 1 and n['voice'] != 'bass') >= 2      # struck a sixteenth early, as in samba
            late = sum(1 for n in notes if n['t'] == y - 1 and n['voice'] != 'bass') >= 2       # that belongs to the next chord
            use = [n for n in notes if (n['t'] >= x or (early and n['t'] == x - 1) or n['voice'] == 'bass') and not (late and n['t'] == y - 1)]
            c = chord_at(use, x, y, flat)
            if c and (not out or out[-1]['name'] != c[0]): out.append(dict(t=x - 1 if early and x else x, name=c[0], flag=c[1]))
    return out

def spell(notes, key):
    flat_key = key in ('F','Bb','Eb','Ab','Db','Dm','Gm','Cm','Fm','Bbm')
    for n in notes: n['acc'] = ('flat' if flat_key else 'sharp') if n['pitch'] % 12 in (1, 3, 6, 8, 10) else None
    return flat_key

def positions(notes):
    out = []; was = None; R = ['','I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII']
    for t in sorted({n['t'] for n in notes}):
        c = [n['fret'] - n['lh'] + 1 for n in notes if n['t'] == t and n['lh']]
        if not c: continue
        p = max(1, min(12, int(np.median(c))))
        if was is None or abs(p - was) > 1: out.append(dict(t=t, name=R[p])); was = p
    return out

def clean(notes):
    """Drop repeats of one attack and echoes the detector splits off."""
    notes.sort(key=lambda n: (n['pitch'], n['on'])); out = []
    for n in notes:
        if out and out[-1]['pitch'] == n['pitch'] and n['on'] - out[-1]['on'] < .06: out[-1]['off'] = max(out[-1]['off'], n['off']); continue
        if n['off'] - n['on'] < .05: continue
        out.append(n)
    return sorted(out, key=lambda n: n['on'])

def draft(raw, meta, beat_times=None, bpb=None):
    notes = clean([dict(on=float(n['on']), off=float(n['off']), pitch=int(n['pitch']), flags=[]) for n in raw if min(38, *(meta.get('tuning') or OPEN)) <= int(n['pitch']) <= (72 if meta.get('tuning') and is_bass(meta['tuning']) else 88)])
    if len(notes) < 8: raise ValueError('Too few notes were found in this recording.')
    end = max(n['off'] for n in notes); tuning = list(meta.get('tuning') or OPEN)
    if not meta.get('tuning') and min(n['pitch'] for n in notes) < tuning[-1] and sum(n['pitch'] < 40 for n in notes) >= 3: tuning[-1] = 38
    bt, tempo = (beat_times, 60 / float(np.median(np.diff(beat_times)))) if beat_times else beats(notes, end)
    quantise(notes, bt); voices(notes); bpb = bpb or meta.get('bpb') or 2
    d = downbeat(notes, bpb); shift = (4 * (bpb - d)) % (4 * bpb); first = min(n['t'] for n in notes) + shift
    drop = first // (4 * bpb) * 4 * bpb; off = shift - drop
    seen = {}
    for n in notes:
        n['t'] += off
        if n['dev'] is not None and abs(n['dev']) > .3: n['flags'].append(['rhythm', 'Played between two sixteenths; written on the nearest one.'])
        if n['span'] < .7: n['flags'].append(['pitch', 'Very short; may be a noise or a ghost note.'])
        k = (n['t'], n['pitch'])
        if k not in seen: seen[k] = n
    notes = sorted(seen.values(), key=lambda n: (n['t'], n['pitch'])); mlen = 4 * bpb
    M = max(n['t'] for n in notes) // mlen + 1; durations(notes, M * mlen); key = find_key(notes); flat = spell(notes, key)
    names = chords(notes, M, mlen, flat); single(notes, M * mlen); hands(notes, tuning); line_fingers(notes, tuning); right_hand(notes, tuning)
    P = dict(meta, key=key, time=[bpb, 4], tempo=round(tempo), tuning=tuning, capo=0, measures=M, beatTimes=[round(b, 3) for b in bt], beatOffset=off,
             chords=names, barres=[], positions=positions(notes))
    P['notes'] = [dict(id=f'n{i}', t=n['t'], d=n['d'], pitch=n['pitch'], voice=n['voice'], string=n['string'], fret=n['fret'], lh=n['lh'], rh=n.get('rh', ''),
                       on=round(n['on'], 3), off=round(n['off'], 3), acc=n['acc'], tech=[], flags=[dict(kind=a, why=b) for a, b in n['flags']]) for i, n in enumerate(notes)]
    return P

if __name__ == '__main__':
    raw = json.load(open(sys.argv[1], encoding='utf-8')); P = draft(raw, dict(title='Untitled', cents=0))
    json.dump(P, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
