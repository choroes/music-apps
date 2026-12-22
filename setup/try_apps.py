"""Try the three apps the way a person would, without a browser: start each one, draw a score, find the notes in a test sound.

Used by the automatic check on GitHub. Run it with the apps' own Python, and with no app open:
    .tools\\python\\python.exe setup\\try_apps.py"""
import json, subprocess, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TUNES = {'guitar': [52, 59, 64, 67, 71, 64], 'bass': [28, 35, 40, 43, 40, 35], 'piano': [60, 64, 67, 72, 67, 64]}

def tune(path, pitches, rate=44100):
    """A few plain plucked notes, half a second each."""
    import numpy as np, soundfile as sf
    t = np.arange(int(rate * .5)) / rate; out = []
    for p in pitches * 3:
        f = 440 * 2 ** ((p - 69) / 12)
        out.append(sum(np.sin(2 * np.pi * f * k * t) * np.exp(-t * (3 + k)) / k for k in range(1, 9)) * np.minimum(1, t * 400) * np.minimum(1, (t[-1] - t) * 100))
    sf.write(path, np.concatenate([*out, np.zeros(rate)]).astype('float32') * .3, rate)

def ask(url, data=None, kind='application/json', **headers):
    r = urllib.request.Request(url, data=data, headers={'Content-Type': kind, **headers} if data else {})
    try: return urllib.request.urlopen(r, timeout=600).read()
    except urllib.error.HTTPError as e: raise RuntimeError(f'{url}: {e.code} {e.read()[:400]!r}') from None

def found(notes, pitches, what):
    got = {n['pitch'] for n in notes}; hit = len(got & set(pitches)); print(f'  {what}: {len(notes)} notes, {hit} of {len(set(pitches))} pitches right', flush=True)
    assert hit >= len(set(pitches)) - 1, f'{what}: expected {sorted(set(pitches))}, found {sorted(got)}'

def app(name, port, work):
    base = f'http://127.0.0.1:{port}'; p = subprocess.Popen([sys.executable, 'server.py', '--no-browser'], cwd=ROOT / name)
    try:
        for _ in range(120):
            assert p.poll() is None, f'{name} stopped by itself'
            try: page = ask(base + '/'); break
            except OSError: time.sleep(.5)
        else: raise RuntimeError(f'{name} did not answer')
        assert b'<html' in page.lower(); print(f'  {name}: starts and shows its page', flush=True); work(base)
    finally: p.kill(); p.wait()

def guitar(base):
    ask(base + '/hands.js'); ask(base + '/vendor/three.module.js')
    assert 'demo-lagrima' in [x['id'] for x in json.loads(ask(base + '/api/pieces'))]
    body = json.dumps(dict(piece=json.loads(ask(base + '/api/piece/demo-lagrima')), opts={})).encode()
    assert ask(base + '/api/engrave', body) and ask(base + '/api/pdf', body).startswith(b'%PDF'); print('  guitar: draws and prints its demo', flush=True)

def electric(base):
    ask(base + '/hands.js'); pieces = json.loads(ask(base + '/api/pieces')); assert len(pieces) >= 3, pieces
    for x in pieces:
        piece = json.loads(ask(base + '/api/piece/' + x['id']))
        assert ask(base + '/api/engrave', json.dumps(dict(piece=piece, opts={})).encode())
        assert ask(base + '/api/pdf', json.dumps(dict(piece=piece, opts={})).encode()).startswith(b'%PDF')
    print(f'  electric: draws and prints {len(pieces)} demos', flush=True)

def piano(wav):
    def work(base):
        ask(base + '/api/upload', Path(wav).read_bytes(), 'application/octet-stream', **{'X-Piano-App': '1', 'X-Name': 'setup-test.wav'})
        while (job := json.loads(ask(base + '/api/job')))['state'] == 'running': time.sleep(1)
        assert job['state'] == 'done', job
        pid = job['piece']; d = ROOT / 'piano/pieces' / pid
        try:
            found(json.loads((d / 'notes.json').read_text(encoding='utf-8'))['notes'], TUNES['piano'], 'piano')
            assert ask(f'{base}/api/export/{pid}/pdf').startswith(b'%PDF'); print('  piano: transcribes a file and makes a PDF', flush=True)
        finally:
            for f in d.iterdir(): f.unlink()
            d.rmdir()
    return work

def main():
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        for k, v in TUNES.items(): tune(d / f'{k}.wav', v)
        for name, kind in (('guitar', 'guitar'), ('electric', 'guitar'), ('electric', 'bass')):
            subprocess.run([sys.executable, str(ROOT / name / 'detect.py'), str(d / f'{kind}.wav'), str(d / 'notes.json'), *([kind] if name == 'electric' else [])], check=True)
            found(json.loads((d / 'notes.json').read_text(encoding='utf-8'))['notes'], TUNES[kind], f'{name}, {kind}')
        app('guitar', 8765, guitar); app('electric', 8775, electric); app('piano', 8770, piano(d / 'piano.wav'))
    print('All three apps work.')

if __name__ == '__main__': main()
