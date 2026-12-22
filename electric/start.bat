@echo off
cd /d "%~dp0"
set "PY=tools\env\Scripts\python.exe"
if not exist "%PY%" set "PY=..\.tools\python\python.exe"
if not exist "%PY%" (
  echo The app is not set up yet. Start setup.bat in the main folder first.
  pause
  exit /b 1
)
"%PY%" server.py
pause
