@echo off
title Guitar and piano apps - setup
if not exist "%~dp0setup\setup.ps1" (
  echo Some files are missing. If you opened this from inside a ZIP file, close this window,
  echo right-click the ZIP, choose "Extract All", and start setup.bat from the new folder.
  if not defined SETUP_NO_PAUSE pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup\setup.ps1"
set "RESULT=%ERRORLEVEL%"
if not defined SETUP_NO_PAUSE pause
exit /b %RESULT%
