"""Draw a piece with LilyPond. Returns SVG pages whose notes carry their id, plus a PDF on request."""
import hashlib, os, re, subprocess, sys, tempfile
from pathlib import Path

VCOL = dict(melody='#c2410c', inner='#23728a', bass='#5b3a9e')
DUR = {8: '2', 6: '4.', 4: '4', 3: '8.', 2: '8', 1: '16', 16: '1', 12: '2.'}
STEP = {'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
# LilyPond's Windows build gets "negative whole number minus fraction" wrong, which loses frets such as string 3 fret 1
# and string 5 fret 3. Tab notes and tuning both go up two octaves: the frets stay the same and no number is negative.
TABUP = 24
KEYS = {'C':0,'G':1,'D':2,'A':3,'E':4,'B':5,'F#':6,'F':-1,'Bb':-2,'Eb':-3,'Ab':-4,'Db':-5,
        'Am':0,'Em':1,'Bm':2,'F#m':3,'C#m':4,'G#m':5,'Dm':-1,'Gm':-2,'Cm':-3,'Fm':-4,'Bbm':-5}
SHARPS = 'c cis d dis e f fis g gis a ais b'.split()
FLATS = 'c des d ees e f ges g aes a bes b'.split()

def bass(P): return P['tuning'][0] <= 52          # as in app/instrument.js
NOTE = {'v': '^\\markup \\italic "vib."', 'pm': '_\\markup \\fontsize #-2 "P.M."', 'ah': '^\\markup \\fontsize #-2 "P.H."', 'b': '^\\markup \\fontsize #-2 "full\u2191"', 'bh': '^\\markup \\fontsize #-2 "\u00bd\u2191"', 'tp': '^\\markup \\fontsize #-2 "T"'}

def lilypond():
    try:
        import lilypond as l; return str(l.executable())
    except ImportError: return 'lilypond'

def pitch(p, acc, flat_key):
    names = SHARPS if acc == 'sharp' or (acc != 'flat' and not flat_key) else FLATS
    o = p // 12 - 4                                    # LilyPond's plain c is C3 (48)
    return names[p % 12] + ("'" * o if o > 0 else ',' * -o)

def split(t, d, mlen, beat=4):
    """Break a length at barlines and beats into values that read easily."""
    out = []
    while d > 0:
        b, bar = t % beat, mlen - t % mlen
        n = min(d, bar)
        if b: n = min(n, beat - b)
        elif n > beat: n = n if n in (6, 8, 12, 16) and t % 8 == 0 else beat
        n = max(x for x in DUR if x <= n)
        out.append((t, n)); t += n; d -= n
    return out

def layout(P):
    """Give every note upper or lower stems. Inner notes struck with the melody share its stem when they can."""
    N = [dict(n) for n in P['notes']]
    mel = sorted({n['t'] for n in N if n['voice'] == 'melody'})
    inn = sorted({n['t'] for n in N if n['voice'] == 'inner'})
    md = {t: max(n['d'] for n in N if n['voice'] == 'melody' and n['t'] == t) for t in mel}
    for t in inn:
        g = [n for n in N if n['voice'] == 'inner' and n['t'] == t]
        if t in md:
            nxt = next((x for x in mel if x > t), t + 99)
            busy = any(t < x < t + min(md[t], nxt - t) for x in inn)   # inner line moves under a held melody note
            if not busy:
                for n in g: n['part'] = 'up'; n['d'] = min(md[t], nxt - t)
    for n in N:
        n.setdefault('part', 'up' if n['voice'] == 'melody' else 'mid' if n['voice'] == 'inner' else 'low')
    # an inner note under silence in the melody can also use the upper stems
    ups = sorted({(n['t'], n['t'] + n['d']) for n in N if n['part'] == 'up'})
    for t in sorted({n['t'] for n in N if n['part'] == 'mid'}):
        g = [n for n in N if n['part'] == 'mid' and n['t'] == t]
        nxt = min([a for a, b in ups if a > t], default=t + 99)
        now = max((a for a, b in ups if a <= t), default=None)       # only the latest upper note can still be held
        if any(b > t for a, b in ups if a == now): continue
        for n in g: n['part'] = 'up'; n['d'] = min(n['d'], nxt - t)
        ups = sorted(set(ups) | {(t, t + g[0]['d'])})
    # What is left moves under a held melody note. Drawn as a third voice, its beams run through the bass notes, so it
    # shares the lower stems with the bass, as in printed guitar music. Only the drawing changes, not the stored lengths.
    for n in N:
        if n['part'] == 'mid': n['part'] = 'low'
    return N

def voice(P, N, part, tab, opts, marks):
    mlen = P['time'][0] * 16 // P['time'][1]; end = P['measures'] * mlen
    flat = KEYS.get(P['key'], 0) < 0
    at = {}
    for n in N:
        if n['part'] == part: at.setdefault(n['t'], []).append(n)
    ts = sorted(at); out = []; t = 0
    allon = sorted((n['t'], min(n['t'] + n['d'], end)) for n in N)
    def rest(a, d):
        for x, n in split(a, d, mlen):
            silent = part == 'up' and not tab and not any(s < x + n and e > x for s, e in allon)
            out.append((x, f"{'r' if silent else 's'}{DUR[n]}", 0))
    pr = opts.get('print'); shown = set()
    for i, x in enumerate(ts):
        if x > t: rest(t, x - t)
        g = sorted(at[x], key=lambda n: n['pitch'])
        before, shown = shown, {(q['pitch'], q['string'], q['lh']) for q in g}
        nx = ts[i + 1] if i + 1 < len(ts) else end
        d = max(1, min(max(n['d'] for n in g), nx - x, end - x))
        ps = split(x, d, mlen)
        for k, (a, n) in enumerate(ps):
            if tab and k: out.append((a, f's{DUR[n]}', 0)); continue
            notes = []
            for q in g:
                s = '' if pr else f"\\tweak output-attributes #'((data-id . \"{q['id']}\") (data-t . {a})) "
                s += pitch(q['pitch'] + TABUP * tab, q.get('acc'), flat)
                if tab: s += f"\\{q['string']}"
                elif not k:
                    if opts['lh'] and q['lh'] and not (pr and (q['pitch'], q['string'], q['lh']) in before): s += f"-{q['lh']}"
                    if opts['rh'] and q['rh']: s += f"\\rightHandFinger #{'pima'.index(q['rh']) + 1} "
                tech = q.get('tech') or []
                if 'nh' in tech: s += '\\harmonic'
                if 'x' in tech: s = '\\deadNote ' + s
                notes.append(s)
            post = '~' if k < len(ps) - 1 and not tab else ''
            if not k and not tab:
                tech = {y for q in g for y in (q.get('tech') or [])}
                if 'st' in tech: post += '-.'
                if 'ac' in tech: post += '->'
                post += ''.join(m for k, m in NOTE.items() if k in tech and not (k in ('pm', 'v') and i and k in {y for q in at[ts[i - 1]] for y in (q.get('tech') or [])}))
            if not k and k == len(ps) - 1 and {y for q in g for y in (q.get('tech') or [])} & {'h'} and i + 1 < len(ts): post += '('
            if not k and i and 'h' in {y for q in at[ts[i - 1]] for y in (q.get('tech') or [])}: post += ')'
            if not k and {y for q in g for y in (q.get('tech') or [])} & {'sl'} and i + 1 < len(ts): post += '\\glissando'
            out.append((a, f"<{' '.join(notes)}>{DUR[n]}{post}", k > 0))
        t = x + d
    if t < end: rest(t, end - t)
    return out

def cut(ev, a, b, mlen):
    """The events of ticks a to b, with half ties where a note crosses the line."""
    res = []; ev = [e for e in ev if a <= e[0] < b]
    for i, (x, s, cont) in enumerate(ev):
        if i and x % mlen == 0: res.append('|')
        if not i and cont and a: s += '\\repeatTie'
        if i == len(ev) - 1 and '~' in s: s = s.replace('~', '\\laissezVibrer')
        res.append(s)
    return ' '.join(res)

def markline(P, items, start, end):
    """Text above the staff at exact ticks, on spacer rests."""
    mlen = P['time'][0] * 16 // P['time'][1]
    ts = sorted(set(t for t in items if start <= t < end) | {start, end}); out = []
    for a, b in zip(ts, ts[1:]):
        for k, (x, n) in enumerate(split(a, b - a, mlen)):
            out.append(f"s{DUR[n]}" + (items[a] if k == 0 and a in items else ''))
    return ' '.join(out)

def esc(s): return re.sub(r'["\\]', '', s)


HEAD = r"""\version "2.25.12"
#(let* ((m (resolve-module '(lily output-svg))) (slow (module-ref m 'cache-font)) (seen (make-hash-table)))
   ;; the SVG writer searches the whole font again for every glyph; remember what it found
   (module-set! m 'cache-font (lambda k (or (hash-ref seen k) (let ((v (apply slow k))) (hash-set! seen k v) v))))
   ;; the Windows build misreads a text size with ten or more decimals; six are plenty
   (let ((text (module-ref m 'pango-description-to-text)))
     (module-set! m 'pango-description-to-text (lambda (s x) (let ((i (string-rindex s #\.)))
       (text (if (and i (string-every char-numeric? s (1+ i))) (substring s 0 (min (string-length s) (+ i 7))) s) x))))))
"""
LAYOUT = r"""\layout { \context { \Score \override SpacingSpanner.common-shortest-duration = #(ly:make-moment 1/16)
    \override BarNumber.break-visibility = ##(#f #f #t) \override BarNumber.color = "#a33" barNumberVisibility = #all-bar-numbers-visible }
  \context { \Staff \override Fingering.font-size = #-5 \override StringNumber.stencil = ##f \override StrokeFinger.font-size = #-3
    \override Fingering.staff-padding = #'() \override Rest.staff-position = #0 }
  \context { \TabStaff \override TabNoteHead.font-size = #-1 \override TabNoteHead.whiteout = ##t } }
"""
PAPER = 'indent = 0 oddHeaderMarkup = ##f evenHeaderMarkup = ##f oddFooterMarkup = ##f evenFooterMarkup = ##f system-system-spacing.basic-distance = #17 '
ROMAN = ['','I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII','XIV','XV','XVI','XVII','XVIII','XIX','XX','XXI','XXII']

def scores(P, opts, per):
    """One \\score per line of `per` measures (or a single one when per is 0)."""
    N = layout(P); mlen = P['time'][0] * 16 // P['time'][1]; M = P['measures']; per = per or M
    ch = {c['t']: f"^\\markup \\fontsize #-1 \\sans \"{esc(c['name'])}{' ?' if c.get('flag') else ''}\"" for c in P['chords']}
    ps = {p['t']: p['name'] for p in P.get('positions', [])}
    for b in P.get('barres', []): ps[b['t']] = ('C' if b['strings'] == 6 else '½C') + ROMAN[b['fret']]
    pos = {t: f"^\\markup \\fontsize #-2 \\italic \"{esc(s)}\"" for t, s in ps.items()}
    parts = [p for p in ('up', 'low') if any(n['part'] == p for n in N)] or ['up']; cmd = dict(up='\\voiceOne', low='\\voiceTwo') if len(parts) > 1 else {parts[0]: '\\oneVoice'}
    V = {p: voice(P, N, p, False, opts, None) for p in parts}; T = {p: voice(P, N, p, True, opts, None) for p in parts}
    k = P['key']; mode = 'minor' if k.endswith('m') else 'major'; r = k[0].lower() + {'#':'is','b':'es'}.get(k.rstrip('m')[1:], '')
    tun = ' '.join(pitch(p + TABUP, None, False) for p in reversed(P['tuning'])); n, d = P['time']; out = []
    for m in range(0, M, per):
        a, b = m * mlen, min(M, m + per) * mlen; last = m + per >= M
        first = f"\\tempo 4 = {round(P['tempo'])}" if not m else '\\omit Staff.TimeSignature'
        end = '\\bar "|."' if last else ''
        up = ' '.join(f"\\new Voice {{ {cmd[p]} \\set fingeringOrientations = #'(left) \\set strokeFingerOrientations = #'({'up' if p == 'up' else 'down'}) {cut(V[p], a, b, mlen)} {end} }}" for p in parts)
        lo = ' '.join(f"\\new TabVoice {{ {cut(T[p], a, b, mlen)} }}" for p in parts)
        out.append((f"""\\score {{ \\new StaffGroup <<
  \\new Dynamics \\with {{ \\override VerticalAxisGroup.staff-affinity = #DOWN \\override VerticalAxisGroup.nonstaff-nonstaff-spacing.padding = #0.7 }} {{ {markline(P, ch, a, b)} }}
  \\new Dynamics \\with {{ \\override VerticalAxisGroup.staff-affinity = #DOWN }} {{ {markline(P, pos, a, b)} }}
  \\new Staff \\with {{ \\clef "{'bass_8' if bass(P) else 'treble_8'}" \\accidentalStyle modern-voice-cautionary \\mergeDifferentlyHeadedOn \\mergeDifferentlyDottedOn }} <<
    {{ \\set Score.currentBarNumber = #{m + 1} \\bar "" \\key {r} \\{mode} \\time {n}/{d} {first} }} {up} >>
  \\new TabStaff \\with {{ stringTunings = \\stringTuning <{tun}> }} << {lo} >>
>> \\layout {{}} }}""", last and (M - m) < per * .7))
    return out

# ---- The printed page. It follows the usual look of printed guitar music: Times text, sans tab numbers, circled string
# numbers, barres with a bracket, about four measures a line. The score on screen does not use anything below.
PRINT_FONTS = r'''property-defaults.fonts.serif = "Times New Roman, Liberation Serif, TeX Gyre Termes" property-defaults.fonts.sans = "Arial, Liberation Sans, Nimbus Sans" '''
PRINT_LAYOUT = r'''\layout { \context { \Score \override SpacingSpanner.common-shortest-duration = #(ly:make-moment 1/16)
    \override SpacingSpanner.spacing-increment = #1.8
    \remove Bar_number_engraver \override MetronomeMark.font-size = #-1 }
  \context { \Staff \consists Bar_number_engraver barNumberVisibility = #all-bar-numbers-visible
    \override BarNumber.break-visibility = ##(#f #t #t) \override BarNumber.font-size = #-4.5 \override BarNumber.self-alignment-X = #LEFT
    \override BarNumber.outside-staff-priority = #(lambda (g) (if (eqv? (ly:item-break-dir g) RIGHT) #f 100))
    \override BarNumber.Y-offset = #(lambda (g) (if (eqv? (ly:item-break-dir g) RIGHT) 4.4 (ly:side-position-interface::y-aligned-side g)))
    \override BarNumber.padding = #0.4 \override BarNumber.outside-staff-padding = #0.2
    \omit ClefModifier \override Fingering.font-size = #-6 \override StringNumber.stencil = ##f \override StrokeFinger.font-size = #-3
    \override Fingering.staff-padding = #'() \override Rest.staff-position = #0 }
  \context { \Dynamics \override TextScript.font-shape = #'upright \override TextSpanner.font-shape = #'upright \override TextSpanner.bound-details.left.stencil-align-dir-y = #CENTER
    \override TextSpanner.bound-details.right-broken.text = ##f \override TextSpanner.dash-period = #1.2 \override TextSpanner.dash-fraction = #0.6 \override TextSpanner.bound-details.right.padding = #-1.2 \override TextSpanner.bound-details.left.padding = #0 }
  \context { \TabStaff \override TabNoteHead.font-family = #'sans \override TabNoteHead.font-series = #'normal
    \override TabNoteHead.font-size = #-2.5 \override TabNoteHead.whiteout = ##t } }
'''

def spans(runs, label, style, least=1):
    """Marks for a line above or below the staff. A run of several notes gets a line that ends in a hook."""
    out = {}; hook = style[1]
    for a, b, v in runs:
        if b - a < least: out[a] = out.get(a, '') + '^' + label(v); continue
        out[a] = out.get(a, '') + (f"\\tweak style #'{style[0]} \\tweak bound-details.left.text {label(v)} "
                                   f"\\tweak bound-details.right.text \\markup \\draw-line #'(0 . {hook}) \\startTextSpan")
        out[b] = '\\stopTextSpan' + out.get(b, '')
    return out

def string_runs(P, N, part):
    """Where the outer note of a part is not on its lowest-fret string, and for how many notes in a row."""
    at = {}; runs = []; last = None
    for n in N:
        if n['part'] == part: at.setdefault(n['t'], []).append(n)
    for t in sorted(at):
        n = (max if part == 'up' else min)(at[t], key=lambda q: q['pitch']); s = n['string']
        odd = any(n['pitch'] >= p for p in P['tuning'][:s - 1])
        if odd and last == s: runs[-1][1] = t
        elif odd: runs.append([t, t, s])
        last = s if odd else None
    return runs

def barre_runs(P, N):
    """A barre has a start only. Its line runs while the notes still fit under it: no lower fret, no open string it covers,
    no first finger elsewhere, and no new position or barre."""
    B = sorted(P.get('barres', []), key=lambda b: b['t']); new = sorted({b['t'] for b in B} | {p['t'] for p in P.get('positions', [])}); runs = []
    for b in B:
        stop = min([t for t in new if t > b['t']], default=10 ** 9); end = b['t']
        for t in sorted({n['t'] for n in N if b['t'] <= n['t'] < stop}):
            g = [n for n in N if n['t'] == t]
            if any((n['fret'] < b['fret'] and (n['fret'] or n['string'] <= b['strings'])) or (n['lh'] == 1 and n['fret'] != b['fret']) for n in g): break
            end = t
        runs.append([b['t'], end, b])
    return runs

def printed(P, opts):
    """The whole piece as one \\score for paper."""
    N = layout(P); mlen = P['time'][0] * 16 // P['time'][1]; end = P['measures'] * mlen; o = dict(opts, print=True)
    ch = {c['t']: f"^\\markup \\fontsize #-1 \"{esc(c['name'])}{' ?' if c.get('flag') else ''}\"" for c in P['chords']} if opts.get('chords', True) else {}
    ring = lambda s: f'\\markup \\fontsize #-4 \\circle \\pad-x #0.2 "{s}"'
    bar = lambda b: f"\\markup \\fontsize #-3 \\bold \"{'' if b['strings'] >= len(P['tuning']) else '1/2 '}C {ROMAN[b['fret']]}\""
    line = lambda items, aff, pad: f"\\new Dynamics \\with {{ \\override VerticalAxisGroup.staff-affinity = #{aff} \\override VerticalAxisGroup.nonstaff-relatedstaff-spacing.padding = #{pad} \\override VerticalAxisGroup.nonstaff-nonstaff-spacing.padding = #1 }} {{ {markline(P, items, 0, end)} }}" if items else ''
    up = spans(string_runs(P, N, 'up'), ring, ('dashed-line', -.8)); low = spans(string_runs(P, N, 'low'), ring, ('dashed-line', .8))
    k = P['key']; r = k[0].lower() + {'#':'is','b':'es'}.get(k.rstrip('m')[1:], ''); n, d = P['time']
    tun = ' '.join(pitch(p + TABUP, None, False) for p in reversed(P['tuning']))
    v = lambda p, cmd, side: f"\\new Voice {{ {cmd} \\set fingeringOrientations = #'(left) \\set strokeFingerOrientations = #'({side}) {cut(voice(P, N, p, False, o, None), 0, end, mlen)} \\bar \"|.\" }}"
    tabs = ' '.join(f"\\new TabVoice {{ {cut(voice(P, N, p, True, o, None), 0, end, mlen)} }}" for p in ('up', 'low') if p == 'up' or any(n['part'] == p for n in N))
    solo = not any(n['part'] == 'low' for n in N); above, below = v('up', '\\oneVoice' if solo else '\\voiceOne', 'up'), '' if solo else v('low', '\\voiceTwo', 'down')
    return f"""\\score {{ \\new StaffGroup <<
  {line(ch, 'DOWN', .8)}
  {line(spans(barre_runs(P, N), bar, ('line', -.8), 3), 'DOWN', .8)}
  {line(up, 'DOWN', .6)}
  \\new Staff \\with {{ \\clef "{'bass_8' if bass(P) else 'treble_8'}" \\accidentalStyle modern \\mergeDifferentlyHeadedOn \\mergeDifferentlyDottedOn }} <<
    {{ \\key {r} \\{'minor' if k.endswith('m') else 'major'} \\time {n}/{d} \\tempo 4 = {round(P['tempo'])} }} {above} {below} >>
  {line(low, 'UP', .6)}
  \\new TabStaff \\with {{ stringTunings = \\stringTuning <{tun}> \\clef "moderntab" }} << {tabs} >>
>> \\layout {{}} }}"""

def compile_ly(text, fmt):
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / 's.ly'; f.write_text(text, encoding='utf-8')
        flags = {'creationflags': 0x08000000} if sys.platform == 'win32' else {}
        r = subprocess.run([lilypond(), '-dno-point-and-click', *(['-dbackend=svg'] if fmt == 'svg' else ['--pdf']), '-o', str(Path(d) / 's'), str(f)],
                           capture_output=True, text=True, encoding='utf-8', errors='replace', cwd=d, timeout=240, **flags)
        compile_ly.log = r.stderr
        res = sorted(Path(d).glob(f's*.{fmt}'), key=lambda x: int(x.stem[2:] or 0) if len(x.stem) > 1 else 0)
        if not res: raise RuntimeError(r.stderr[-1500:])
        return [x.read_bytes() for x in res]

CACHE = {}
STORE = Path(__file__).resolve().parent / 'cache' / 'score'      # its own folder: only drawn lines live here
WIDTH = "paper-width = 250\\mm page-breaking = #ly:one-page-breaking left-margin = 5\\mm right-margin = 5\\mm top-margin = 2\\mm bottom-margin = 2\\mm "

def stored(item):
    """The file that holds this drawn line."""
    s, short = item
    return STORE / (hashlib.sha256('\0'.join([HEAD, LAYOUT, PAPER, WIDTH, str(bool(short)), s]).encode()).hexdigest() + '.svg')

def fetch(item):
    """A line from memory, else from disk, else None."""
    if item not in CACHE:
        try: g = stored(item).read_text(encoding='utf-8')
        except (OSError, ValueError): return None
        if '<svg' not in g[:400] or not g.rstrip().endswith('</svg>'): return None      # empty or cut off
        CACHE[item] = g
    return CACHE[item]

def keep(item, g):
    CACHE[item] = g
    try:
        STORE.mkdir(parents=True, exist_ok=True); f = stored(item); tmp = f.with_suffix(f'.{os.getpid()}.tmp')
        tmp.write_text(g, encoding='utf-8'); os.replace(tmp, f)
    except OSError: pass                                         # a full disk must not stop the drawing

def prune(limit=1000):
    try:
        old = sorted(STORE.glob('*.svg'), key=lambda f: f.stat().st_mtime)
        for f in old[:max(0, len(old) - limit)]: f.unlink()
    except OSError: pass

def lines(P, opts):
    """SVG for each line of the score. Only lines that are not in memory or on disk are drawn."""
    o = dict(lh=True, rh=False, per=5); o.update(opts); S = scores(P, o, int(o['per']))
    if len(CACHE) > 600: CACHE.clear()
    todo = [s for s in dict.fromkeys(S) if fetch(s) is None]
    if todo:
        text = HEAD + '#(set-global-staff-size 18)\n' + LAYOUT + '\n'.join(f"\\book {{ \\paper {{ {PAPER} {WIDTH} ragged-right = ##{'t' if short else 'f'} ragged-last = ##{'t' if short else 'f'} }} \\header {{ tagline = ##f }} {s} }}" for s, short in todo)
        got = compile_ly(text, 'svg')
        if len(got) != len(todo): raise RuntimeError('LilyPond drew %d of %d lines.' % (len(got), len(todo)))
        for s, g in zip(todo, got): keep(s, g.decode('utf-8'))
        prune()
    return [CACHE[s] for s in S]

def page(music, title, comp='', setup='', by='', short=False):
    """PDF bytes for one \\score text under the printed heading. short: a few measures only, not stretched to the full width. Compose uses this too."""
    title, comp, setup, by = (esc(x or '') for x in (title, comp, setup, by))
    paper = f"""\\paper {{ {PRINT_FONTS} indent = 0 left-margin = 13\\mm right-margin = 13\\mm top-margin = 12\\mm bottom-margin = 11\\mm
  system-system-spacing.basic-distance = #20 system-system-spacing.minimum-distance = #16 system-system-spacing.padding = #3.5 score-system-spacing.padding = #3
  markup-system-spacing.basic-distance = #10 markup-system-spacing.padding = #2 top-system-spacing.padding = #3 last-bottom-spacing.padding = #3 ragged-last = ##{'t' if short else 'f'} ragged-last-bottom = ##t
  print-first-page-number = ##f
  bookTitleMarkup = \\markup \\override #'(baseline-skip . 3.1) \\column {{ \\vspace #0.8 \\fill-line {{ \\fontsize #7 "{title}" }} \\vspace #0.25 \\fill-line {{ \\fontsize #1.5 \\bold "{comp}" }}
    \\vspace #0.3 \\fill-line {{ \\fontsize #-0.5 "{setup}" \\fontsize #0 "{by}" }} }}
  scoreTitleMarkup = ##f
  oddHeaderMarkup = \\markup \\unless \\on-first-page \\fill-line {{ \\null \\fontsize #-1 \\italic "{title}" \\null }} evenHeaderMarkup = \\oddHeaderMarkup
  oddFooterMarkup = \\markup \\fill-line {{ \\fontsize #-1 \\fromproperty #'page:page-number-string }} evenFooterMarkup = \\oddFooterMarkup }}
"""
    text = HEAD + '#(set-global-staff-size 17)\n#(set-default-paper-size "a4")\n' + PRINT_LAYOUT + paper + f"\\header {{ title = \"{title}\" composer = \"{comp}\" tagline = ##f }}\n" + music
    return compile_ly(text, 'pdf')[0]

def pdf(P, opts):
    o = dict(lh=True, rh=False); o.update(opts); perf = P.get('performer')
    std = P['tuning'] in ([64, 59, 55, 50, 45, 40], [43, 38, 33, 28]) and not P.get('capo')
    setup = P.get('setup') or ('Standard tuning' if std else f"Capo {P['capo']}" if P.get('capo') else '')
    return page(printed(P, o), P.get('title'), P.get('composer'), setup, 'As played by ' + perf if perf else '', P['measures'] < 5)

if __name__ == '__main__':
    import json, time
    P = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')); t = time.time(); L = lines(P, {}); print('lines', len(L), round(time.time() - t, 1), 's')
    print(compile_ly.log[-700:])
    P['notes'][60]['lh'] = 1; t = time.time(); lines(P, {}); print('one edit', round(time.time() - t, 1), 's')
    Path(sys.argv[2]).write_text('\n'.join(L), encoding='utf-8'); Path(sys.argv[2] + '.pdf').write_bytes(pdf(P, {}))
