"""Download the note-detection models from their makers' page on Hugging Face, check them, and keep only their numbers.

Models by Xavier Riley and colleagues, MIT license: https://huggingface.co/xavriley/midi-transcription-models"""
import hashlib, os, subprocess, sys, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent; ROOT = HERE.parent
FROM = 'https://huggingface.co/xavriley/midi-transcription-models/resolve/b7bec65a2b860aca72856b0feef58b5df407b777/'
MODELS = [      # file there, its SHA-256, where the app looks for it
    ('guitar-gaps.pth', '65483e7c0e340a90415b15b520687587698c8c728f5fa470a205f13ee45c6513', 'guitar/models/guitar-gaps.clean.pth'),
    ('guitar-fl.pth', '50d93dba89bdd3401849bc735614478e83d9f46d21fa3f71d8aca5acc0a52028', 'electric/models/guitar-fl.clean.pth'),
    ('filobass_20000_iterations.pth', 'cbc792a1b6b6002a73ee0a433c0fe5e097ee728034fe2ea70b24bd06b5026e84', 'electric/models/filobass.clean.pth'),
]

def fetch(url, to, want):
    """Save url as `to`. Returns only when the file is exactly the expected one."""
    seen = hashlib.sha256(); got = shown = 0
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'music-apps-setup'}), timeout=60) as r, open(to, 'wb') as f:
        total = int(r.headers.get('Content-Length') or 0)
        while block := r.read(1 << 20):
            f.write(block); seen.update(block); got += len(block)
            if total and got * 4 // total > shown: shown = got * 4 // total; print(f'  {shown * 25}%', flush=True)
    if seen.hexdigest() != want: raise ValueError('the file is not the expected one')

def main():
    for name, want, out in MODELS:
        out = ROOT / out
        if out.exists(): print(out.name, 'is already here.'); continue
        out.parent.mkdir(parents=True, exist_ok=True); raw = out.with_suffix('.download'); tmp = out.with_suffix('.part')
        for left in (2, 1, 0):
            print('Getting', name, flush=True)
            try: fetch(FROM + name, raw, want); break
            except (OSError, ValueError) as e:
                raw.unlink(missing_ok=True)
                if not left: sys.exit(f'{name} could not be downloaded: {e}')
                print('  That broke off. Trying again.')
        try: subprocess.run([sys.executable, str(HERE / 'clean_model.py'), str(raw), str(tmp)], check=True); os.replace(tmp, out)
        finally: raw.unlink(missing_ok=True); tmp.unlink(missing_ok=True)

if __name__ == '__main__': main()
