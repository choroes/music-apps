"""Scores written in the Compose section: one folder each under scores/, with earlier versions kept."""
import json, os, re, time, unicodedata
from pathlib import Path

SCORES = Path(__file__).resolve().parent / 'scores'
KEEP, GAP = 60, 300                       # versions kept, and the seconds between two of them while someone is writing
TECH = ('h', 'sl', 'v', 'b', 'bh', 'tp', 'nh', 'ah', 'st', 'x', 'pm', 'ap', 'ac')
KEY = re.compile(r'[A-G][#b]?m?')

def folder(sid):
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,80}', sid) or not (SCORES / sid / 'score.json').is_file(): raise KeyError('No such score')
    return SCORES / sid

def whole(x, a, b): return type(x) is int and a <= x <= b

def text(x, n): return isinstance(x, str) and len(x) <= n
def marks(n):
    return whole(n.get('lh', 1), 1, 4) and n.get('rh', 'p') in ('p', 'i', 'm', 'a') and all(k in TECH for k in n.get('tech', [])) and all(text(f['kind'], 20) and text(f['why'], 300) for f in n.get('q', []))

def valid(s):
    try:
        ok = s['format'] == 'guitar-score' and s['version'] == 1 and all(isinstance(s[k], str) and len(s[k]) <= 200 for k in ('title', 'composer')) and s['title'].strip()
        ok = ok and 4 <= len(s['tuning']) <= 8 and all(whole(x, 16, 90) for x in s['tuning']) and whole(s['capo'], 0, 12) and 1 <= len(s['measures']) <= 2000
        i = s.get('imported'); ok = ok and (i is None or (text(i['from'], 200) and all(text(x, 300) for x in i['report'])))
        for i, m in enumerate(s['measures']):
            ok = ok and whole(m['time'][0], 1, 32) and m['time'][1] in (1, 2, 4, 8, 16, 32, 64) and len(m['time']) == 2 and KEY.fullmatch(m['key']) and len(m['v']) == 3
            ok = ok and ((not i and 'tempo' in m) or 'tempo' not in m or 20 <= m['tempo'] <= 400) and (i or 20 <= m['tempo'] <= 400)
            ok = ok and ('pickup' not in m or whole(m['pickup'], 1, 122880)) and all(whole(c['t'], 0, 122880) and text(c['name'], 40) and text(c.get('why', ''), 300) for k in ('ch', 'pos') for c in m.get(k, []))
            ok = ok and text(m.get('sec', ''), 80)
            r = m.get('rep', {}); ok = ok and all(whole(r.get(k, lo), lo, hi) for k, lo, hi in (('close', 1, 40), ('alt', 0, 255))) and r.get('open') in (None, True)
            for b in (b for v in m['v'] for b in v):
                t = b.get('tup')
                ok = ok and b['d'] in (1, 2, 4, 8, 16, 32, 64) and b.get('dots', 0) in (0, 1, 2) and (t is None or (len(t) == 2 and whole(t[0], 2, 15) and whole(t[1], 1, 16)))
                ok = ok and len({n['s'] for n in b['n']}) == len(b['n']) and all(x in ('ras', 'arp', 'golpe') for x in b.get('fx', []))
                ok = ok and all(whole(n['s'], 1, len(s['tuning'])) and whole(n['f'], 0, 24) and n.get('acc') in (None, 'sharp', 'flat') and n.get('tie') in (None, True) and marks(n) for n in b['n'])
        return bool(ok)
    except (KeyError, TypeError, ValueError, IndexError, AttributeError): return False

def rev(f): return str(f.stat().st_mtime_ns)
def read(f): return json.loads(f.read_text(encoding='utf-8'))

def write(f, s):
    tmp = f.with_suffix('.tmp'); tmp.write_text(json.dumps(s, ensure_ascii=False, separators=(',', ':')), encoding='utf-8'); os.replace(tmp, f)

def listing():
    out = []
    for f in sorted(SCORES.glob('*/score.json'), key=lambda f: -f.stat().st_mtime):
        try: s = read(f); out.append(dict(id=f.parent.name, title=s['title'], composer=s['composer']))
        except (ValueError, KeyError, TypeError): print('Skipped an unreadable score:', f)
    return out

def get(u):
    if u == '/api/scores': return listing()
    sid, _, rest = u[len('/api/score/'):].partition('/'); d = folder(sid); f = d / 'score.json'
    if not rest: return dict(id=sid, rev=rev(f), score=read(f))
    old = d / 'versions'
    if rest == 'versions': return [x.stem for x in sorted(old.glob('*.json'), reverse=True)] if old.is_dir() else []
    name = rest.removeprefix('versions/')
    if not re.fullmatch(r'\d{8}-\d{6}', name) or not (old / f'{name}.json').is_file(): raise KeyError('No such version')
    return dict(score=read(old / f'{name}.json'))

def post(u, b):
    s = b.get('score')
    if not valid(s): raise ValueError('This score has a value the app does not understand.')
    if u == '/api/scores/pdf': import sheet; return sheet.pdf(s, b.get('opts') or {})
    if u == '/api/scores':
        plain = unicodedata.normalize('NFKD', s['title']).encode('ascii', 'ignore').decode().lower()
        base = re.sub(r'[^a-z0-9]+', '-', plain).strip('-')[:60] or 'score'; SCORES.mkdir(exist_ok=True); n = 1
        while True:
            sid = base if n == 1 else f'{base}-{n}'
            try: (SCORES / sid).mkdir(); break
            except FileExistsError: n += 1
        f = SCORES / sid / 'score.json'; write(f, s); return dict(id=sid, rev=rev(f))
    sid = u[len('/api/score/'):]; d = folder(sid); f = d / 'score.json'
    if b.get('rev') != rev(f): raise ValueError('This score was changed in another window. Reload the page to get that version.')
    old = d / 'versions'; old.mkdir(exist_ok=True); have = sorted(old.glob('*.json'))
    last = time.mktime(time.strptime(have[-1].stem, '%Y%m%d-%H%M%S')) if have else 0
    if time.time() - last > GAP:
        (old / f'{time.strftime("%Y%m%d-%H%M%S")}.json').write_bytes(f.read_bytes())
        for x in have[:max(0, len(have) + 1 - KEEP)]: x.unlink()
    write(f, s); return dict(rev=rev(f))
