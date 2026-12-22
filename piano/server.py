"""Local server for the piano app. Only this computer can reach it."""
import json, os, re, sys, threading, time, webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote
import engrave, jobs, transcribe

ROOT = Path(__file__).resolve().parent; PIECES, PORT = ROOT / 'pieces', 8770
HOSTS = {f'127.0.0.1:{PORT}', f'localhost:{PORT}'}; DRAW = threading.Lock(); BIG = 2 << 30

def folder(pid):
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,80}', pid) or not (PIECES / pid / 'piece.json').is_file(): raise KeyError('No such piece')
    return PIECES / pid

def load(pid): return json.loads((folder(pid) / 'piece.json').read_text(encoding='utf-8'))

def checked(b):
    """Only well-formed corrections reach the disk or LilyPond."""
    whole = lambda x, lo, hi: isinstance(x, int) and not isinstance(x, bool) and lo <= x <= hi
    s = b.get('setup') or {}; out = {}
    if s.get('time'): assert s['time'] in transcribe.TIMES; out['time'] = s['time']
    if s.get('key'): assert s['key'] in transcribe.FIFTHS; out['key'] = s['key']
    if s.get('tempo'): assert whole(s['tempo'], 20, 300); out['tempo'] = s['tempo']
    if s.get('shift'): assert whole(s['shift'], -12, 12); out['shift'] = s['shift']
    E = {}
    for k, e in (b.get('edits') or {}).items():
        assert re.fullmatch(r'[an]\d{1,7}', k); r = {}
        if e.get('gone'): r['gone'] = True
        if e.get('ok'): r['ok'] = True
        if 'hand' in e: assert e['hand'] in ('L', 'R'); r['hand'] = e['hand']
        if 'pitch' in e: assert whole(e['pitch'], 21, 108); r['pitch'] = e['pitch']
        if 'move' in e: assert whole(e['move'], -960, 960); r['move'] = e['move']
        if 'len' in e: assert whole(e['len'], 3, 288); r['len'] = e['len']
        if e.get('add'):
            a = e['add']; assert whole(a['pitch'], 21, 108) and whole(a['vel'], 1, 127) and 0 <= float(a['on']) < float(a['off']) < 7200
            r['add'] = dict(on=float(a['on']), off=float(a['off']), pitch=a['pitch'], vel=a['vel'])
        if r: E[k] = r
    return dict(title=str(b.get('title') or 'Piano piece')[:200], composer=str(b.get('composer') or '')[:200], by=str(b.get('by') or '')[:200], setup=out, edits=E)

def score(pid, p): return transcribe.draft(json.loads((folder(pid) / 'notes.json').read_text(encoding='utf-8')), p['setup'], p['edits'])

def drawn(pid, p):
    P = score(pid, p)
    with DRAW: L = engrave.lines(P)
    return dict(piece=p, score=P, lines=L)

def save(pid, p):
    f = folder(pid) / 'piece.json'; d = f.parent / 'versions'; d.mkdir(exist_ok=True); old = f.read_bytes()
    if json.loads(old) == p: return
    (d / f'piece-{time.strftime("%Y%m%d-%H%M%S")}.json').write_bytes(old)                                 # keep earlier versions
    for x in sorted(d.glob('piece-*.json'))[:-200]: x.unlink()
    tmp = f.with_suffix('.tmp'); tmp.write_text(json.dumps(p, ensure_ascii=False), encoding='utf-8'); os.replace(tmp, f)

