"""Draw a piano score with LilyPond, on screen (one SVG per line, notes carry their id) or on paper (PDF), and write MusicXML and MIDI."""
import hashlib, os, re, struct, subprocess, sys, tempfile
from pathlib import Path
from xml.sax.saxutils import escape
from transcribe import FIFTHS, TIMES

Q = 24
NAME = {3: '32', 6: '16', 9: '16.', 12: '8', 18: '8.', 24: '4', 36: '4.', 48: '2', 72: '2.', 96: '1', 108: None, 144: '1.'}
NAME = {k: v for k, v in NAME.items() if v}
TRIP = {4: (6, '16'), 8: (12, '8'), 12: (18, '8.'), 16: (24, '4')}          # sounding ticks -> (written ticks, name)
XTYPE = {'32': '32nd', '16': '16th', '8': 'eighth', '4': 'quarter', '2': 'half', '1': 'whole'}
esc = lambda s: re.sub(r'["\\\n\r]', ' ', str(s or ''))

# ---------- written values ----------
def pieces(t, d, mlen, beat, triplet, rest=False):
    """Break a length at barlines and beats into values that read easily: (start, ticks, in a triplet?)."""
    out = []
    while d > 0:
        o = t % mlen; b = o % beat; left = beat - b; bar = mlen - o; tri = triplet(t - b)
        if tri and (b or d < beat): n = max((x for x in TRIP if x <= min(d, left)), default=min(d, left)); out.append((t, n, True)); t += n; d -= n; continue
        if beat == 24:
            if b == 0:
                ok = [24, 12, 6, 3] + ([] if rest else [18])
                nxt = d > 24 and bar > 24 and triplet(t + 24)
                if not rest and not nxt: ok.append(36)
                if mlen == 96: ok += [48] if o in (0, 48) or (o == 24 and not rest) else []; ok += [72] if o in (0, 24) and not rest else []; ok += [96] if o == 0 else []
                elif mlen == 72: ok += [48] if not rest else []; ok += [72] if o == 0 else []
                else: ok += [48] if o == 0 else []
                n = max(x for x in ok if x <= min(d, bar)) if d >= 3 else d
            else:
                n = min(d, left); n = max((x for x in ((12, 6, 3) if rest or b % 6 else (18, 12, 6, 3)) if x <= n and (x < 6 or b % 6 == 0) and (x < 12 or rest is False or b % 12 == 0)), default=n)
                if b == 12 and d >= 24 and not rest and bar >= 36 and not triplet(t + 12) and (mlen != 96 or o % 48 == 12): n = 24
        else:
            if b == 0: n = max(x for x in ([72] if beat * 2 <= bar and o % 72 == 0 else []) + [36, 24, 12, 6, 3] + ([] if rest else [18]) if x <= d) if d >= 3 else d
            else: m = min(d, left); n = max((x for x in (24, 12, 6, 3) if x <= m and (x < 12 or b % 12 == 0) and (x < 6 or b % 6 == 0)), default=m)
        out.append((t, n, False)); t += n; d -= n
    return out

