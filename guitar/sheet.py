"""Print a score of the Compose section with LilyPond, in the style that engrave.py uses for paper."""
import threading
from fractions import Fraction as F
import engrave
from engrave import esc, ROMAN

W = 3840                                                 # ticks in a whole note, as in app/score.js
LOCK = threading.Lock()
SHARP, FLAT = 'c cis d dis e f fis g gis a ais b'.split(), 'c des d ees e f ges g aes a bes b'.split()
FIFTHS = {'C':0,'G':1,'D':2,'A':3,'E':4,'B':5,'F#':6,'F':-1,'Bb':-2,'Eb':-3,'Ab':-4,'Db':-5,'Gb':-6,
          'Am':0,'Em':1,'Bm':2,'F#m':3,'C#m':4,'G#m':5,'D#m':6,'Dm':-1,'Gm':-2,'Cm':-3,'Fm':-4,'Bbm':-5,'Ebm':-6}
TUNINGS = {(64,59,55,50,45,40): 'Standard tuning', (64,59,55,50,45,38): 'Drop D', (64,59,55,50,43,38): 'Drop D and G', (62,57,55,50,45,38): 'DADGAD',
           (64,59,55,50,45,40,36): '7 strings, low C', (64,59,55,50,45,40,35): '7 strings, low B'}

def length(b):
    n = F(W, b['d']) * {0: 1, 1: F(3, 2), 2: F(7, 4)}[b.get('dots', 0)]
    return n * F(b['tup'][1], b['tup'][0]) if b.get('tup') else n
def used(v): return sum((length(b) for b in v), F(0))
def value(b): return f"{b['d']}{'.' * b.get('dots', 0)}"
def skip(t): return f's1*{F(t) / W}'

def spell(p, acc, key):
    """LilyPond's name for a pitch, with the same choice of sharp or flat as on screen."""
    names = SHARP if acc == 'sharp' else FLAT if acc == 'flat' else FLAT if FIFTHS.get(key, 0) < 0 else SHARP
    s = names[p % 12]; o = p // 12 - 4
    return s + ("'" * o if o > 0 else ',' * -o)