class H(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}
    def __init__(self, *a): super().__init__(*a, directory=str(ROOT / 'app'))
    def log_message(self, *a): pass
    def send_head(self):
        """Always send the page file itself. The browser's copy can carry a later date than a newer file, and would then never be replaced."""
        del self.headers['If-Modified-Since']
        return super().send_head()
    def end_headers(self): self.send_header('Cache-Control', 'no-cache'); super().end_headers()
    def send(self, body, kind='application/json', code=200, name=None):
        if not isinstance(body, bytes): body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body)))
        if name: self.send_header('Content-Disposition', "attachment; filename*=UTF-8''" + quote(name))
        self.end_headers(); self.wfile.write(body)
    def guard(self, fn):
        if self.headers.get('Host') not in HOSTS: return self.send_error(403)
        try: fn()
        except ConnectionError: pass
        except AssertionError: self.send(dict(error='This correction has a value the app does not understand.'), code=400)
        except KeyError as e: self.send(dict(error=str(e.args[0]) if e.args else 'Missing value'), code=404)
        except Exception as e: print('Error:', e); self.send(dict(error=str(e)[-400:]), code=400)
    def do_GET(self): self.guard(self.get)
    def do_POST(self): self.guard(self.post)
    def get(self):
        u, _, q = self.path.partition('?'); u = unquote(u)
        if u == '/api/pieces':
            L = []
            for f in sorted(PIECES.glob('*/piece.json'), key=lambda f: -f.parent.stat().st_ctime):
                try: L.append(dict(id=f.parent.name, title=json.loads(f.read_text(encoding='utf-8'))['title']))
                except (ValueError, KeyError): print('Skipped an unreadable piece:', f)
            return self.send(L)
        if u == '/api/job': return self.send(jobs.state())
        if u.startswith('/api/piece/'): return self.send(drawn(u[11:], load(u[11:])))
        if u.startswith('/api/export/'):
            pid, _, kind = u[12:].partition('/'); p = load(pid); P = score(pid, p); name = re.sub(r'[\\/:*?"<>|]', ' ', p['title']).strip() or 'Piano piece'
            if kind == 'pdf':
                with DRAW: return self.send(engrave.pdf(P, p['title'], p['composer'], p['by'], 'marks=1' in q), 'application/pdf', name=name + '.pdf')
            if kind == 'musicxml': return self.send(engrave.musicxml(P, p['title'], p['composer']), 'application/vnd.recordare.musicxml+xml', name=name + '.musicxml')
            if kind == 'mid': return self.send(engrave.midi(P), 'audio/midi', name=name + '.mid')
            return self.send_error(404)
        if u.startswith('/media/'): return self.media(folder(u[7:]) / 'audio.m4a')
        super().do_GET()
    def post(self):
        # another web site cannot send this header or this content type without asking first, and it is never allowed to
        n = int(self.headers.get('Content-Length', 0)); u = unquote(self.path)
        if u == '/api/upload':
            if self.headers.get('X-Piano-App') != '1': return self.send_error(403)
            if not 0 < n < BIG: raise ValueError('This file is empty or larger than 2 GB.')
            try: jobs.begin()
            except ValueError: self.close_connection = True; raise
            f = PIECES / '.upload'
            try:
                with open(f, 'wb') as h:
                    while n > 0:
                        c = self.rfile.read(min(1 << 20, n))
                        if not c: raise ValueError('The file did not arrive complete.')
                        h.write(c); n -= len(c)
            except Exception as e: jobs.fail(str(e)); f.unlink(missing_ok=True); raise
            jobs.start(f, unquote(self.headers.get('X-Name', 'Piano piece'))); return self.send({})
        if self.headers.get('Content-Type') != 'application/json': return self.send_error(415)
        if not 0 < n < 20_000_000: return self.send_error(413)
        b = json.loads(self.rfile.read(n))
        if u == '/api/job/stop': jobs.stop(); return self.send({})
        if u == '/api/job/clear': jobs.clear(); return self.send({})
        if u.startswith('/api/piece/'):
            pid = u[11:]; folder(pid); p = checked(b); r = drawn(pid, p); save(pid, p); return self.send(r)      # saved only when it could be drawn
        self.send_error(404)
    def media(self, f):
        if not f.is_file(): return self.send_error(404)
        size = f.stat().st_size; a, b, code = 0, size - 1, 200; m = re.fullmatch(r'bytes=(\d+)-(\d*)', self.headers.get('Range', ''))
        if m:
            a, b, code = int(m[1]), min(int(m[2] or size - 1), size - 1), 206
            if a > b: return self.send_error(416)
        self.send_response(code); self.send_header('Content-Type', 'audio/mp4'); self.send_header('Accept-Ranges', 'bytes')
        if code == 206: self.send_header('Content-Range', f'bytes {a}-{b}/{size}')
        self.send_header('Content-Length', str(b - a + 1)); self.end_headers()
        with open(f, 'rb') as h:
            h.seek(a); left = b - a + 1
            while left > 0 and (c := h.read(min(65536, left))): self.wfile.write(c); left -= len(c)

class Server(ThreadingHTTPServer):
    allow_reuse_address = sys.platform != 'win32'                           # on Windows, reuse would let two copies share the port

if __name__ == '__main__':
    PIECES.mkdir(exist_ok=True); url = f'http://127.0.0.1:{PORT}/'
    try: s = Server(('127.0.0.1', PORT), H)
    except OSError:
        print('The app is already running at', url)
        if '--no-browser' not in sys.argv: webbrowser.open(url)
        sys.exit()
    (PIECES / '.upload').unlink(missing_ok=True); print('Piano app running at', url, '\nClose this window to stop it.')
    if '--no-browser' not in sys.argv: webbrowser.open(url)
    try: s.serve_forever()
    except KeyboardInterrupt: pass
    finally: jobs.stop()
