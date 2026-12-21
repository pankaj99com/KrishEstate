@echo off
REM Krish Real Estate – Sales Tracker: double-click to start the app.
cd /d "%~dp0"
title Krish Real Estate - Sales Tracker

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed. Download the LTS version from https://nodejs.org and run this file again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing for the first time, please wait...
  call npm.cmd install --omit=dev
  if errorlevel 1 ( echo Install failed. & pause & exit /b 1 )
)

if "%PORT%"=="" set PORT=3000
echo.
echo  Krish Real Estate is starting on port %PORT%
echo  On this computer open:  http://localhost:%PORT%
echo  On phones (same Wi-Fi): http://YOUR-PC-IP:%PORT%   (run "ipconfig" to see the IPv4 address)
echo  Keep this window open. Close it to stop the app.
echo.
node --no-warnings=ExperimentalWarning server.js
pause
