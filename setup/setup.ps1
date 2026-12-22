# Installs what the apps need into .tools, next to them. Nothing goes into Windows itself and no administrator is needed.
# Running it again is safe: it keeps what is there, repairs what is missing and updates the YouTube downloader.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'      # the progress bar makes downloads in Windows PowerShell many times slower
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$PythonVersion = '3.12'
# uv installs Python and the packages. It is the official Windows build from PyPI; a wheel is a zip file.
$UvUrl = 'https://files.pythonhosted.org/packages/bf/58/06a44d31faa6c149eb8ff52b5f8788a1a7ab49a99600d648c49c96d0f53d/uv-0.14.0-py3-none-win_amd64.whl'
$UvHash = 'bf2aa77b0798ddc74520593c4a89f37deca603761eec08a792587a934f42ecb3'

$Root = Split-Path -Parent $PSScriptRoot
$Tools = Join-Path $Root '.tools'
$Uv = Join-Path $Tools 'uv.exe'
$Home312 = Join-Path $Tools 'python'
$Python = Join-Path $Home312 'python.exe'

function Step($text) { Write-Host ''; Write-Host $text -ForegroundColor Cyan }
function Run($what, $exe, [string[]]$arguments) {
    # Windows PowerShell turns any text on the error stream into an error while the preference is Stop
    $ErrorActionPreference = 'Continue'
    & $exe @arguments
    if ($LASTEXITCODE -ne 0) { throw "$what did not work (code $LASTEXITCODE). The lines above say why." }
}

try {
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'The apps need a 64-bit Windows.' }
    if ($Root.Length -gt 100) { throw "This folder's path is too long for Windows. Move the folder somewhere shorter, such as C:\Users\you\music-apps, and try again." }
    New-Item -ItemType Directory -Force -Path $Tools | Out-Null
    $ready = Test-Path (Join-Path $Tools 'installed.txt')
    $free = (New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($Root))).AvailableFreeSpace
    if (-not $ready -and $free -lt 5GB) { throw 'Setup needs about 5 GB of free space on this drive.' }

    # keep everything inside .tools and ignore any settings of another uv on this computer
    $env:UV_CACHE_DIR = Join-Path $Tools 'cache'
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $Tools 'download'
    $env:UV_PYTHON_INSTALL_BIN = '0'
    $env:UV_PYTHON_INSTALL_REGISTRY = '0'
    $env:UV_NO_CONFIG = '1'
    $env:UV_LINK_MODE = 'copy'
    $env:PYTHONUTF8 = '1'
    foreach ($name in 'PYTHONHOME', 'PYTHONPATH', 'VIRTUAL_ENV') { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }

    Step '1 of 5  Getting the installer'
    if (-not (Test-Path $Uv)) {
        $zip = Join-Path $Tools 'uv.zip'; $out = Join-Path $Tools 'uv'
        Invoke-WebRequest -UseBasicParsing -Uri $UvUrl -OutFile $zip
        if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $UvHash) { Remove-Item $zip; throw 'The installer did not arrive complete. Please try again.' }
        Expand-Archive -Path $zip -DestinationPath $out -Force
        Move-Item (Get-ChildItem $out -Recurse -Filter 'uv.exe' | Select-Object -First 1).FullName $Uv
        Remove-Item $zip; Remove-Item $out -Recurse
    }

    Step '2 of 5  Getting Python'
    if (-not (Test-Path $Python)) {
        Run 'Getting Python' $Uv @('python', 'install', "cpython-$PythonVersion-windows-x86_64-none")
        # a plain copy of Python, not a virtual environment, so the whole folder can be moved later
        $got = Get-ChildItem $env:UV_PYTHON_INSTALL_DIR -Directory -Filter "cpython-$PythonVersion.*" | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } | Select-Object -First 1
        if (Test-Path $Home312) { Remove-Item $Home312 -Recurse -Force }
        Move-Item $got.FullName $Home312
    }

    Step '3 of 5  Getting the parts the apps use (about 500 MB; this is the long step)'
    $into = @('--python', $Python, '--break-system-packages')
    # requirements.txt is complete, so nothing else is looked up
    Run 'Installing the parts' $Uv (@('pip', 'install') + $into + @('--no-deps', '--require-hashes', '--only-binary', ':all:', '-r', (Join-Path $PSScriptRoot 'requirements.txt')))
    Run 'Installing the note detection' $Uv (@('pip', 'install') + $into + @('--no-deps', '-r', (Join-Path $PSScriptRoot 'packages.txt')))
    # YouTube changes often, so this one is always the newest
    Run 'Installing the YouTube downloader' $Uv (@('pip', 'install') + $into + @('--upgrade-package', 'yt-dlp', 'yt-dlp[default,deno]'))

    Step '4 of 5  Getting the listening models (about 300 MB)'
    Run 'Getting the models' $Python @((Join-Path $PSScriptRoot 'models.py'))

    Step '5 of 5  Checking that everything works'
    Run 'The check' $Python @((Join-Path $PSScriptRoot 'check.py'))

    foreach ($name in 'cache', 'download') { $d = Join-Path $Tools $name; if (Test-Path $d) { Remove-Item $d -Recurse -Force -ErrorAction SilentlyContinue } }
    Set-Content -Path (Join-Path $Tools 'installed.txt') -Value (Get-Date -Format s)
    Write-Host ''
    Write-Host 'Ready. Start an app with start.bat in its folder: guitar, electric or piano.' -ForegroundColor Green
    exit 0
} catch {
    Write-Host ''
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host 'Setup is not finished. You can start setup.bat again; it goes on where it stopped.' -ForegroundColor Yellow
    exit 1
}
