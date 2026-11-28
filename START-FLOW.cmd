@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22 LTS or newer, then launch START-FLOW.cmd again.
  pause
  exit /b 1
)
if not exist "node_modules\maplibre-gl\dist\maplibre-gl.js" (
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
call npm start -- --open
if errorlevel 1 pause
