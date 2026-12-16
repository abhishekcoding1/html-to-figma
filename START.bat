@echo off
title HTML to Figma
cd /d "%~dp0app"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install it from https://nodejs.org and run this again.
  pause
  exit /b 1
)
if not exist node_modules\puppeteer-core call npm install --omit=dev --no-audit --no-fund
node server.mjs %*
if errorlevel 1 pause
