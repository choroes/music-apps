"""One transcription at a time: read the recording, find the notes, write the first score."""
import json, re, shutil, subprocess, sys, threading, time, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PIECES = ROOT / 'pieces'; S = {}; LOCK = threading.Lock(); PROC = None; STOP = False
QUIET = {'creationflags': 0x08000000} if sys.platform == 'win32' else {}
LIMIT = 20 * 60                                                             # longest recording, in seconds

class Stopped(Exception): pass
def state(): return dict(S)
def clear():
    if S.get('state') != 'running': S.clear()
def stop():
    global STOP
    STOP = True
    if PROC and PROC.poll() is None: PROC.kill()

def run(cmd, timeout=7200, on=None):
    """Run a program without a window. on() sees each line it prints."""
    global PROC
    if STOP: raise Stopped()
    err = ROOT / 'pieces' / '.log'; end = time.time() + timeout
    with open(err, 'w+', encoding='utf-8', errors='replace') as e:
        PROC = subprocess.Popen([str(c) for c in cmd], stdout=subprocess.PIPE, stderr=e, text=True, encoding='utf-8', errors='replace', stdin=subprocess.DEVNULL, **QUIET)
        watch = threading.Timer(timeout, PROC.kill); watch.start()
        try:
            for line in PROC.stdout:
                if on: on(line)
            PROC.wait()
        finally: watch.cancel()
        if STOP: raise Stopped()
        if time.time() > end: raise RuntimeError('This step took too long and was stopped.')
        if PROC.returncode: e.seek(0); raise RuntimeError(e.read().strip()[-300:] or 'A step stopped unexpectedly.')

def slug(t):
    s = re.sub(r'[^a-z0-9]+', '-', unicodedata.normalize('NFKD', t).encode('ascii', 'ignore').decode().lower()).strip('-')[:50] or 'piece'; k = s; i = 2
    while (PIECES / k).exists(): k = f'{s}-{i}'; i += 1
    return k

def begin():
    """Claim the one job. Raises when another is running."""
    global STOP
    with LOCK:
        if S.get('state') == 'running': raise ValueError('Another recording is still being transcribed.')
        STOP = False; S.clear(); S.update(state='running', text='Reading the file...', part=0)

def fail(t): S.update(state='failed', text=t)

def start(src, name): threading.Thread(target=work, args=(src, name), daemon=True).start()

def work(src, name):
    d = None
    try:
        from imageio_ffmpeg import get_ffmpeg_exe
        ff = get_ffmpeg_exe(); title = Path(name).stem.replace('_', ' ').strip()[:120] or 'Piano piece'; pid = slug(title); d = PIECES / pid; d.mkdir(parents=True); S['title'] = title
        S['text'] = 'Preparing the sound...'; wav = d / 'audio.wav'
        try: run([ff, '-v', 'error', '-y', '-i', src, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', '44100', '-t', LIMIT, wav])
        except RuntimeError: raise RuntimeError('No sound could be read from this file.')
        run([ff, '-v', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', d / 'audio.m4a'])
        S['text'] = 'Listening for the notes...'
        def on(line):
            if line.startswith('PROGRESS '): S['part'] = int(line.split()[1])
        run([sys.executable, ROOT / 'detect.py', wav, d / 'notes.json'], on=on); wav.unlink()
        S['text'] = 'Writing the score...'; import transcribe
        transcribe.draft(json.loads((d / 'notes.json').read_text(encoding='utf-8')))                       # fails here when there is no piano to hear
        (d / 'piece.json').write_text(json.dumps(dict(title=title, composer='', by='', setup={}, edits={}), ensure_ascii=False), encoding='utf-8')
        S.update(state='done', piece=pid, text='The score is ready.')
    except Stopped: drop(d); fail('Stopped.')
    except Exception as e: drop(d); fail(str(e)[-300:])
    finally: Path(src).unlink(missing_ok=True)

def drop(d):
    """Remove the unfinished folder this job made itself."""
    if d and d.parent == PIECES and not (d / 'piece.json').exists(): shutil.rmtree(d, ignore_errors=True)
