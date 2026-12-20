@echo off
title Остановка Crypto Screener Pro
cd /d "%~dp0"

if exist server.pid goto KILLPID
goto KILLPORT

:KILLPID
powershell -NoProfile -Command "Stop-Process -Id (Get-Content server.pid -ErrorAction SilentlyContinue) -Force -ErrorAction SilentlyContinue" >nul 2>&1
del server.pid >nul 2>&1
goto DONE

:KILLPORT
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1

:DONE
echo Crypto Screener Pro остановлен.
timeout /t 2 >nul
