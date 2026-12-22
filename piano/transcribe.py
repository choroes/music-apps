"""Turn detected piano notes into a two-hand score.

A tick is 1/24 of a quarter note, so sixteenths (6), thirty-seconds (3) and triplet eighths (8) are all whole numbers.
draft(raw, setup, edits) always starts again from the detected notes, so changing the time signature or the beat never
loses the corrections: each correction is stored under the id of the detected note it belongs to.
"""
import math
import numpy as np

Q = 24
TIMES = {'2/4': (2, 24), '3/4': (3, 24), '4/4': (4, 24), '6/8': (2, 36), '9/8': (3, 36), '12/8': (4, 36)}     # beats in a measure, ticks in a beat
MAJ = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88]; MIN = [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]
MAJORS = ['Db','Ab','Eb','Bb','F','C','G','D','A','E','B','F#']; MINORS = ['Bbm','Fm','Cm','Gm','Dm','Am','Em','Bm','F#m','C#m','G#m','D#m']
FIFTHS = {**{k: i - 5 for i, k in enumerate(MAJORS)}, **{k: i - 5 for i, k in enumerate(MINORS)}}

# ---------- pulse ----------
def moments(notes, gap=.045):
    """Notes struck together, with how much each moment sounds like a beat."""
    G = []
    for n in notes:
        if G and n['on'] - G[-1][0]['on'] < gap: G[-1].append(n)
        else: G.append([n])
    t = np.array([np.mean([n['on'] for n in g]) for g in G]); low = np.percentile([n['pitch'] for n in notes], 35)
    w = np.array([min(2.2, .55 + .28 * len(g)) + (.7 if min(n['pitch'] for n in g) <= low else 0) + .35 * min(1, max(n['off'] - n['on'] for n in g)) + max(n['vel'] for n in g) / 160 for g in G])
    return t, w

def pulse(t, w, lo, hi, prior):
    """The beat length that fits the attacks best, judged in short windows so that drift does not blur it."""
    best = (-1, .5)
    for p in np.exp(np.arange(math.log(lo), math.log(hi), .004)):
        s = 0
        for a in np.arange(t[0], max(t[-1], t[0] + 1), 6):
            m = (t >= a) & (t < a + 8)
            if m.sum() < 4: continue
            z = 2j * np.pi * t[m] / p; s += abs((w[m] * np.exp(z)).sum()) + .45 * abs((w[m] * np.exp(2 * z)).sum()) + .3 * abs((w[m] * np.exp(4 * z)).sum())
        s *= math.exp(-.5 * (math.log2(p / prior) / .75) ** 2)
        if s > best[0]: best = (s, p)
    return best[1]

def track(t, w, p):
    """Follow the beat through the piece: strong attacks about one beat apart, with gradual changes of speed."""
    step = .01; T = int(t[-1] / step) + 3; e = np.zeros(T)
    for x, v in zip(t, w):
        k = x / step
        for i in range(max(0, int(k) - 4), min(T, int(k) + 6)): e[i] = max(e[i], v * math.exp(-.5 * ((i - k) / 1.8) ** 2))
    P = p / step; lag = np.arange(max(2, int(P * .6)), int(P * 1.6) + 1); pen = -14 * np.log(lag / P) ** 2
    D = e.copy(); B = np.full(T, -1)
    for i in range(int(lag[0]), T):
        k = lag[lag <= i]; c = D[i - k] + pen[:len(k)]; j = int(np.argmax(c))
        if c[j] > 0: D[i] += c[j]; B[i] = i - k[j]
    a = max(0, int(T - 1.5 * P)); i = int(np.argmax(D[a:]) + a); out = []
    while i >= 0: out.append(i * step); i = B[i]
    out = out[::-1]
    # the tracker works on a 10 ms grid; put each beat exactly on the attack it found
    for i, b in enumerate(out):
        j = int(np.argmin(abs(t - b)))
        if abs(t[j] - b) < .03: out[i] = float(t[j])
    while out[0] > t[0] - .02: out.insert(0, out[0] - p)
    return [float(x) for x in out]

