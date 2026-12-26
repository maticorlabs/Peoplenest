@echo off
setlocal
cd /d "%~dp0"
title Peoplenest
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is missing. Please install version 24 or newer from https://nodejs.org and start again.
  pause
  exit /b 1
)
node -e "process.exit(Number(process.versions.node.split(String.fromCharCode(46))[0]) >= 24 ? 0 : 1)"
if errorlevel 1 (
  echo Peoplenest needs Node.js version 24 or newer. Please update it from https://nodejs.org
  pause
  exit /b 1
)
if not exist node_modules\.package-lock.json (
  echo Preparing Peoplenest for the first start. This takes about a minute.
  call npm ci --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo The preparation failed. Please check the internet connection and start again.
    pause
    exit /b 1
  )
)
node bin\start.js
if errorlevel 1 (
  pause
  exit /b 1
)
timeout /t 5 >nul 2>nul
exit /b 0
