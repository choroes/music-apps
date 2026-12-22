"""Find the piano notes in a recording. Usage: detect.py audio.wav notes.json   (audio.wav: 44100 Hz)

The sound is read from disk in short sections, so a long recording needs no more memory than a short one."""
import json, os, sys, threading, time, warnings
from pathlib import Path
import psutil

SEC, LAP, RATE = 48, 8, 44100

def guard():
    """Stop before Windows starts swapping and freezes the computer."""
    while True:
        if psutil.virtual_memory().available < 130 << 20:
            print('The computer ran out of free memory. Close some apps and try again.', file=sys.stderr, flush=True); os._exit(3)
        time.sleep(.2)

def model():
    import moduleconf, torch, transkun
    home = Path(transkun.__file__).parent / 'pretrained'
    conf = moduleconf.parseFromFile(str(home / '2.0.conf'))['Model']
    saved = torch.load(home / '2.0.pt', map_location='cpu', weights_only=True)       # never run code hidden in a model file
    m = conf.module.TransKun(conf=conf.config); m.load_state_dict(saved.get('best_state_dict') or saved['state_dict'], strict=False)
    return m.eval()

def main(wav, out):
    warnings.filterwarnings('ignore'); threading.Thread(target=guard, daemon=True).start()
    try: psutil.Process().nice(psutil.BELOW_NORMAL_PRIORITY_CLASS)
    except AttributeError: pass
    import numpy as np, soundfile as sf, torch
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 2))); torch.set_grad_enabled(False)
    m = model(); f = sf.SoundFile(wav); total = f.frames / f.samplerate; notes, pedal, a = [], [], 0
    if f.samplerate != RATE: raise SystemExit('The sound must be at 44100 Hz.')
    while a < total:
        b = min(total, a + SEC); f.seek(a * RATE); x = f.read(int((b - a) * RATE), dtype='float32', always_2d=True)
        x = np.repeat(x, 2, axis=1) if x.shape[1] == 1 else x[:, :2]
        lo = a + LAP / 2 if a else 0; hi = b - LAP / 2 if b < total else total + 1       # each section owns its middle
        for e in m.transcribe(torch.from_numpy(x)):
            on, off = a + float(e.start), a + float(e.end)
            if not lo <= on < hi: continue
            if e.pitch > 0: notes.append(dict(on=round(on, 3), off=round(off, 3), pitch=int(e.pitch), vel=int(e.velocity)))
            elif e.pitch == -64: pedal.append([round(on, 3), round(off, 3)])
        print(f'PROGRESS {min(100, round(100 * b / total))}', flush=True)
        if b >= total: break
        a = int(b - LAP)
    notes.sort(key=lambda n: (n['on'], n['pitch']))
    Path(out).write_text(json.dumps(dict(notes=notes, pedal=pedal, seconds=round(total, 2))), encoding='utf-8')

if __name__ == '__main__': main(sys.argv[1], sys.argv[2])
