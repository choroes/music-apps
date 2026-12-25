"""Find the notes in a recording, section by section so it fits in little memory. Usage: detect.py audio.wav notes.json [guitar or bass]"""
import json, os, sys, threading, time
from pathlib import Path
import numpy as np, psutil, soundfile as sf, soxr

ROOT = Path(__file__).resolve().parent
MODELS = {'guitar': ['models/guitar-fl.clean.pth'], 'bass': ['models/filobass.clean.pth', 'models/guitar-fl.clean.pth']}      # the best one that is there
SEC, LAP, RATE = 40.0, 4.0, 16000

def guard():
    """Stop before Windows starts swapping and freezes the computer."""
    while True:
        if psutil.virtual_memory().available < 130 << 20: print('The computer ran out of free memory. Close some apps and try again.', file=sys.stderr, flush=True); os._exit(3)
        time.sleep(.2)

def tuning_cents(y, sr):
    """How far the instrument is from A440, from the strongest partials."""
    import librosa
    hop = max(1, len(y) // (sr * 60)); part = y[:sr * 60] if hop == 1 else np.concatenate([y[i * len(y) // 6:i * len(y) // 6 + sr * 10] for i in range(6)])
    return float(librosa.estimate_tuning(y=part, sr=sr, n_fft=8192, resolution=.01) * 100)

def main(wav, out, kind='guitar'):
    ckpt = next((p for p in (ROOT / m for m in MODELS[kind]) if p.exists()), None)
    if not ckpt: sys.exit('The model that finds the notes is missing. Run setup.bat in the main folder.')
    threading.Thread(target=guard, daemon=True).start(); me = psutil.Process()
    try: me.nice(psutil.BELOW_NORMAL_PRIORITY_CLASS)
    except AttributeError: pass
    y, sr = sf.read(wav, dtype='float32')
    if y.ndim > 1: y = y.mean(1)
    cents = tuning_cents(y, sr); f = 2 ** (cents / 1200)        # play it slower by f, so it sounds at A440
    import torch
    load = torch.load; torch.load = lambda *a, **k: load(*a, **{**k, 'weights_only': True})     # never run code hidden in a model file
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 2)))
    from hf_midi_transcription.model import MidiTranscriptionModel
    m = MidiTranscriptionModel(device='cpu', instrument=kind, checkpoint_path=str(ckpt), batch_size=1); notes = []; total = len(y) / sr; a = 0.0; done = 0
    def tell(*_):                                                # the model reads 10 seconds at a time, each half over the one before
        nonlocal done
        done += 1; print(f'PROGRESS {min(100, int(100 * (a + (b - a) * min(1, done / parts)) / total))}', flush=True)
    m.transcriptor.model.register_forward_hook(tell)
    while a < total:
        b = min(total, a + SEC); x = soxr.resample(y[int(a * sr):int(b * sr)], sr, RATE * f); done = 0; parts = 2 * -(-len(x) // (10 * RATE)) - 1
        with torch.no_grad(): r = m.transcriptor.transcribe(x, None)
        lo = a + LAP / 2 if a else 0; hi = b - LAP / 2 if b < total else total + 1               # each section owns its middle
        for e in r['est_note_events']:
            on = a + float(e['onset_time']) / f
            if lo <= on < hi: notes.append(dict(on=round(on, 3), off=round(a + float(e['offset_time']) / f, 3), pitch=int(e['midi_note'])))
        if b >= total: break
        a = b - LAP
    notes.sort(key=lambda n: (n['on'], n['pitch']))
    Path(out).write_text(json.dumps(dict(cents=round(cents), notes=notes)), encoding='utf-8')

if __name__ == '__main__': main(*sys.argv[1:4])
