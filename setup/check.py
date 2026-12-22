"""Try every part the apps depend on once. Prints one line for each and ends with an error if one fails."""
import importlib, subprocess, sys, tempfile, traceback, warnings
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
warnings.filterwarnings('ignore')

def output(*cmd): return subprocess.run([str(c) for c in cmd], check=True, capture_output=True, text=True, encoding='utf-8', errors='replace').stdout

def scores():
    import lilypond
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / 's.ly').write_text('\\version "2.25.12"\n{ c\'4 d\' e\' f\' }\n', encoding='utf-8')
        output(lilypond.executable(), '--pdf', '-o', Path(d) / 's', Path(d) / 's.ly')
        assert (Path(d) / 's.pdf').read_bytes().startswith(b'%PDF')

def sound():
    from imageio_ffmpeg import get_ffmpeg_exe
    output(get_ffmpeg_exe(), '-version')

def videos(): output(sys.executable, '-m', 'yt_dlp', '--version')

def listening(app):
    """Load each of the app's models the way its detect.py does."""
    def test():
        import torch
        from hf_midi_transcription.model import MidiTranscriptionModel
        load = torch.load; torch.load = lambda *a, **k: load(*a, **{**k, 'weights_only': True})
        try:
            files = sorted((ROOT / app / 'models').glob('*.clean.pth')); assert files, 'no model found'
            for f in files: MidiTranscriptionModel(device='cpu', instrument='guitar', checkpoint_path=str(f), batch_size=1)
        finally: torch.load = load
    return test

def piano():
    sys.path.insert(0, str(ROOT / 'piano'))
    importlib.import_module('detect').model()

def main():
    bad = 0
    for name, test in (('Drawing scores', scores), ('Reading sound files', sound), ('YouTube links', videos),
                       ('Finding notes, guitar', listening('guitar')), ('Finding notes, electric guitar and bass', listening('electric')), ('Finding notes, piano', piano)):
        try: test(); print('  OK     ', name, flush=True)
        except Exception as e:
            bad += 1; print('  FAILED ', name, flush=True); traceback.print_exc()
            if getattr(e, 'stderr', None): print(e.stderr, file=sys.stderr)
    sys.exit(1 if bad else 0)

if __name__ == '__main__': main()
