"""Local server for the guitar app. Only this computer can reach it."""
import json, os, re, sys, threading, time, webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote
import compose, engrave, jobs, retune
from jobs import assistants

ROOT = Path(__file__).resolve().parent
SHARED = ROOT.parent / 'shared'                # files that the guitar and the electric app both use
PIECES, DEMOS, PORT = ROOT / 'pieces', ROOT / 'demos', 8765     # demos come with the app; a changed one is saved in pieces/
HOSTS = {f'127.0.0.1:{PORT}', f'localhost:{PORT}'}
DRAW = threading.Lock()

def folder(pid):
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,80}', pid): raise KeyError('No such piece')
    for d in (PIECES / pid, DEMOS / pid):
        if (d / 'piece.json').is_file(): return d
    raise KeyError('No such piece')

def valid(p):
    """Only well-formed pieces reach the disk or LilyPond."""
    try:
        m = p['time'][0] * 16 // p['time'][1]
        ok = isinstance(p['title'], str) and re.fullmatch(r'[A-G][#b]?m?', p['key']) and 0 < p['measures'] <= 600 and p['time'][1] in (2, 4, 8, 16) and 4 <= m <= 32
        ok = ok and 6 <= len(p['tuning']) <= 8 and all(isinstance(x, int) for x in p['tuning']) and 20 <= float(p['tempo']) <= 300 and len(p['beatTimes']) > 1 and isinstance(p.get('capo', 0), int) and 0 <= p.get('capo', 0) <= 12 and isinstance(p.get('setup', ''), str) and len(p.get('setup', '')) < 60
        for n in p['notes']:
            ok = ok and re.fullmatch(r'[\w-]{1,40}', n['id']) and all(isinstance(n[k], int) for k in ('t', 'd', 'pitch', 'string', 'fret', 'lh')) \
                and n['t'] >= 0 and 0 < n['d'] <= 64 and 20 <= n['pitch'] <= 110 and 1 <= n['string'] <= len(p['tuning']) and n['voice'] in ('melody', 'inner', 'bass') \
                and n['rh'] in ('', 'p', 'i', 'm', 'a') and 0 <= n['lh'] <= 4 and n.get('acc') in (None, 'sharp', 'flat') and isinstance(n['flags'], list)
            ok = ok and all(isinstance(k, str) and len(k) < 6 for k in n.get('tech') or []) and len(n.get('grace') or []) <= 8 and all(all(isinstance(g[k], int) for k in ('pitch', 'string', 'fret')) and 20 <= g['pitch'] <= 110 and 1 <= g['string'] <= len(p['tuning']) and 0 <= g['fret'] <= 24 for g in n.get('grace') or [])
        ok = ok and all(isinstance(h['t'], int) and h['t'] >= 0 and isinstance(h.get('name', ''), str) and len(h.get('name', '')) < 20 and isinstance(h.get('on', 0), (int, float)) for h in p.get('hits') or [])
        ok = ok and all(isinstance(c['t'], int) and isinstance(c['name'], str) and len(c['name']) < 40 for c in p['chords'])
        ok = ok and all(isinstance(c['t'], int) and isinstance(c['name'], str) and len(c['name']) < 10 for c in p.get('positions', []))
        ok = ok and all(isinstance(b['t'], int) and 1 <= b['fret'] <= 14 for b in p.get('barres', []))
        return bool(ok)
    except (KeyError, TypeError, ValueError, IndexError, ZeroDivisionError): return False

def written(p):
    """The piece as it is written for the player: with a capo, notes are written lower than they sound."""
    c = p.get('capo', 0)
    low = lambda n: {**n, 'pitch': n['pitch'] - c, **({'grace': [low(g) for g in n['grace']]} if n.get('grace') else {})}
    return {**p, 'capo': 0, 'notes': [low(n) for n in p['notes']]} if c else p

def save(pid, p):
    old = folder(pid) / 'piece.json'; f = PIECES / pid / 'piece.json'; d = f.parent / 'versions'; d.mkdir(parents=True, exist_ok=True)
    (d / f'piece-{time.strftime("%Y%m%d-%H%M%S")}.json').write_bytes(old.read_bytes())       # keep every earlier version
    tmp = f.with_suffix('.tmp'); tmp.write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding='utf-8'); os.replace(tmp, f)

