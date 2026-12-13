@echo off
setlocal
cd /d "%~dp0"

echo Paper Minecraft Server 1.21.11
where java >nul 2>nul
if errorlevel 1 (
  echo ERROR: Java was not found. Install Java 21 or newer and reopen this window.
  pause
  exit /b 1
)

findstr /I /R "^eula=true$" eula.txt >nul 2>nul
if errorlevel 1 (
  echo First, read the Minecraft EULA at https://www.minecraft.net/eula
  echo If you agree, edit eula.txt and change eula=false to eula=true, then run this file again.
  pause
  exit /b 1
)

set "PSEXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PSEXE%" (
  echo ERROR: Windows PowerShell was not found at "%PSEXE%".
  echo You can open PowerShell in this folder and run the .ps1 setup scripts manually.
  pause
  exit /b 1
)

if not exist "paper.jar" (
  echo Downloading Paper 1.21.11...
  "%PSEXE%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0download-server.ps1"
  if errorlevel 1 (
    echo ERROR: Download failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

if not exist "plugins\AuthMe.jar" (
  if not exist "plugins" mkdir "plugins"
  echo Downloading AuthMe Reloaded...
  "%PSEXE%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0download-authme.ps1"
  if errorlevel 1 (
    echo ERROR: AuthMe download failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo Starting server. Add your player name to the whitelist in this console with: whitelist add YourName
echo To stop safely, type: stop
java -Xms2G -Xmx4G -jar paper.jar --nogui
pause
