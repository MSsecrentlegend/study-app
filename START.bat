@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where node >nul 2>&1
if errorlevel 1 (
    echo Node.js is required. Install it from https://nodejs.org/
    pause
    exit /b 1
)
echo Open http://localhost:8000/ after the server starts.
node start-server.js
if errorlevel 1 pause