class H(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}
    def __init__(self, *a): super().__init__(*a, directory=str(ROOT / 'app'))
    def translate_path(self, path):
        """A page file comes from app/, or from shared/ when app/ does not have it."""
        own = super().translate_path(path)
        if os.path.exists(own): return own
        mine, self.directory = self.directory, str(SHARED)
        try: return super().translate_path(path)
        finally: self.directory = mine
    def log_message(self, *a): pass
    def send_head(self):
        """Always send the page file itself. The browser's copy can carry a later date than a newer file, and would then never be replaced."""
        del self.headers['If-Modified-Since']
        return super().send_head()
    def end_headers(self): self.send_header('Cache-Control', 'no-cache'); super().end_headers()
    def send(self, body, kind='application/json', code=200):
        if not isinstance(body, bytes): body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def guard(self, fn):
        if self.headers.get('Host') not in HOSTS: return self.send_error(403)
        try: fn()
        except ConnectionError: pass
        except KeyError as e: self.send(dict(error=str(e.args[0]) if e.args else 'Missing value'), code=404)
        except Exception as e: print('Error:', e); self.send(dict(error=str(e)[-400:]), code=400)
    def do_GET(self): self.guard(self.get)
    def do_POST(self): self.guard(self.post)
    def get(self):
        u = unquote(self.path.split('?')[0])
        if u == '/api/pieces':
            L = []
            own = sorted(PIECES.glob('*/piece.json'), key=lambda f: -f.stat().st_ctime); mine = {f.parent.name for f in own}
            for f in own + [f for f in sorted(DEMOS.glob('*/piece.json')) if f.parent.name not in mine]:      # your own first
                try: L.append(dict(id=f.parent.name, title=json.loads(f.read_text(encoding='utf-8'))['title']))
                except (ValueError, KeyError): print('Skipped an unreadable piece:', f)
            return self.send(L)
        if u.startswith('/api/piece/'): return self.send((folder(u[11:]) / 'piece.json').read_bytes())
        if u.startswith('/api/score'): return self.send(compose.get(u))
        if u == '/api/job': return self.send(jobs.state())
        if u == '/api/tools': return self.send(dict(ai=assistants.available()))
        if u.startswith('/media/'): return self.media(folder(u[7:]) / 'audio.wav')
        if u.startswith('/video/'): return self.media(folder(u[7:]) / 'video.mp4', 'video/mp4')
        super().do_GET()
    def post(self):
        if self.headers.get('Content-Type') != 'application/json': return self.send_error(415)     # other sites cannot send this without asking
        n = int(self.headers.get('Content-Length', 0))
        if not 0 < n < 20_000_000: return self.send_error(413)
        b = json.loads(self.rfile.read(n)); u = unquote(self.path)
        if u.startswith('/api/score'): return self.send(compose.post(u, b))
        if u == '/api/job': jobs.start(b); return self.send({})
        if u == '/api/job/stop': jobs.stop(); return self.send({})
        if u == '/api/job/clear': jobs.clear(); return self.send({})
        p = b if u.startswith('/api/piece/') else b.get('piece')
        if not valid(p): return self.send(dict(error='This piece has a value the app does not understand.'), code=400)
        if u.startswith('/api/piece/'): save(u[11:], p); return self.send({})
        if u == '/api/retune':
            t, c = b.get('tuning'), b.get('capo')
            if b.get('restore'): return self.send(retune.restore(p))
            if not (isinstance(t, list) and 6 <= len(t) <= 8 and all(isinstance(x, int) and 24 <= x <= 76 for x in t) and isinstance(c, int) and 0 <= c <= 12): raise ValueError('Check the tuning and the capo.')
            return self.send(retune.change(p, t, c, 'frets' if b.get('keep') == 'frets' else 'sound'))
        o = {k: bool(b.get('opts', {}).get(k)) for k in ('lh', 'rh')}
        p = written(p)
        with DRAW:
            if u == '/api/engrave': return self.send(engrave.lines(p, o))
            if u == '/api/pdf': return self.send(engrave.pdf(p, o), 'application/pdf')
        self.send_error(404)
    def media(self, f, kind='audio/wav'):
        if not f.is_file(): return self.send_error(404)
        size = f.stat().st_size; a, b, code = 0, size - 1, 200
        m = re.fullmatch(r'bytes=(\d+)-(\d*)', self.headers.get('Range', ''))                      # seeking needs ranges
        if m:
            a, b, code = int(m[1]), min(int(m[2] or b), b), 206
            if a > b: return self.send_error(416)
        self.send_response(code); self.send_header('Content-Type', kind); self.send_header('Accept-Ranges', 'bytes')
        if code == 206: self.send_header('Content-Range', f'bytes {a}-{b}/{size}')
        self.send_header('Content-Length', str(b - a + 1)); self.end_headers()
        with open(f, 'rb') as h:
            h.seek(a); left = b - a + 1
            while left > 0 and (c := h.read(min(65536, left))): self.wfile.write(c); left -= len(c)

class Server(ThreadingHTTPServer):
    allow_reuse_address = sys.platform != 'win32'        # on Windows, reuse would let two copies of the app share the port

if __name__ == '__main__':
    PIECES.mkdir(exist_ok=True); url = f'http://127.0.0.1:{PORT}/'
    try: s = Server(('127.0.0.1', PORT), H)
    except OSError:
        print('The app is already running at', url)
        if '--no-browser' not in sys.argv: webbrowser.open(url)
        sys.exit()
    print('Guitar app running at', url, '\nClose this window to stop it.')
    if '--no-browser' not in sys.argv: webbrowser.open(url)
    try: s.serve_forever()
    except KeyboardInterrupt: pass
    finally: jobs.stop()
