@echo off
title Остановка Crypto Screener Pro
cd /d "%~dp0"

set "KILLED="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c:":3000 " ^| findstr /c:"LISTENING"') do (
  taskkill /f /pid %%a >nul 2>&1
  set "KILLED=1"
)

if exist server.pid del server.pid >nul 2>&1

if defined KILLED (
  echo Crypto Screener Pro остановлен.
) else (
  echo Сервер не запущен.
)
timeout /t 2 >nul
