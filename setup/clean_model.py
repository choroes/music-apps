"""Keep only the numbers of a downloaded model, so that nothing else in the file is ever opened again. Usage: clean_model.py in.pth out.pth"""
import _codecs, sys
import numpy as np, torch

M = np._core.multiarray                                   # older files call it numpy.core
torch.serialization.add_safe_globals([np.dtype, np.ndarray, _codecs.encode, *{type(np.dtype(t)) for t in ('f4', 'f8', 'i4', 'i8', 'bool')},
    *[(f, f'numpy.{core}.multiarray.{f.__name__}') for f in (M.scalar, M._reconstruct) for core in ('core', '_core')]])
data = torch.load(sys.argv[1], map_location='cpu', weights_only=True)            # refuses files that would run code
torch.save({'model': data['model'] if 'model' in data else data}, sys.argv[2])