def events(P, hand, v):
    """Every written value of one voice, in order: dict(t, n, tri, notes, tie, start). notes is None for a rest, [] for an invisible one."""
    mlen = measure(P); beat = P['beat']; end = P['measures'] * mlen; at = {}
    H = [n for n in P['notes'] if n['hand'] == hand]
    for n in H:
        if n['v'] == v: at.setdefault(n['t'], []).append(n)
    tri = set()
    if beat == 24:
        for n in H:
            for x in (n['t'], n['t'] + n['d']):
                if x % 24 in (4, 8, 16, 20): tri.add(x - x % 24)
    triplet = lambda t: t in tri
    spans = sorted((n['t'], n['t'] + n['d']) for n in H); full = {n['t'] // mlen for n in H}; main = 1 if hand == 'R' else 2
    mine = {n['t'] // mlen for n in H if n['v'] == v} | {(n['t'] + n['d'] - 1) // mlen for n in H if n['v'] == v}
    out = []; t = 0
    def rest(a, b):
        while a < b:
            m = a // mlen; stop = min(b, (m + 1) * mlen)
            if stop - a == mlen: out.append(dict(t=a, n=mlen, tri=False, bar=True, notes=None if v == main and not any(s < stop and e > a for s, e in spans) else [])); a = stop; continue
            for x, n, k in pieces(a, stop - a, mlen, beat, triplet, True):
                silent = not any(s < x + n and e > x for s, e in spans)
                shown = k or v == main and silent or (v != main and silent and m not in mine)
                out.append(dict(t=x, n=n, tri=k, notes=None if shown else []))
            a = stop
    ts = sorted(at)
    for i, x in enumerate(ts):
        if x > t: rest(t, x)
        if x < t: continue
        g = sorted(at[x], key=lambda n: n['pitch']); stop = min(ts[i + 1] if i + 1 < len(ts) else end, end); d = min(max(n['d'] for n in g), stop - x); ps = pieces(x, d, mlen, beat, triplet)
        for k, (a, n, z) in enumerate(ps): out.append(dict(t=a, n=n, tri=z, notes=g, start=k == 0, tie=k < len(ps) - 1))
        t = x + d
    if t < end: rest(t, end)
    return out

def measure(P): n, b = TIMES[P['time']]; return n * b

def clefs(P, hand):
    """Clef and octave sign for each measure, changing only when a measure clearly needs it."""
    mlen = measure(P); home = 'treble' if hand == 'R' else 'bass'; by = {}; names = ('treble', 'bass'); K = P['measures']
    for n in P['notes']:
        if n['hand'] == hand: by.setdefault(n['t'] // mlen, []).append(n['pitch'])
    def cost(m, c):                                                         # notes outside the staff, by how far
        lo, hi = (62, 79) if c == 'treble' else (41, 59)
        return sum(max(0, lo - p, p - hi) for p in by.get(m, [])) / 3 + (.5 if c != home else 0)
    best = [{c: (cost(0, c) + (3 if c != home else 0), None) for c in names}]
    for m in range(1, K): best.append({c: min((best[-1][x][0] + cost(m, c) + (8 if x != c else 0), x) for x in names) for c in names})
    c = min(names, key=lambda c: best[-1][c][0]); path = []
    for m in range(K - 1, -1, -1): path.append(c); c = best[m][c][1]
    return [(c, c == 'treble' and bool(by.get(m)) and min(by[m]) >= 79 and max(by[m]) >= 91) for m, c in enumerate(reversed(path))]

# ---------- LilyPond ----------
def lname(s, p):
    step, al = s; o = (p - al - (0, 2, 4, 5, 7, 9, 11)[step]) // 12 - 4
    return 'cdefgab'[step] + {0: '', 1: 'is', -1: 'es', 2: 'isis', -2: 'eses'}[al] + ("'" * o if o > 0 else ',' * -o)

def lvoice(P, ev, a, b, o):
    """The events from tick a to b as LilyPond text."""
    mlen = measure(P); res = []; ev = [e for e in ev if a <= e['t'] < b]; intr = False
    for i, e in enumerate(ev):
        if i and e['t'] % mlen == 0: res.append('|')
        if e['tri'] and not intr: res.append('\\tuplet 3/2 {'); intr = True
        nm = TRIP[e['n']][1] if e['tri'] and e['n'] in TRIP else NAME.get(e['n'], '32')
        if e.get('bar'): s = f"{'R' if e['notes'] is None else 's'}1*{mlen}/96"
        elif not e['notes']: s = ('r' if e['notes'] is None else 's') + nm
        else:
            q = []
            for n in e['notes']:
                x = lname(n['spell'], n['pitch']); doubt = n['flags'] and o.get('marks')
                tw = f"\\tweak output-attributes #'((data-id . \"{n['id']}\") (data-t . {e['t']}))" if o.get('ids') else ''
                q.append(f"{tw} {chr(92) + 'tweak color #(rgb-color .78 .33 .05)' if doubt else ''} {x}")
            s = f"<{' '.join(q)}>{nm}" + ('~' if e['tie'] else '')
            if i == 0 and not e['start']: s += '\\repeatTie'
            if e['tie'] and i == len(ev) - 1: s = s.replace('~', '\\laissezVibrer')
        res.append(s)
        if intr and (e['t'] + e['n']) % 24 == 0: res.append('}'); intr = False
    if intr: res.append('}')
    return ' '.join(res)

def score(P, a, b, o, V):
    """Measures a to b (not included) as one \\score."""
    mlen = measure(P); k = P['key']; r = 'cdefgab'['CDEFGAB'.index(k[0])] + {'#': 'is', 'b': 'es'}.get(k.rstrip('m')[1:], '')
    n, d = P['time'].split('/'); staves = []
    for h in 'RL':
        cl = clefs(P, h); line = []; was = (None, False)
        for m in range(a, b):
            c, high = cl[m]; s = ''
            if c != was[0]: s += f'\\clef "{c}" '
            if high != was[1]: s += f'\\ottava #{int(high)} '
            was = (c, high); line.append(s + f's1*{mlen}/96')
        two = {m for m in range(a, b) if len({x['v'] for x in P['notes'] if x['hand'] == h and x['t'] // mlen == m}) > 1}
        voices = []
        for v in (1, 2):
            if v != (1 if h == 'R' else 2) and not two: continue
            parts = []
            for m in range(a, b): parts.append((('\\voiceOne ' if v == 1 else '\\voiceTwo ') if m in two else '\\oneVoice ', m))
            txt = lvoice(P, V[h, v], a * mlen, b * mlen, o); bars = txt.split(' | ')
            if len(bars) == len(parts): txt = ' | '.join(p + x for (p, m), x in zip(parts, bars))
            voices.append(f'\\new Voice {{ {txt} }}')
        tempo = f"\\tempo 4{'.' if P['beat'] == 36 else ''} = {P['tempo']}" if h == 'R' and a == 0 else ''
        head = f"\\key {r} \\{'minor' if k.endswith('m') else 'major'} {'' if a == 0 else chr(92) + 'omit Staff.TimeSignature'} \\time {n}/{d} {tempo}"
        staves.append(f"\\new Staff << {{ {head} {' | '.join(line)} {chr(92) + 'bar ' + chr(34) + '|.' + chr(34) if b >= P['measures'] else ''} }} {' '.join(voices)} >>")
    return f"\\score {{ \\new PianoStaff << \\set Score.currentBarNumber = #{a + 1} {' '.join(staves)} >> \\layout {{}} }}"

HEAD = r"""\version "2.25.12"
#(let* ((m (resolve-module '(lily output-svg))) (slow (module-ref m 'cache-font)) (seen (make-hash-table)))
   ;; the SVG writer searches the whole font again for every glyph; remember what it found
   (module-set! m 'cache-font (lambda k (or (hash-ref seen k) (let ((v (apply slow k))) (hash-set! seen k v) v))))
   ;; the Windows build misreads a text size with ten or more decimals; six are plenty
   (let ((text (module-ref m 'pango-description-to-text)))
     (module-set! m 'pango-description-to-text (lambda (s x) (let ((i (string-rindex s #\.)))
       (text (if (and i (string-every char-numeric? s (1+ i))) (substring s 0 (min (string-length s) (+ i 7))) s) x))))))
"""
LAYOUT = r"""\layout { \context { \Score \override SpacingSpanner.common-shortest-duration = #(ly:make-moment 1/16) \override MetronomeMark.font-size = #-1
    \override BarNumber.break-visibility = ##(#f #f #t) \override BarNumber.font-size = #-3 \override BarNumber.padding = #1.2 }
  \context { \Staff \accidentalStyle piano \mergeDifferentlyDottedOn \mergeDifferentlyHeadedOn } }
"""
FONTS = r'''property-defaults.fonts.serif = "Times New Roman, Liberation Serif, TeX Gyre Termes" property-defaults.fonts.sans = "Arial, Liberation Sans, Nimbus Sans" '''
WIDTH = r"indent = 0 oddHeaderMarkup = ##f evenHeaderMarkup = ##f oddFooterMarkup = ##f evenFooterMarkup = ##f paper-width = 250\mm page-breaking = #ly:one-page-breaking left-margin = 5\mm right-margin = 5\mm top-margin = 2\mm bottom-margin = 2\mm "

def lilypond():
    try: import lilypond as l; return str(l.executable())
    except ImportError: return 'lilypond'

def compile_ly(text, fmt):
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / 's.ly'; f.write_text(text, encoding='utf-8'); flags = {'creationflags': 0x08000000} if sys.platform == 'win32' else {}
        r = subprocess.run([lilypond(), '-dno-point-and-click', *(['-dbackend=svg'] if fmt == 'svg' else ['--pdf']), '-o', str(Path(d) / 's'), str(f)],
                           capture_output=True, text=True, encoding='utf-8', errors='replace', cwd=d, timeout=300, **flags)
        compile_ly.log = r.stderr; res = sorted(Path(d).glob(f's*.{fmt}'), key=lambda x: int(x.stem[2:] or 0) if len(x.stem) > 1 else 0)
        if not res: raise RuntimeError('The score could not be drawn. ' + r.stderr[-800:])
        return [x.read_bytes() for x in res]

def rows(P):
    """Measures on each line: about 44 moments, at most 5 measures."""
    mlen = measure(P); w = [len({(n['t']) for n in P['notes'] if n['t'] // mlen == m}) + 2 for m in range(P['measures'])]; out = []; a = 0
    while a < len(w):
        b = a + 1
        while b < len(w) and b - a < 5 and sum(w[a:b + 1]) <= 46: b += 1
        out.append((a, b)); a = b
    if len(out) > 1 and out[-1][1] - out[-1][0] == 1 and out[-2][1] - out[-2][0] > 2: x = out[-1][0] - 1; out[-2:] = [(out[-2][0], x), (x, out[-1][1])]
    return out

CACHE = {}
def lines(P, marks=True):
    """SVG for each line. Only lines that changed are drawn again."""
    V = {(h, v): events(P, h, v) for h in 'RL' for v in (1, 2)}; R = rows(P); o = dict(ids=True, marks=marks)
    S = [score(P, a, b, o, V) for a, b in R]; todo = [s for s in dict.fromkeys(S) if s not in CACHE]
    if todo:
        got = []
        for i in range(0, len(todo), 12):                                   # small groups keep LilyPond's memory low
            text = HEAD + '#(set-global-staff-size 18)\n' + LAYOUT + '\n'.join(f"\\book {{ \\paper {{ {WIDTH} ragged-right = ##f ragged-last = ##f }} \\header {{ tagline = ##f }} {s} }}" for s in todo[i:i + 12])
            g = compile_ly(text, 'svg')
            if len(g) != len(todo[i:i + 12]): raise RuntimeError('Some lines of the score could not be drawn.')
            got += g
        if len(CACHE) > 600: CACHE.clear()
        CACHE.update((s, g.decode('utf-8')) for s, g in zip(todo, got))
        missing = [s for s in S if s not in CACHE]
        if missing: return lines(P, marks)
    return [dict(svg=CACHE[s], a=a, b=b) for s, (a, b) in zip(S, R)]

def pdf(P, title, composer='', by='', marks=False):
    V = {(h, v): events(P, h, v) for h in 'RL' for v in (1, 2)}; title, composer, by = esc(title), esc(composer), esc(by)
    note = 'Transcribed from a recording by computer. Orange notes are uncertain.' if marks else ''
    paper = f"""\\paper {{ {FONTS} indent = 0 left-margin = 13\\mm right-margin = 13\\mm top-margin = 12\\mm bottom-margin = 11\\mm
  system-system-spacing.basic-distance = #17 system-system-spacing.padding = #3 markup-system-spacing.padding = #3 ragged-last-bottom = ##t print-first-page-number = ##f
  bookTitleMarkup = \\markup \\override #'(baseline-skip . 3.1) \\column {{ \\fill-line {{ \\fontsize #7 "{title}" }} \\vspace #0.25 \\fill-line {{ \\fontsize #1.5 \\bold "{composer}" }} \\vspace #0.3 \\fill-line {{ \\fontsize #-1 \\italic "{note}" \\fontsize #0 "{by}" }} }}
  scoreTitleMarkup = ##f oddHeaderMarkup = \\markup \\unless \\on-first-page \\fill-line {{ \\null \\fontsize #-1 \\italic "{title}" \\null }} evenHeaderMarkup = \\oddHeaderMarkup
  oddFooterMarkup = \\markup \\fill-line {{ \\fontsize #-1 \\fromproperty #'page:page-number-string }} evenFooterMarkup = \\oddFooterMarkup }}
"""
    text = HEAD + '#(set-global-staff-size 17)\n#(set-default-paper-size "a4")\n' + LAYOUT + paper + f'\\header {{ title = "{title}" tagline = ##f }}\n' + score(P, 0, P['measures'], dict(marks=marks), V)
    return compile_ly(text, 'pdf')[0]

# ---------- MusicXML ----------
def musicxml(P, title, composer=''):
    mlen = measure(P); V = {(h, v): events(P, h, v) for h in 'RL' for v in (1, 2)}; C = {h: clefs(P, h) for h in 'RL'}; n, d = P['time'].split('/'); X = []
    sign = dict(treble=('G', 2), bass=('F', 4))
    for m in range(P['measures']):
        X.append(f'<measure number="{m + 1}">')
        if not m:
            X.append(f"<attributes><divisions>{Q}</divisions><key><fifths>{FIFTHS[P['key']]}</fifths><mode>{'minor' if P['key'].endswith('m') else 'major'}</mode></key><time><beats>{n}</beats><beat-type>{d}</beat-type></time><staves>2</staves>")
            X += [f'<clef number="{i + 1}"><sign>{sign[C[h][0][0]][0]}</sign><line>{sign[C[h][0][0]][1]}</line></clef>' for i, h in enumerate('RL')]
            X.append(f"</attributes><direction placement=\"above\"><direction-type><metronome><beat-unit>quarter</beat-unit>{'<beat-unit-dot/>' if P['beat'] == 36 else ''}<per-minute>{P['tempo']}</per-minute></metronome></direction-type><staff>1</staff><sound tempo=\"{P['tempo'] * P['beat'] / Q:g}\"/></direction>")
        else:
            c = [f'<clef number="{i + 1}"><sign>{sign[C[h][m][0]][0]}</sign><line>{sign[C[h][m][0]][1]}</line></clef>' for i, h in enumerate('RL') if C[h][m][0] != C[h][m - 1][0]]
            if c: X.append('<attributes>' + ''.join(c) + '</attributes>')
        first = True
        for si, h in enumerate('RL'):
            for v in (1, 2):
                ev = [e for e in V[h, v] if e['t'] // mlen == m]
                if v != (1 if h == 'R' else 2) and not any(e['notes'] for e in ev): continue
                if not first: X.append(f'<backup><duration>{mlen}</duration></backup>')
                first = False; no = si * 2 + v
                for i, e in enumerate(ev):
                    if e['notes'] == []: X.append(f"<forward><duration>{e['n']}</duration><voice>{no}</voice><staff>{si + 1}</staff></forward>"); continue
                    nm = TRIP[e['n']][1] if e['tri'] and e['n'] in TRIP else NAME.get(e['n'], '32'); typ = f"<type>{XTYPE[nm.rstrip('.')]}</type>" + '<dot/>' * nm.count('.')
                    mod = '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' if e['tri'] else ''
                    tup = ''
                    if e['tri']:
                        same = [x for x in ev if x['tri'] and x['t'] // 24 == e['t'] // 24]
                        tup = '<tuplet type="start"/>' if same[0] is e else '<tuplet type="stop"/>' if same[-1] is e else ''
                    if e['notes'] is None:
                        X.append(f"<note><rest{' measure=' + chr(34) + 'yes' + chr(34) if e.get('bar') else ''}/><duration>{e['n']}</duration><voice>{no}</voice>{'' if e.get('bar') else typ}{mod}<staff>{si + 1}</staff>{'<notations>' + tup + '</notations>' if tup else ''}</note>"); continue
                    for j, q in enumerate(e['notes']):
                        step, al = q['spell']; octv = (q['pitch'] - al - (0, 2, 4, 5, 7, 9, 11)[step]) // 12 - 1
                        t1 = ('' if e['start'] else '<tie type="stop"/>') + ('<tie type="start"/>' if e['tie'] else ''); t2 = t1.replace('<tie ', '<tied ') + (tup if not j else '')
                        X.append(f"<note{' color=' + chr(34) + '#C7540D' + chr(34) if q['flags'] else ''}>{'<chord/>' if j else ''}<pitch><step>{'CDEFGAB'[step]}</step>{f'<alter>{al}</alter>' if al else ''}<octave>{octv}</octave></pitch><duration>{e['n']}</duration>{t1}<voice>{no}</voice>{typ}{mod}<staff>{si + 1}</staff>{'<notations>' + t2 + '</notations>' if t2 else ''}</note>")
        if m == P['measures'] - 1: X.append('<barline location="right"><bar-style>light-heavy</bar-style></barline>')
        X.append('</measure>')
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n'
            f'<score-partwise version="4.0"><work><work-title>{escape(str(title or ""))}</work-title></work><identification><creator type="composer">{escape(str(composer or ""))}</creator></identification>'
            '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">' + '\n'.join(X) + '</part></score-partwise>').encode()

# ---------- MIDI ----------
def midi(P):
    """The written notes at a steady tempo, one track per hand."""
    def var(x):
        b = [x & 127]; x >>= 7
        while x: b.append(x & 127 | 128); x >>= 7
        return bytes(reversed(b))
    def trk(ev):
        out = b''; t = 0
        for a, m in sorted(ev, key=lambda e: (e[0], e[1][0] & 0xF0 == 0x90)): out += var((a - t) * 20) + m; t = a
        out += b'\0\xff\x2f\0'; return b'MTrk' + struct.pack('>I', len(out)) + out
    n, d = P['time'].split('/'); us = round(60e6 / (P['tempo'] * P['beat'] / Q))
    T = [trk([(0, b'\xff\x51\x03' + us.to_bytes(3, 'big')), (0, bytes([255, 88, 4, int(n), {'4': 2, '8': 3}[d], 24, 8]))])]
    for c, h in enumerate('RL'):
        ev = []
        for x in P['notes']:
            if x['hand'] == h: ev += [(x['t'], bytes([0x90 | c, x['pitch'], max(1, min(127, x['vel']))])), (x['t'] + x['d'], bytes([0x80 | c, x['pitch'], 0]))]
        T.append(trk(ev))
    return b'MThd' + struct.pack('>IHHH', 6, 1, len(T), 480) + b''.join(T)
