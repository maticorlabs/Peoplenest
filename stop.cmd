@echo off
cd /d "%~dp0"
title Peoplenest
node bin\stop.js
timeout /t 3 >nul 2>nul
exit /b 0
