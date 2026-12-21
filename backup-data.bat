@echo off
REM Double-click to back up all customer data into the "backups" folder.
cd /d "%~dp0"
node --no-warnings=ExperimentalWarning scripts\backup.js
pause