def beats(notes, bticks, tempo=None):
    t, w = moments(notes)
    if tempo: p = 60 / tempo; p = pulse(t, w, p * .92, p * 1.08, p)
    else: p = pulse(t, w, .3, 1.35, .56 if bticks == 24 else .75)
    bt = track(t, w, p)
    if tempo or bticks != 24: return bt
    # a fast pulse with almost nothing between the half beats is written in sixteenths of a pulse half as fast
    b = np.array(bt); v = float(np.median(np.diff(b))); x = np.interp(t, b, np.arange(len(b)))
    fine = np.mean(np.abs(x * 2 - np.round(x * 2)) > .3)
    if v < 60 / 145 and fine < (.3 if v < 60 / 165 else .06):
        s = [sum(w[i] for i in range(len(t)) if abs(x[i] - round(x[i])) < .12 and round(x[i]) % 2 == k) for k in (0, 1)]; k = int(s[1] > s[0])
        bt = bt[k::2]
        if bt[0] > t[0] - .02: bt.insert(0, 2 * bt[0] - bt[1])
    return bt

# ---------- written rhythm ----------
GRIDS = {24: ((24, 0), (12, .010), (6, .035), (8, .050), (4, .10), (3, .12)), 36: ((36, 0), (12, .010), (6, .035), (3, .12))}
def quantise(notes, bt, bticks):
    """Give each beat of each hand the simplest division that explains its attacks."""
    b = np.array(bt + [bt[-1] + (i + 1) * (bt[-1] - bt[-2]) for i in range(8)]); idx = np.arange(len(b))
    pos = lambda x: float(np.interp(x, b, idx))
    for n in notes: n['x'] = pos(n['on']); n['e'] = max(pos(n['off']), n['x'] + .02)
    grid = {}
    for h in 'RL':
        N = [n for n in notes if n['hand'] == h]; own = {}
        for n in N: own.setdefault(int(n['x'] + .12), []).append(n)
        for k, g in own.items():
            x = sorted(n['x'] - k for n in g); ev = []
            for v in x:
                if not ev or v - ev[-1][-1] > .055: ev.append([v])
                else: ev[-1].append(v)
            ev = [float(np.mean(v)) for v in ev]; best = None
            for q, cost in GRIDS[bticks]:
                r = [max(0, round(v * bticks / q)) for v in ev]; err = math.sqrt(np.mean([(v - j * q / bticks) ** 2 for v, j in zip(ev, r)])); clash = len(r) - len(set(r))
                s = err + cost + .3 * clash
                if best is None or s < best[0]: best = (s, q)
            grid[h, k] = best[1]
            for n in g:
                q = best[1]; v = n['x'] - k; r = max(0, round(v * bticks / q)); n['t'] = k * bticks + r * q; n['q'] = q
                if abs(v * bticks - r * q) > .34 * q and q < 24 or abs(v * bticks - r * q) > .22 * bticks: n['flags'].append(['rhythm', 'Played between two written positions; this is the nearest one.'])
    return grid

def snap(notes, grid, bticks):
    for n in notes:
        k = int(n['e']); q = grid.get((n['hand'], k), 12); q = 8 if q in (8, 4) and bticks == 24 else max(q, 6) if q < 24 else 12
        n['end'] = max(n['t'] + min(n['q'], 6), k * bticks + round((n['e'] - k) * bticks / q) * q)

# ---------- hands ----------
def hands(notes):
    """Split each moment between the hands: small spans, short moves, no crossing. A beam search over the whole piece."""
    G = []
    for n in notes:
        if G and n['on'] - G[-1][0]['on'] < .035: G[-1].append(n)
        else: G.append([n])
    beam = [(0.0, a, b, -9.0, -9.0, None) for a in (42.0, 50.0, 58.0) for b in (66.0, 74.0, 82.0)]; back = []
    for g in G:
        g.sort(key=lambda n: n['pitch']); p = [n['pitch'] for n in g]; now = g[0]['on']; new = []
        for bi, (c, l, r, tl, tr, _) in enumerate(beam):
            for k in range(len(p) + 1):
                L, R = p[:k], p[k:]; s = c; nl, nr, ntl, ntr = l, r, tl, tr
                for side, ps, at, last in (('L', L, l, tl), ('R', R, r, tr)):
                    if not ps: continue
                    mid = (ps[0] + ps[-1]) / 2; span = ps[-1] - ps[0]; ease = min(1.0, .25 + (now - last) * 1.2)
                    s += abs(mid - at) * .1 / ease + max(0, span - 12) * .9 + max(0, span - 16) * 3 + max(0, len(ps) - 5) * 6
                    s += max(0, mid - 64) * .10 if side == 'L' else max(0, 57 - mid) * .12
                    if side == 'L': nl, ntl = .35 * at + .65 * mid, now
                    else: nr, ntr = .35 * at + .65 * mid, now
                if L and not R: s += max(0, L[-1] - r + 5) * .16
                if R and not L: s += max(0, l + 5 - R[0]) * .16
                s += max(0, 9 - (nr - nl)) * .12
                if (not L or not R) and p[-1] - p[0] > 7: s += .4                       # wide chords are easier with two hands
                new.append((s, nl, nr, ntl, ntr, (bi, k)))
        new.sort(key=lambda x: x[0]); beam = new[:48]; back.append((g, beam))
    j = 0; close = {}
    for g, bm in back:                                                  # was another split nearly as cheap at this moment?
        ks = {}
        for x in bm: ks.setdefault(x[5][1], x[0])
        close[id(g)] = ks
    for g, bm in reversed(back):
        pj, k = bm[j][5]
        for i, n in enumerate(g): n['hand'] = 'L' if i < k else 'R'
        ks = close[id(g)]
        for d in (-1, 1):
            i = k if d == 1 else k - 1
            if k + d in ks and ks[k + d] - ks[k] < .12 and 0 <= i < len(g) and 52 <= g[i]['pitch'] <= 69: g[i]['flags'].append(['hand', 'Could also be played with the other hand.'])
        j = pj

