"""Move a piece to another tuning, number of strings or capo.

A note's pitch is what sounds; its fret counts from the capo: pitch = tuning + capo + fret. Key, chord names and accidentals
are kept as they are written, which leaves the capo out. The first change keeps the original fingering in P['base'].
"""
import copy, re, statistics
import transcribe as T

KEYS = {'C':0,'G':1,'D':2,'A':3,'E':4,'B':5,'F#':6,'F':-1,'Bb':-2,'Eb':-3,'Ab':-4,'Db':-5,
        'Am':0,'Em':1,'Bm':2,'F#m':3,'C#m':4,'G#m':5,'Dm':-1,'Gm':-2,'Cm':-3,'Fm':-4,'Bbm':-5,'Ebm':-6}
NAMED = {'Drop D': [64,59,55,50,45,38], 'Drop D and G': [64,59,55,50,43,38], 'DADGAD': [62,57,55,50,45,38], '7 strings, low C': [64,59,55,50,45,40,36],
         '7 strings, low B': [64,59,55,50,45,40,35], '7 strings, low A': [64,59,55,50,45,40,33]}
RAISED = 'Moved up an octave'; CHOSEN = 'Chosen by the app for this tuning; not from the video.'; UNDER = 'The tuning changed under this chord.'; CROWD = 'Cannot be played together with the other notes in this tuning.'
LINE = 'FCGDAEB'

def setup(tuning, capo):
    """A short description, empty for a plain guitar."""
    name = '' if tuning == T.OPEN else next((k for k, v in NAMED.items() if v == tuning), None)
    if name is None: name = (f'{len(tuning)} strings, ' if len(tuning) != 6 else '') + 'tuned ' + ' '.join(T.NAMES_S[p % 12] for p in reversed(tuning))
    s = ', '.join(x for x in (name, f'capo {capo}' if capo else '') if x); return s[:1].upper() + s[1:]

