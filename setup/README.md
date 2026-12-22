# Setup, for developers

`setup.bat` in the main folder runs `setup.ps1`. It installs everything into `.tools`, and the models into each app's `models` folder. Nothing goes into Windows itself, so deleting the repository folder removes it all.

| File | What it does |
| --- | --- |
| `setup.ps1` | Gets [uv](https://docs.astral.sh/uv/), then Python 3.12, the packages and the models, and checks them |
| `requirements.in` | The packages the apps need |
| `requirements.txt` | The same with every version and checksum fixed; written by uv |
| `overrides.txt` | Leaves out one package that has no Windows build and that the apps don't use |
| `packages.txt` | Two packages that come straight from GitHub |
| `models.py`, `clean_model.py` | Download the models, compare their checksums, and keep only their numbers |
| `check.py` | Tries every part once, at the end of setup |
| `try_apps.py` | Starts all three apps and transcribes a test sound; for testing a finished setup |

`start.bat` uses `tools\env` inside the app's own folder if there is one, and otherwise the shared `.tools\python`.

`torch` stays at 2.8.0 because Transkun, which finds the piano notes, does not work with 2.16.

To change a package, edit `requirements.in` and run this in the main folder:

```
.tools\uv.exe pip compile setup/requirements.in --override setup/overrides.txt --python-platform x86_64-pc-windows-msvc --python-version 3.12 --only-binary :all: --generate-hashes --no-header -o setup/requirements.txt
```
