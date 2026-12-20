@echo off
title Crypto Screener Pro
cd /d "%~dp0"

if exist server.pid goto CHECKPID
goto START_SERVER

:CHECKPID
powershell -NoProfile -Command "if (Get-Process -Id (Get-Content server.pid -ErrorAction SilentlyContinue) -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }" >nul 2>&1
if not errorlevel 1 goto WAIT_PORT
del server.pid >nul 2>&1

:START_SERVER
where node >nul 2>nul
if errorlevel 1 goto NO_NODE
echo Запуск сервера Crypto Screener Pro...
powershell -NoProfile -Command "$p = Start-Process node -ArgumentList 'server.js' -WindowStyle Hidden -PassThru; $p.Id | Out-File -Encoding ascii server.pid"
goto WAIT_PORT

:NO_NODE
echo.
echo  [!] Node.js не найден на компьютере.
echo.
echo  1. Скачайте Node.js LTS: https://nodejs.org
echo  2. Установите (кнопки Далее, Далее, Готово)
echo  3. Запустите этот файл снова.
echo.
pause
exit /b 1

:WAIT_PORT
echo Ожидание готовности сервера...
powershell -NoProfile -Command "$ok=$false; for($i=0;$i -lt 40;$i++){ try { $t = New-Object Net.Sockets.TcpClient; $t.Connect('127.0.0.1',3000); $t.Close(); $ok=$true; break } catch { Start-Sleep -Milliseconds 400 } }; if (-not $ok) { exit 1 }"
if errorlevel 1 goto FAIL
goto OPEN_APP

:OPEN_APP
set "URL=http://localhost:3000"
set "DATA=%LOCALAPPDATA%\CryptoScreenerPro"
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" goto EDGE_X86
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" goto EDGE_64
if exist "%LocalAppData%\Microsoft\Edge\Application\msedge.exe" goto EDGE_LOCAL
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" goto CHROME_64
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" goto CHROME_X86
if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" goto CHROME_LOCAL
start "" "%URL%"
goto END

:EDGE_X86
start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=%URL% --user-data-dir="%DATA%" --window-size=1500,950
goto END

:EDGE_64
start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app=%URL% --user-data-dir="%DATA%" --window-size=1500,950
goto END

:EDGE_LOCAL
start "" "%LocalAppData%\Microsoft\Edge\Application\msedge.exe" --app=%URL% --user-data-dir="%DATA%" --window-size=1500,950
goto END

:CHROME_64
start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=%URL% --user-data-dir="%DATA%" --window-size=1500,950
goto END

:CHROME_X86
start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" --app=%URL% --user-data-dir="%DATA%" --window-size=1500,950
goto END

:CHROME_LOCAL
start "" "%LocalAppData%\Google\Chrome\Application\chrome.exe" --app=%URL% --user-data-dir="%DATA%" --window-size=1500,950
goto END

:FAIL
echo.
echo  [!] Сервер не поднялся за 16 секунд.
echo.
pause
exit /b 1

:END
exit /b 0