# ---------- measures and key ----------
def downbeat(notes, bpm_, bticks):
    """Which beat starts the measure: the low, long and full moments tend to fall there."""
    s = np.zeros(bpm_)
    for t in {n['t'] for n in notes if n['t'] % bticks == 0}:
        g = [n for n in notes if n['t'] == t]; low = [n for n in g if n['hand'] == 'L']
        v = .3 * len(g) + max(n['vel'] for n in g) / 90 + min(1.5, max(n['e'] - n['x'] for n in g)) * .4
        if low: v += (60 - min(n['pitch'] for n in low)) / 14
        s[t // bticks % bpm_] += v
    return int(np.argmax(s)), s

def meter(notes, bticks):
    """2, 3 or 4 beats: the length whose repeats look most alike in bass depth, chord size, length and change of harmony."""
    K = max(n['t'] for n in notes) // bticks + 1; F = np.zeros((K, 5)); was = set()
    at = {}
    for n in notes: at.setdefault(n['t'] // bticks, []).append(n)
    for k in range(K):
        g = at.get(k, []); on = [n for n in g if n['t'] % bticks == 0]
        if on:
            low = [n['pitch'] for n in on if n['hand'] == 'L']; F[k] = [70 - min(low) if low else 0, len(on), min(2, max(n['e'] - n['x'] for n in on)), max(n['vel'] for n in on), 0]
        now = {n['pitch'] % 12 for n in g if n['hand'] == 'L'} or was; F[k, 4] = len(now - was); was = now
    F = (F - F.mean(0)) / (F.std(0) + 1e-6); s = {}
    for n in (2, 3, 4):                                                 # chance alone gives 1 whatever the length
        tot = 0
        for f, w in zip(F.T, (1.5, 1, .7, .5, 1)):
            rows = [f[i::n] for i in range(n)]; tot += w * sum(len(r) * r.mean() ** 2 for r in rows) / (n - 1)
        s[n] = tot / 4.7
    if s[3] > max(s[2], s[4]): return 3
    return 4 if s[4] * 3 > s[2] * 1.6 else 2

def find_key(notes):
    h = np.zeros(12); end = max(n['t'] for n in notes); low = min((n for n in notes if n['t'] > end - 3 * Q), key=lambda n: n['pitch'])
    for n in notes: h[n['pitch'] % 12] += min(1.0, n['off'] - n['on'])
    c = []; h = h / h.sum()
    for i, (a, m) in enumerate(zip(MAJORS, MINORS)):
        t = (7 * (i - 5)) % 12; r = (t + 9) % 12; scale = sum(h[(t + x) % 12] for x in (0, 2, 4, 5, 7, 9, 11))
        c += [(np.corrcoef(np.roll(MAJ, t), h)[0, 1] + scale + .06 * (low['pitch'] % 12 == t), a),
              (np.corrcoef(np.roll(MIN, r), h)[0, 1] + scale + .7 * h[(r + 11) % 12] - .5 * h[(r + 10) % 12] + .06 * (low['pitch'] % 12 == r), m)]
    return max(c)[1]

def spell(p, key):
    """Note name as (step 0-6, alteration), chosen near the key so that G# minor chords do not turn into Ab."""
    f = FIFTHS[key]; lo = min(2, max(-8, f - (3 if key.endswith('m') else 4))); pc = p % 12
    k = next(x for x in range(lo, lo + 12) if (7 * x) % 12 == pc)       # place on the line of fifths, C = 0
    step = (4 * k) % 7; alter = (k + 1) // 7                            # F is -1, so B is 5 and F# is 6
    return step, alter

# ---------- voices ----------
def voices(notes, mlen, measures, pedalled):
    """One voice per hand, or two in measures where a held note sounds under or over moving ones."""
    for h in 'RL':
        N = sorted((n for n in notes if n['hand'] == h), key=lambda n: (n['t'], n['pitch'])); by = {}
        for n in N: n['v'] = 1 if h == 'R' else 2; by.setdefault(n['t'] // mlen, []).append(n)
        ts = sorted({n['t'] for n in N}); after = {a: b for a, b in zip(ts, ts[1:])}
        for m, g in by.items():
            held = []
            for n in g:
                nx = after.get(n['t'])
                if nx is None or nx >= (m + 1) * mlen or n['end'] - n['t'] < 1.8 * (nx - n['t']) or n['end'] - n['t'] < 12: continue
                during = [o for o in g if n['t'] < o['t'] < n['end'] - 2]
                if not during or not all(o['pitch'] < n['pitch'] for o in during) and not all(o['pitch'] > n['pitch'] for o in during): continue
                if max(abs(o['pitch'] - n['pitch']) for o in during) > 16 or pedalled(n): continue       # the pedal holds it, not the finger
                held.append(n)
            if not held: continue
            up = sum(all(o['pitch'] < n['pitch'] for o in g if n['t'] < o['t'] < n['end'] - 2) for n in held) * 2 >= len(held)
            busy = None
            for n in sorted(g, key=lambda n: (n['t'], -n['pitch'] if up else n['pitch'])):
                same = [o for o in g if o['t'] == n['t']]; edge = max(same, key=lambda o: o['pitch']) if up else min(same, key=lambda o: o['pitch'])
                outer = n is edge and (busy is None or n['t'] >= busy['end'] - 2 or (n['pitch'] > busy['pitch'] if up else n['pitch'] < busy['pitch']))
                if outer: busy = n
                n['v'] = 1 if outer == up else 2

def lengths(notes, mlen, end, bticks, sounding):
    """Written lengths: up to the next note of the same voice, without the tiny rests that touch and pedal leave."""
    for h in 'RL':
        N = [n for n in notes if n['hand'] == h]; two = {n['t'] // mlen for n in N if n['v'] != (1 if h == 'R' else 2)}
        for v in (1, 2):
            V = {}
            for n in N:
                if n['v'] == v: V.setdefault(n['t'], []).append(n)
            ts = sorted(V)
            for i, t in enumerate(ts):
                g = V[t]; stop = ts[i + 1] if i + 1 < len(ts) else end
                nb = min((n['t'] for n in N if n['t'] > t and n['t'] // mlen not in two), default=end) if t // mlen in two else stop
                stop = min(stop, max(nb, (t // mlen + 1) * mlen) if t // mlen in two else stop); gap = stop - t
                want = max(n['end'] for n in g) - t
                if gap <= bticks: d = gap
                elif want >= gap * .7 or sounding(g[0], stop): d = gap
                else:
                    d = max(want, min(gap, 6)); d = math.ceil(d / 12) * 12 if d > 6 else 6
                    if t % bticks: d = max(d, bticks - t % bticks)          # finish the beat first
                    d = min(gap, d); d = gap if gap - d < 12 else d
                d = min(d, 2 * mlen)
                for n in g: n['d'] = int(max(3, d))

def tidy(notes, bticks):
    """Every note must end on a place its hand's division of that beat can show."""
    fine = {}
    for n in notes: fine.setdefault((n['hand'], n['t'] // bticks), set()).add(n['t'] % bticks)
    starts = {}
    for n in notes: starts.setdefault((n['hand'], n['v']), set()).add(n['t'])
    for n in notes:
        e = n['t'] + n['d']; k, o = e // bticks, e % bticks
        if not o: continue
        own = fine.get((n['hand'], k), set()); three = bticks == 24 and any(x % 24 in (4, 8, 16, 20) for x in own)
        g = 4 if three else 3 if any(x % 6 for x in own) else 6
        if o % g:
            up = k * bticks + -(-o // g) * g; nx = min((t for t in starts[n['hand'], n['v']] if t > n['t']), default=up); n['d'] = min(up, nx) - n['t']

# ---------- the draft ----------
def clean(raw):
    out = []
    for n in sorted(raw, key=lambda n: (n['pitch'], n['on'])):
        if out and out[-1]['pitch'] == n['pitch'] and n['on'] - out[-1]['on'] < .04: out[-1]['off'] = max(out[-1]['off'], n['off']); continue
        if 21 <= n['pitch'] <= 108: out.append(dict(n))
    return sorted(out, key=lambda n: (n['on'], n['pitch']))

def draft(raw, setup=None, edits=None):
    """raw: {notes, pedal}. setup: time, tempo, shift, key (each optional). edits: {id: {...}} and added notes."""
    S = dict(setup or {}); E = edits or {}; all_ = [dict(n, id=f'n{i}') for i, n in enumerate(raw['notes'])]
    for k, e in E.items():
        if e.get('add'): all_.append(dict(e['add'], id=k))
    keep = {n['id']: n for n in all_}
    base = clean([n for n in all_ if not E.get(n['id'], {}).get('add')])
    if len(base) < 8: raise ValueError('Too few piano notes were found in this recording.')
    name = S.get('time') if S.get('time') in TIMES else None; bpm_, bticks = TIMES[name] if name else (None, 24)
    bt = beats(base, bticks, S.get('tempo')); tempo = 60 / float(np.median(np.diff(bt)))
    notes = [n for n in base if not E.get(n['id'], {}).get('gone')] + [dict(n) for i, n in keep.items() if E.get(i, {}).get('add') and not E[i].get('gone')]
    for n in notes: n['flags'] = []
    notes.sort(key=lambda n: (n['on'], n['pitch'])); hands(notes)
    for n in notes:
        e = E.get(n['id'], {})
        if e.get('hand') in ('L', 'R'): n['hand'] = e['hand']
    grid = quantise(notes, bt, bticks); snap(notes, grid, bticks)
    if not bpm_: bpm_ = meter(notes, bticks); name = f'{bpm_}/4'
    mlen = bpm_ * bticks; down = downbeat(notes, bpm_, bticks)[0]; down = (down + int(S.get('shift') or 0)) % bpm_
    off = (bpm_ - down) % bpm_ * bticks
    first = min(n['t'] for n in notes) + off; off -= first // mlen * mlen
    for n in notes: n['t'] += off; n['end'] += off
    key = S.get('key') if S.get('key') in FIFTHS else find_key(notes)
    typical = float(np.median([n['vel'] for n in notes]))
    for n in notes:
        if E.get(n['id'], {}).get('add'): continue
        if n['off'] - n['on'] < .045 or n['vel'] < .42 * typical: n['flags'].append(['pitch', 'Very soft or very short; it may be a noise or an overtone.'])
    seen = {}                                                               # one key cannot be struck twice at the same place
    for n in notes:
        k = (n['t'], n['pitch'])
        if k in seen: seen[k]['flags'].append(['rhythm', 'Repeated very quickly; only one of the attacks is written.']); continue
        seen[k] = n
    notes = sorted(seen.values(), key=lambda n: (n['t'], n['pitch']))
    for n in notes:
        e = E.get(n['id'], {})
        if isinstance(e.get('pitch'), int): n['pitch'] = e['pitch']
        if isinstance(e.get('move'), int): n['t'] = max(0, n['t'] + e['move']); n['end'] += e['move']
    M = max(n['t'] for n in notes) // mlen + 1; ped = raw.get('pedal') or []
    # the detector already lengthens notes held by the pedal, so a note that stops as the pedal lifts says nothing about the finger
    pedalled = lambda n: any(a < n['off'] and abs(n['off'] - b) < .09 for a, b in ped)
    at = np.array(bt); sounding = lambda n, stop: n['end'] >= stop - 6
    voices(notes, mlen, M, pedalled); lengths(notes, mlen, M * mlen, bticks, sounding)
    for n in notes:
        e = E.get(n['id'], {})
        if isinstance(e.get('len'), int):
            for o in notes:                                                 # notes of one chord share their length
                if o['hand'] == n['hand'] and o['v'] == n['v'] and o['t'] == n['t']: o['d'] = max(3, min(e['len'], 2 * mlen))
        if e.get('ok'): n['flags'] = []
    tidy(notes, bticks)
    return dict(time=name, beat=bticks, measures=M, key=key, tempo=round(tempo), beatTimes=[round(b, 3) for b in bt], beatOffset=off, setup=S,
                notes=[dict(id=n['id'], t=int(n['t']), d=int(n['d']), pitch=n['pitch'], hand=n['hand'], v=n['v'], vel=n['vel'], on=n['on'], off=n['off'], spell=spell(n['pitch'], key),
                            flags=[dict(kind=a, why=b) for a, b in n['flags']]) for n in notes])
