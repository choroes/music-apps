"""One transcription at a time: download, detect notes, build a draft, and optionally let an AI check the hands."""
import json, re, shutil, subprocess, sys, threading, unicodedata
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
sys.path.append(str(ROOT.parent / 'shared'))
import assistants
S = {}; LOCK = threading.Lock(); PROC = None; STOP = False
QUIET = {'creationflags': 0x08000000} if sys.platform == 'win32' else {}
LIMIT = 15 * 60                                   # longest recording, in seconds

class Stopped(Exception): pass
def state(): return dict(S)
def say(t): S['text'] = t
def clear():
    if S.get('state') != 'running': S.clear()
def stop():
    global STOP
    STOP = True
    if PROC and PROC.poll() is None: end(PROC)
def end(p):
    """Stop a program and what it started. On Windows, some of the AI apps are a small script that starts the real one."""
    if sys.platform == 'win32': subprocess.run(['taskkill', '/F', '/T', '/PID', str(p.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **QUIET)
    p.kill()

def video_id(url):
    """Accept only single YouTube videos."""
    u = urlparse(url if '://' in url else 'https://' + url); h = (u.hostname or '').lower()
    v = u.path[1:] if h == 'youtu.be' else (parse_qs(u.query).get('v') or [''])[0] if h in ('youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com') and u.path == '/watch' else u.path[8:] if h.endswith('youtube.com') and h in ('youtube.com', 'www.youtube.com') and u.path.startswith('/shorts/') else ''
    if not re.fullmatch(r'[\w-]{11}', v): raise ValueError('Paste the link of one YouTube video, for example https://www.youtube.com/watch?v=...')
    return v

def run(cmd, timeout=3600, text_in=None, **kw):
    global PROC
    if STOP: raise Stopped()
    PROC = subprocess.Popen([str(c) for c in cmd], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8', errors='replace', stdin=subprocess.DEVNULL if text_in is None else subprocess.PIPE, **QUIET, **kw)
    try: out, err = PROC.communicate(text_in, timeout=timeout)
    except subprocess.TimeoutExpired: end(PROC); PROC.communicate(); raise RuntimeError('This step took too long and was stopped.')
    if STOP: raise Stopped()
    if PROC.returncode: raise RuntimeError((err or out).strip()[-300:])
    return out

def slug(t):
    s = re.sub(r'[^a-z0-9]+', '-', unicodedata.normalize('NFKD', t).encode('ascii', 'ignore').decode().lower()).strip('-')[:50] or 'piece'; k = s; i = 2
    while (ROOT / 'pieces' / k).exists(): k = f'{s}-{i}'; i += 1
    return k

def start(b):
    global STOP
    vid = video_id(str(b.get('url', ''))); mode = b.get('mode'); bpb = b.get('bpb'); tuning = b.get('tuning'); capo = b.get('capo', 0)
    if mode not in ('model', *assistants.AI) or bpb not in (2, 3, 4): raise ValueError('Choose how to transcribe the piece.')
    if tuning is not None and not (isinstance(tuning, list) and 4 <= len(tuning) <= 8 and all(isinstance(x, int) and 20 <= x <= 76 for x in tuning)) or not (isinstance(capo, int) and 0 <= capo <= 12): raise ValueError('Check the tuning and the capo.')
    if mode != 'model': assistants.need(mode)
    with LOCK:
        if S.get('state') == 'running': raise ValueError('Another transcription is still running.')
        STOP = False; S.clear(); S.update(state='running', text='Starting...')
    threading.Thread(target=work, args=(vid, str(b.get('title', ''))[:120], bpb, mode, tuning, capo), daemon=True).start()

def work(vid, title, bpb, mode, tuning=None, capo=0):
    d = None
    try:
        from imageio_ffmpeg import get_ffmpeg_exe
        ff = get_ffmpeg_exe(); link = f'https://www.youtube.com/watch?v={vid}'; yt = [sys.executable, '-m', 'yt_dlp', '--no-playlist', '--ffmpeg-location', ff]
        say('Looking up the video...'); info = json.loads(run(yt + ['-J', '--skip-download', '--', link], 120))
        if (info.get('duration') or 0) > LIMIT: raise RuntimeError(f'The video is longer than {LIMIT // 60} minutes.')
        if info.get('is_live'): raise RuntimeError('Live videos cannot be transcribed.')
        title = title or info.get('title') or vid; S['title'] = title; pid = slug(title); d = ROOT / 'pieces' / pid; d.mkdir(parents=True)
        say('Downloading...'); small = 'bv*[height<=720][fps<=30][vcodec^=avc1]/bv*[height<=720][vcodec^=avc1]'
        want = 'bv*[height<=1080][ext=mp4]+ba/b' if mode != 'model' else 'ba/b'
        run(yt + ['-f', want, *(['--merge-output-format', 'mp4'] if mode != 'model' else []), '-o', d / 'source.%(ext)s', '--', link])
        for _ in range(3):                                                                                # the picture for the player; the piece works without it. A second try goes on where the first broke off
            try: run(yt + ['-f', small, '-o', d / 'video.mp4', '--', link]); break
            except Stopped: raise
            except Exception: pass
        src = next(d.glob('source.*')); say('Preparing the sound...')
        run([ff, '-v', 'error', '-y', '-i', src, '-vn', '-ac', '1', '-ar', '44100', d / 'audio.wav'])
        if mode == 'model': src.unlink()
        say('Finding the notes. This takes about twice as long as the recording...')
        run([sys.executable, ROOT / 'detect.py', d / 'audio.wav', d / 'notes.json', 'bass' if tuning and tuning[0] <= 52 else 'guitar'], 3600)
        say('Writing the score...'); import transcribe
        raw = json.loads((d / 'notes.json').read_text(encoding='utf-8'))
        P = transcribe.draft(raw['notes'], dict(title=title, composer='', performer=info.get('uploader') or '', source=link, cents=raw['cents'], bpb=bpb, madeWith='model only', tuning=[p + capo for p in tuning or transcribe.OPEN] if tuning or capo else None))
        P.pop('bpb', None); note = ''
        if mode != 'model':
            import hand_check
            name = assistants.AI[mode]['name']; say(f'{name} is checking the hands in the video. This can take many minutes...')
            try:
                n, early = hand_check.improve(P, d, ff, run, mode, capo=capo); P['madeWith'] = f"model, {'partly ' if early else ''}checked by {name}"; note = f' {name} corrected {n} notes.'
                if early: note += f' It stopped before the end, so later notes are unchecked. ({str(early)[-160:]})'
            except Stopped: raise
            except Exception as e: note = f' {name} could not finish, so this is the model-only draft. ({str(e)[-160:]})'
        import retune; retune.set_capo(P, capo)
        (d / 'piece.json').write_text(json.dumps(P, ensure_ascii=False, indent=1), encoding='utf-8')
        S.update(state='done', piece=pid, text='The draft is ready.' + note)
    except Stopped: S.update(state='failed', text='Stopped.'); drop(d)
    except Exception as e: S.update(state='failed', text='This did not work: ' + str(e)[-300:]); drop(d)

def drop(d):
    """Remove the unfinished folder this job made itself."""
    if d and d.parent == ROOT / 'pieces' and not (d / 'piece.json').exists(): shutil.rmtree(d, ignore_errors=True)