# ---------- spelling ----------
def fifth(name): return LINE.index(name[0]) - 1 + 7 * (name.count('#') - name.count('b'))
def spelled(f): return LINE[(f + 1) % 7] + ('#' * ((f + 1) // 7) if f > 5 else 'b' * -((f + 1) // 7))

def respell(P, by):
    """Move the written music by `by` semitones: key, chord names and accidentals. The notes' pitches are not touched."""
    if not by % 12: return
    old = P['key']; pc = (7 * KEYS[old] + (9 if old.endswith('m') else 0) + by) % 12
    new = min((k for k in KEYS if k.endswith('m') == old.endswith('m') and (7 * KEYS[k] + (9 if k.endswith('m') else 0)) % 12 == pc), key=lambda k: abs(KEYS[k]))
    d = KEYS[new] - KEYS[old]; P['key'] = new
    def name(m):
        f = fifth(m[0]) + d
        while f > 11: f -= 12
        while f < -7: f += 12
        return spelled(f)
    for c in P['chords']:
        if c['name'] != 'N.C.': c['name'] = re.sub(r'^[A-G][#b]?|(?<=/)[A-G][#b]?', name, c['name'])

def accidentals(P, notes=None):
    flat = KEYS[P['key']] < 0; c = P.get('capo', 0)
    for n in P['notes'] if notes is None else notes: n['acc'] = ('flat' if flat else 'sharp') if (n['pitch'] - c) % 12 in (1, 3, 6, 8, 10) else None

# ---------- hands ----------
def step(prev, was, here, now, t):
    """The cost of going from one hand shape to the next; the same rules as in the first draft."""
    pbase, pcombo, pfg = prev; base, combo, fg = here; k = 0
    if base and pbase: k += .55 * abs(base - pbase) + (.5 if base != pbase else 0)
    at = dict(combo)
    for (s, f), m in zip(pcombo or (), was):
        ringing = m['t'] + m['d'] > t
        if ringing and s in at and at[s] != f: k += 1.6
        if ringing and f and base and not base - 1 <= f <= base + 4: k += 1.3
        if ringing and f and any(x != s and fg.get(x) == pfg.get(s) and at[x] != f for x in fg if fg[x]): k += .9
        if f and at.get(s) == f and fg.get(s) != pfg.get(s): k += .8
        if m['pitch'] in [n['pitch'] for n in now] and (s, f) not in combo: k += 1.2
    return k

def refinger(P, dirty, same):
    """New strings, frets and fingers for the moments in `dirty`; the others stay as they are and steer the search."""
    open_ = [p + P['capo'] for p in P['tuning']]; N = len(open_); top = 19 - P['capo']; by = {}
    for n in P['notes']: by.setdefault(n['t'], []).append(n)
    ts = sorted(by); prev = [(0, None, (), {}, None)]; hist = []; was = []
    for t in ts:
        g = sorted(by[t], key=lambda n: n['pitch'])
        if t in dirty:
            if len(g) > N: g = g[:1] + g[1 - N:]
            opt = [(c + .5 * sum(n['string'] in same and n['string'] != s for n, (s, _) in zip(g, combo)), base, combo, fg) for c, base, combo, fg in T.options([n['pitch'] for n in g], open_) if all(f <= top for _, f in combo)]
            opt = opt or [(30, None, None, {})]
        else:
            b = [n['fret'] - n['lh'] + 1 for n in g if n['lh']]
            opt = [(0, max(1, int(statistics.median(b))) if b else None, tuple((n['string'], n['fret']) for n in g), {n['string']: n['lh'] for n in g})]
        cur = []
        for c, base, combo, fg in opt:
            k, j = min((p[0] + step(p[1:4], was, (base, combo or (), fg), g, t), j) for j, p in enumerate(prev)); cur.append((k + c, base or prev[j][1], combo, fg, j))
        hist.append((t, g, cur)); prev = cur; was = g
    crossed = set()                                                        # moments where the right hand meets other strings
    j = min(range(len(prev)), key=lambda i: prev[i][0])
    for t, g, cur in reversed(hist):
        _, _, combo, fg, back = cur[j]; j = back
        if t not in dirty: continue
        old = {n['id']: (n['string'], n['fret']) for n in by[t]}; used = set()
        for n, (s, f) in zip(g, combo or ()): n.update(string=s, fret=f, lh=fg.get(s, 0) if f else 0); used.add(s)
        left = [n for n in by[t] if combo is None or n not in g]
        for n in sorted(left, key=lambda n: n['pitch']):                       # more than the hand can hold at once
            can = [(s + 1, n['pitch'] - o) for s, o in enumerate(open_) if 0 <= n['pitch'] - o <= 19]
            free = [c for c in can if c[0] not in used] or can or [(1, max(0, n['pitch'] - open_[0]))]
            s, f = min(free, key=lambda c: c[1]); n.update(string=s, fret=f, lh=1 if f else 0); used.add(s); n['flags'].append(dict(kind='string', why=CROWD))
        moved = [n for n in by[t] if old[n['id']] != (n['string'], n['fret'])]
        for n in moved:
            n['flags'] = [f for f in n['flags'] if f['kind'] not in ('string', 'lh') or f['why'] == CROWD]
            if not any(f['why'] == CROWD for f in n['flags']): n['flags'].append(dict(kind='string', why=CHOSEN))
        if any(n['voice'] != 'bass' and old[n['id']][0] != n['string'] for n in moved):
            crossed.add(t)
        if moved:
            P['barres'] = [b for b in P.get('barres', []) if b['t'] != t]; one = [n for n in by[t] if n['lh'] == 1 and n['fret']]
            if len(one) > 1 and len({n['fret'] for n in one}) == 1 and one[0]['fret'] <= 14: P['barres'].append(dict(t=t, fret=one[0]['fret'], strings=max(n['string'] for n in one)))
    P['barres'] = sorted(P.get('barres', []), key=lambda b: b['t'])
    if crossed: T.letters(P['notes'], lambda n: n['t'] not in crossed or T.chosen(n))
    if len(dirty) > len(ts) / 2: P['positions'] = T.positions(P['notes'])

def ornaments(P, frets=False):
    """Quick notes before a note stay on its string when the hand can reach them there."""
    open_ = [p + P['capo'] for p in P['tuning']]
    for n in P['notes']:
        for g in n.get('grace', []):
            if frets and g['string'] <= len(open_): g['pitch'] = open_[g['string'] - 1] + g['fret']; continue
            while g['pitch'] < min(open_): g['pitch'] += 12
            can = [(abs(s + 1 - n['string']), s + 1, g['pitch'] - o) for s, o in enumerate(open_) if 0 <= g['pitch'] - o <= 19]
            if g['string'] <= len(open_) and open_[g['string'] - 1] + g['fret'] == g['pitch'] and g['string'] == n['string']: continue
            if can: _, g['string'], g['fret'] = min(can); g['lh'] = min(4, max(1, g['fret'] - n['fret'] + n['lh'])) if g['fret'] and n['lh'] else 1 if g['fret'] else 0

# ---------- changes ----------
def set_capo(P, capo):
    """A new draft is made as if the capo were the nut. Write it for the player instead."""
    if capo: P['tuning'] = [p - capo for p in P['tuning']]; P['capo'] = capo; respell(P, -capo); accidentals(P)
    if s := setup(P['tuning'], capo): P['setup'] = s

def raise_(n, want, low):
    """Give the note its real pitch, or the nearest octave this guitar can reach. True if its pitch changed."""
    p = want
    while p < low: p += 12
    if p != want: n['orig'] = want
    else: n.pop('orig', None)
    if p == n['pitch']: return False
    n['flags'] = [f for f in n['flags'] if not f['why'].startswith(RAISED)]; n['pitch'] = p
    if p != want: n['flags'].append(dict(kind='pitch', why=f'{RAISED}: the real note is {T.NAMES_S[want % 12]}{want // 12 - 1}, below the lowest string here.'))
    return True

def change(P, tuning, capo, keep='sound'):
    """Returns the changed piece. keep='sound': the notes sound the same and the frets move. keep='frets': the frets stay and the sound moves."""
    P = copy.deepcopy(P); was, c0 = P['tuning'], P.get('capo', 0); tuning = list(tuning)
    if was == tuning and c0 == capo: return P
    if 'base' not in P:
        P['base'] = dict(tuning=was, capo=c0, key=P['key'], chords={str(c['t']): [c['name'], c.get('flag', '')] for c in P['chords']}, barres=copy.deepcopy(P.get('barres', [])), positions=copy.deepcopy(P.get('positions', [])),
                         grace={n['id']: copy.deepcopy(n['grace']) for n in P['notes'] if n.get('grace')},
                         notes={n['id']: [n['string'], n['fret'], n['lh'], n['rh'], n['pitch'], [f for f in n['flags'] if f['kind'] in ('string', 'lh', 'rh')], n.get('acc'), n.get('orig'), next((f['why'] for f in n['flags'] if f['why'].startswith(RAISED)), None)] for n in P['notes']})
    P['tuning'], P['capo'] = tuning, capo; P['setup'] = setup(tuning, capo); N = len(tuning)
    same = {s + 1 for s in range(min(N, len(was))) if was[s] + c0 == tuning[s] + capo}; low = min(tuning) + capo; dirty = set()
    if keep == 'frets':
        hit = []
        for n in P['notes']:
            if n['string'] > N:                                                 # this string is gone: move the note, and up if it is too low
                n['pitch'] += capo - c0; n.pop('orig', None); P['shifted'] = P.get('shifted') or capo != c0; raise_(n, n['pitch'], low); dirty.add(n['t']); continue
            p = tuning[n['string'] - 1] + capo + n['fret']
            if p != n['pitch']:
                P['shifted'] = True
                if p - capo != n['pitch'] - c0: hit.append(n)
                n['pitch'] = p; n.pop('orig', None)
        accidentals(P, hit)
        if hit:
            at = {n['t'] for n in hit}; ts = [c['t'] for c in P['chords']] + [1 << 30]
            for c, e in zip(P['chords'], ts[1:]):
                if any(c['t'] <= t < e for t in at): c['flag'] = UNDER
    else:
        respell(P, c0 - capo); P['base']['by'] = P['base'].get('by', 0) + c0 - capo
        for n in P['notes']:
            if raise_(n, n.get('orig', n['pitch']), low) or n['string'] not in same: dirty.add(n['t'])
        if capo != c0: accidentals(P)
    if dirty: refinger(P, dirty, same)
    ornaments(P, keep == 'frets')
    return P

def restore(P):
    """Back to the first fingering. Notes corrected or added since then (`mine`, or not in the base) keep their sound and get new frets."""
    b = P.get('base')
    if not b: return P
    shifted = P.get('shifted'); P = change(P, b['tuning'], b['capo']); respell(P, -P['base'].get('by', 0))
    for n in P['notes']:
        o = b['notes'].get(n['id'])
        if shifted and (not o or n.get('mine')): n['flags'].append(dict(kind='pitch', why='Corrected while the guitar sounded different; check this note.'))
        if o and not n.pop('mine', False):
            n.pop('orig', None); n['pitch'] = o[4]
            if n['id'] in b.get('grace', {}) and n.get('grace'): n['grace'] = b['grace'][n['id']]
            n['flags'] = [f for f in n['flags'] if not f['why'].startswith(RAISED)] + ([dict(kind='pitch', why=o[8])] if o[8] else [])
            if o[7] is not None: n['orig'] = o[7]
            n.update(acc=o[6], string=o[0], fret=o[1], lh=o[2], rh=o[3], flags=[f for f in n['flags'] if f['kind'] not in ('string', 'lh', 'rh')] + o[5])
    plain = lambda s: re.sub(r'^[A-G][#b]?|(?<=/)[A-G][#b]?', lambda m: str(7 * fifth(m[0]) % 12), s)
    for c in P['chords']:
        o = b['chords'].get(str(c['t']))
        if c.get('flag') == UNDER: c['flag'] = ''
        if o and plain(o[0]) == plain(c['name']): c['name'], c['flag'] = o
    P['key'] = b['key']
    P['barres'], P['positions'] = b['barres'], b['positions']
    for k in ('base', 'shifted', 'setup'): P.pop(k, None)
    if s := setup(P['tuning'], P['capo']): P['setup'] = s
    return P