def row(S, n, key):
    """The staff row of a note, counted in steps."""
    p = S['tuning'][n['s'] - 1] + n['f']; return 'cdefgab'.index(spell(p, n.get('acc'), key)[0]) + 7 * (p // 12)

def heads(S, voices):
    """The staff rows with a notehead in these voices for each moment, and whether they are dotted."""
    out = {}
    for v in voices:
        for x in flow(S, v):
            if x['b']['n']: a = out.setdefault(x['t'], [set(), False]); a[0].update(row(S, n, S['measures'][x['m']]['key']) for n in x['b']['n']); a[1] = a[1] or bool(x['b'].get('dots'))
    return out

def flow(S, v):
    """One voice as a flat list of beats, with ties, slurs and slides worked out. Each: m, t (from the start), b, and per string: hold, slur, into, slide."""
    out = []; at = F(0); prev = None; wait = {}
    for m, M in enumerate(S['measures']):
        t = at; bs = M['v'][v]
        if not bs: prev = None; wait = {}
        for b in bs:
            x = dict(m=m, t=t, b=b, hold=set(), slide={}, up=False, down=False); now = {}
            for n in b['n']:
                if n.get('tie') and prev and any(q['s'] == n['s'] for q in prev['b']['n']): prev['hold'].add(n['s'])
                w = wait.get(n['s'])
                if n.get('tie'):
                    if w: now[n['s']] = w
                    continue
                if w:
                    if 'sl' in w[1]['tech']: prev['slide'][n['s']] = n['s']
                    else: w[0]['up'] = x['down'] = True
                if {'h', 'sl'} & set(n.get('tech', [])): now[n['s']] = (x, n)
            wait = now; out.append(x); prev = x; t += length(b)
        size = bar(M)
        if bs and used(bs) < size: prev = None; wait = {}
        at += room(M)
    return out
def bar(M): return F(M.get('pickup') or F(W * M['time'][0], M['time'][1]))
def room(M): return max([bar(M)] + [used(v) for v in M['v']])

def music(S, v, tab, opts, sounding, first=False):
    """The notes of one voice as LilyPond text, measure by measure."""
    X = flow(S, v); by = {}; out = []; seen = set(); slur = False; others = {} if tab else heads(S, range(v) if v else (1, 2))
    for x in X: by.setdefault(x['m'], []).append(x)
    for m, M in enumerate(S['measures']):
        t = F(0); line = []; group = None
        if not any(M['v']) and first and not tab: out.append(f'R1*{room(M) / W} |'); continue
        for i, x in enumerate(by.get(m, [])):
            b = x['b']; tup = tuple(b['tup']) if b.get('tup') else None; s = ''
            if group and group[0] != tup: line.append('}'); group = None
            if tup and not group: group = [tup, F(0), F(W, b['d']) * tup[1]]; s += f'\\tuplet {tup[0]}/{tup[1]} {{ '
            post = ''; notes = [n for n in b['n'] if not (tab and n.get('tie'))]; ns = sorted(notes, key=lambda n: S['tuning'][n['s'] - 1] + n['f'])
            tech = {k for n in ns if not n.get('tie') for k in n.get('tech', [])}; fx = b.get('fx', [])
            if not ns:
                quiet = not any(a < x['t'] + length(b) and e > x['t'] for a, e in sounding)
                if tab or (v and (M['v'][0] or not quiet)): s += 's' + value(b)
                else: s += ('' if quiet else '\\once \\override Rest.staff-position = #4 ') + 'r' + value(b)
            else:
                body = []
                for n in ns:
                    q = '\\deadNote ' if 'x' in n.get('tech', []) else ''
                    q += spell(S['tuning'][n['s'] - 1] + n['f'] + engrave.TABUP * tab, n.get('acc'), M['key'])
                    if tab: q += f"\\{n['s']}"
                    elif not n.get('tie'):
                        if opts['lh'] and n.get('lh') and (n['s'], n['f'], n['lh']) not in seen: q += f"-{n['lh']}"
                        if opts['rh'] and n.get('rh'): q += f"\\rightHandFinger #{'pima'.index(n['rh']) + 1} "
                    if 'nh' in n.get('tech', []): q += '\\harmonic'
                    if n['s'] in x['hold'] and not tab: q += '~'
                    body.append(q)
                seen = {(n['s'], n['f'], n.get('lh')) for n in ns}
                nxt = next((y for y in X if y['t'] == x['t'] + length(b)), None) if x['slide'] else None
                if nxt:
                    to = sorted([n for n in nxt['b']['n'] if not (tab and n.get('tie'))], key=lambda n: S['tuning'][n['s'] - 1] + n['f'])
                    pairs = [(a, c) for a, n in enumerate(ns) for c, k in enumerate(to) if n['s'] == k['s'] and n['s'] in x['slide']]
                    if pairs: s += "\\once \\set glissandoMap = #'(" + ' '.join(f'({a} . {c})' for a, c in pairs) + ') '; post += '\\glissando'
                # Of two notes one step apart, LilyPond moves the lower one right, or left where the upper one has a dot in its own space.
                # The finger numbers of the note on the right go to its right, or they would fall on the other notehead (as in engrave.py).
                theirs, dot = others.get(x['t'], ((), False)); steps = [row(S, n, M['key']) for n in ns if n.get('lh') and not n.get('tie')]
                if any(k + 1 in theirs and not (dot and k % 2 == 0) for k in steps) if v else any(k - 1 in theirs and b.get('dots') and k % 2 for k in steps): s += "\\once \\set fingeringOrientations = #'(right) "
                s += f"<{' '.join(body)}>{value(b)}"
                if not tab:
                    if 'st' in tech: post += '-.'
                    if 'ac' in tech: post += '->'
                    if 'ap' in tech: post += '-\\markup \\italic \\fontsize #-2 "ap."'
                    if 'v' in tech: post += '^\\markup \\italic \\fontsize #-1 "vib."'
                    if 'pm' in tech: post += '_\\markup \\italic \\fontsize #-1 "pizz."'
                    if 'ah' in tech: post += '^\\markup \\italic \\fontsize #-1 "a.h."'
                    if 'arp' in fx: post += '\\arpeggio'
                    if 'ras' in fx: post += '^\\markup \\italic \\fontsize #-1 "rasg."'
                if x['down'] and slur: post += ')'; slur = False
                if x['up'] and not slur: post += '('; slur = True
            if 'golpe' in fx and not tab: post += '_\\markup \\italic \\fontsize #-1 "golpe"'
            s += post
            if group:
                group[1] += length(b)
                if (group[1] / group[2]).denominator == 1: s += ' }'; group = None
            line.append(s); t += length(b)
        if group: line.append('}')
        if t < room(M): line.append(skip(room(M) - t))
        out.append(' '.join(line) + ' |')
    return '\n'.join(out)

def signs(S):
    """Keys, times, tempos, sections, repeats and uneven measures, on skips under the notes."""
    out = []; key = time = None; end = []; odd = False; last = len(S['measures']) - 1
    for m, M in enumerate(S['measures']):
        r = M.get('rep', {}); alt = r.get('alt', 0); before = S['measures'][m - 1].get('rep', {}).get('alt', 0) if m else 0; s = []; cmd = end; end = []
        if alt and alt != before: cmd.append('(volta "%s")' % ', '.join(f'{k + 1}.' for k in range(8) if alt >> k & 1))
        if r.get('open') and m: cmd.append('start-repeat')
        if cmd: s.append("\\set Score.repeatCommands = #'(" + ' '.join(cmd) + ')')
        if M['key'] != key: key = M['key']; s.append(f"\\key {key[0].lower()}{ {'#': 'is', 'b': 'es'}.get(key.rstrip('m')[1:], '') } \\{'minor' if key.endswith('m') else 'major'}")
        if M['time'] != time: time = M['time']; s.append(f'\\time {time[0]}/{time[1]}'); odd = False
        L = room(M)
        if L != F(W * time[0], time[1]) or odd: odd = L != F(W * time[0], time[1]); s.append(f'\\set Timing.measureLength = #(ly:make-moment {L / W})')
        if not m and M.get('pickup'): s.append('\\set Score.currentBarNumber = #0')
        if M.get('sec'): s.append(f"\\mark \\markup \\fontsize #-2 \\box \"{esc(M['sec'])}\"")
        if M.get('tempo'): s.append(f"\\tempo 4 = {round(M['tempo'])}")
        s.append(skip(L)); out.append(' '.join(s) + ' |'); nxt = S['measures'][m + 1].get('rep', {}).get('alt', 0) if m < last else 0
        if alt and alt != nxt: end.append('(volta #f)')
        if r.get('close'): end.append('end-repeat')
    out.append("\\set Score.repeatCommands = #'(" + ' '.join(end) + ')' if end else ''); out.append('' if 'end-repeat' in end else '\\bar "|."'); return '\n'.join(out)

def line(S, items, aff, pad):
    """Text above or below the staff at exact places."""
    if not items: return ''
    out = []; at = F(0)
    for M in S['measures']:
        stop = at + room(M); ts = sorted({at, stop} | {t for t in items if at <= t < stop})
        out += [skip(b - a) + items.get(a, '') for a, b in zip(ts, ts[1:])]; at = stop
    if at in items: out.append('s1*0' + items[at])
    return f"\\new Dynamics \\with {{ \\override VerticalAxisGroup.staff-affinity = #{aff} \\override VerticalAxisGroup.nonstaff-relatedstaff-spacing.padding = #{pad} \\override VerticalAxisGroup.nonstaff-nonstaff-spacing.padding = #1 }} {{ {' '.join(out)} }}"

def text(S, opts):
    live = [v for v in range(3) if any(M['v'][v] for M in S['measures'])] or [0]; T = S['tuning']; N = []; sounding = []; ch = {}; pos = {}; barres = []; at = F(0); times = {}
    for v in live:
        for x in flow(S, v):
            for n in x['b']['n']:
                sounding.append((x['t'], x['t'] + length(x['b'])))
                if not n.get('tie'): N.append(dict(t=x['t'], pitch=T[n['s'] - 1] + n['f'], string=n['s'], fret=n['f'], lh=n.get('lh', 0), part=('up', 'mid', 'low')[v]))
    for M in S['measures']:
        L = room(M); near = lambda t: at + min(F(t), L - 1)
        for c in M.get('ch', []): ch[near(c['t'])] = f"^\\markup \\fontsize #-1 \"{esc(c['name'])}{' ?' if c.get('why') else ''}\""
        for c in M.get('pos', []):
            name = c['name']; half = name.startswith('½C'); rest = name[2:] if half else name[1:] if name.startswith('C') else ''
            if rest in ROMAN[1:]: barres.append(dict(t=near(c['t']), fret=ROMAN.index(rest), strings=3 if half else len(T)))
            else: pos[near(c['t'])] = f"^\\markup \\fontsize #-3 \\bold \"{esc(name)}\""
        at += L
    ring = lambda s: f'\\markup \\fontsize #-4 \\circle \\pad-x #0.2 "{s}"'; mark = lambda b: f"\\markup \\fontsize #-3 \\bold \"{'' if b['strings'] >= len(T) else '1/2 '}C {ROMAN[b['fret']]}\""
    P = dict(tuning=T, barres=barres, positions=[dict(t=t) for t in pos]); over = engrave.spans(engrave.barre_runs(P, N), mark, ('line', -.8), 3) if opts['lh'] else {}
    if opts['lh']:
        for t, s in pos.items(): over[t] = over.get(t, '') + s
    up = engrave.spans(engrave.string_runs(P, N, 'up'), ring, ('dashed-line', -.8)); low = engrave.spans(engrave.string_runs(P, N, 'low'), ring, ('dashed-line', .8))
    how = {0: ('\\voiceOne', 'up') if len(live) > 1 else ('\\oneVoice', 'up'), 1: ('\\voiceOne', 'up') if 0 not in live else ('\\voiceFour', 'down') if 2 in live else ('\\voiceTwo', 'down'), 2: ('\\voiceTwo', 'down') if len(live) > 1 else ('\\oneVoice', 'down')}
    if live == [1]: how[1] = ('\\oneVoice', 'up')
    staff = '\n'.join(f"\\new Voice {{ {how[v][0]} \\set fingeringOrientations = #'(left) \\set strokeFingerOrientations = #'({how[v][1]}) {music(S, v, False, opts, sounding, v == live[0])} }}" for v in live)
    tabs = '\n'.join(f'\\new TabVoice {{ {music(S, v, True, opts, sounding)} }}' for v in live)
    tun = ' '.join(spell(p + engrave.TABUP, None, 'C') for p in reversed(T))
    return f"""\\score {{ \\new StaffGroup <<
{line(S, ch if opts['names'] else {}, 'DOWN', .8)}
{line(S, over, 'DOWN', .8)}
{line(S, up, 'DOWN', .6)}
\\new Staff \\with {{ \\clef "treble_8" \\accidentalStyle modern \\mergeDifferentlyHeadedOn \\mergeDifferentlyDottedOn }} << {{ {signs(S)} }}
{staff} >>
{line(S, low, 'UP', .6)}
\\new TabStaff \\with {{ stringTunings = \\stringTuning <{tun}> \\clef "moderntab" }} << {tabs} >>
>> \\layout {{}} }}"""

def setup(S):
    name = TUNINGS.get(tuple(S['tuning'])) or 'Strings ' + ' '.join('C C# D D# E F F# G G# A A# B'.split()[p % 12] + str(p // 12 - 1) for p in reversed(S['tuning']))
    if not S.get('capo'): return name
    return f"Capo {S['capo']}" if name == 'Standard tuning' else f"{name}, capo {S['capo']}"

def pdf(S, opts):
    o = {k: bool(opts.get(k)) for k in ('lh', 'rh', 'names')}
    with LOCK: return engrave.page(text(S, o), S['title'], S['composer'], setup(S), '', short=sum(room(M) for M in S['measures']) < 5 * W)
