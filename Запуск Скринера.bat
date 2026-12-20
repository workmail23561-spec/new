@echo off
title Crypto Screener Pro
cd /d "%~dp0"
set "HOST=127.0.0.1"

rem Port busy? Stop the old server first, otherwise the OLD app would open
netstat -ano | findstr ":3000" | findstr "LISTENING" >nul 2>&1
if errorlevel 1 goto NOT_BUSY
echo Stopping previous server on port 3000...
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do taskkill /f /pid %%P >nul 2>&1
timeout /t 1 /nobreak >nul
:NOT_BUSY

where node >nul 2>nul
if errorlevel 1 goto NO_NODE

echo Запуск сервера Crypto Screener Pro...
where wscript >nul 2>nul
if errorlevel 1 goto START_VISIBLE
wscript "server-hidden.vbs"
goto WAIT_PORT

:START_VISIBLE
start "Crypto Screener server" node server.js

:WAIT_PORT
echo Ожидание готовности сервера...
set /a TRY=0
:WAIT_LOOP
timeout /t 1 /nobreak >nul
netstat -an | findstr /c:":3000 " | findstr /c:"LISTENING" >nul 2>&1
if not errorlevel 1 goto OPEN_APP
set /a TRY+=1
if %TRY% LSS 20 goto WAIT_LOOP
goto FAIL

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

:FAIL
echo.
echo  [!] Сервер не поднялся за 20 секунд.
echo      Возможно, порт 3000 занят другим приложением.
echo.
pause
exit /b 1

:END
exit /b 0
