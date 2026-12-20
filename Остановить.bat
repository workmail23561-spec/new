@echo off
chcp 65001 >nul
title Остановка Crypto Screener Pro
cd /d "%~dp0"

if exist server.pid (
  powershell -NoProfile -Command "Stop-Process -Id (Get-Content server.pid -ErrorAction SilentlyContinue) -Force -ErrorAction SilentlyContinue" >nul 2>&1
  del server.pid >nul 2>&1
)

rem Подстраховка: освободить порт 3000, если pid-файл потерян
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1

echo Crypto Screener Pro остановлен.
timeout /t 2 >nul
