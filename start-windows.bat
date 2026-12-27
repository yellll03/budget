@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get version 22.13 or newer from https://nodejs.org
  pause
  exit /b 1
)
node --disable-warning=ExperimentalWarning src/server.js
pause
