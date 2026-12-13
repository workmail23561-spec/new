# One-step Windows setup for Paper 1.21.11 + AuthMe.
# Run this script from the directory where the server should be created.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$serverDir = (Get-Location).Path
$paperVersion = '1.21.11'
$paperPath = Join-Path $serverDir 'paper.jar'
$pluginsDir = Join-Path $serverDir 'plugins'
$authMePath = Join-Path $pluginsDir 'AuthMe.jar'
$eulaPath = Join-Path $serverDir 'eula.txt'
$propertiesPath = Join-Path $serverDir 'server.properties'
$launcherPath = Join-Path $serverDir 'start.bat'
$userAgent = 'ArenaMinecraftServerSetup/1.0 (https://github.com/workmail23561-spec/new)'
$headers = @{ 'User-Agent' = $userAgent }

Write-Host "Server directory: $serverDir"

if (-not (Get-Command java -ErrorAction SilentlyContinue)) {
    throw 'Java was not found. Install Java 21 or newer, reopen PowerShell, then run this setup again.'
}

# Ask for an explicit EULA decision on a fresh setup; never silently accept it.
$eulaAccepted = (Test-Path $eulaPath) -and ((Get-Content -Raw $eulaPath) -match '(?im)^\s*eula\s*=\s*true\s*$')
if (-not $eulaAccepted) {
    Write-Host 'Read the Minecraft EULA first: https://www.minecraft.net/eula'
    $answer = Read-Host 'If you agree, type YES to accept and continue (anything else exits)'
    if ($answer -cne 'YES') {
        Set-Content -Path $eulaPath -Value "# Read https://www.minecraft.net/eula first.`neula=false" -Encoding ASCII
        Write-Host 'Stopped. No server was started; eula.txt remains false.'
        exit 0
    }
    Set-Content -Path $eulaPath -Value "# EULA accepted by the user after reading https://www.minecraft.net/eula.`neula=true" -Encoding ASCII
}

# Download the newest stable Paper build for the requested Minecraft version.
if (-not (Test-Path $paperPath)) {
    Write-Host "Looking up stable Paper builds for Minecraft $paperVersion..."
    $apiUrl = "https://fill.papermc.io/v3/projects/paper/versions/$paperVersion/builds"
    $builds = Invoke-RestMethod -Uri $apiUrl -Headers $headers
    $build = $builds | Where-Object { $_.channel -eq 'STABLE' } | Select-Object -First 1
    if (-not $build) {
        throw "No stable Paper build was found for Minecraft $paperVersion."
    }

    $download = $build.downloads.'server:default'
    if (-not $download.url) {
        throw 'PaperMC did not return a server download URL.'
    }

    $tempPaperPath = "$paperPath.part"
    try {
        Write-Host "Downloading Paper build $($build.id): $($download.name)..."
        Invoke-WebRequest -Uri $download.url -OutFile $tempPaperPath -Headers $headers
        if ((Get-Item $tempPaperPath).Length -lt 1000000) {
            throw 'The downloaded Paper file is unexpectedly small.'
        }
        if ($download.checksums.sha256) {
            $actualHash = (Get-FileHash -Path $tempPaperPath -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actualHash -ne $download.checksums.sha256.ToLowerInvariant()) {
                throw 'Paper download SHA-256 verification failed.'
            }
        }
        Move-Item -Path $tempPaperPath -Destination $paperPath -Force
        Write-Host 'Paper downloaded and verified.'
    }
    catch {
        Remove-Item -Path $tempPaperPath -Force -ErrorAction SilentlyContinue
        throw "Paper download failed: $_"
    }
}
else {
    Write-Host 'paper.jar already exists; keeping it.'
}

# Download AuthMe from its official GitHub release if it is not already present.
if (-not (Test-Path $authMePath)) {
    New-Item -ItemType Directory -Path $pluginsDir -Force | Out-Null
    $authMeUrl = 'https://github.com/AuthMe/AuthMeReloaded/releases/download/6.0.1/AuthMe-6.0.1-Paper.jar'
    $tempAuthMePath = "$authMePath.part"
    try {
        Write-Host 'Downloading AuthMe Reloaded 6.0.1...'
        Invoke-WebRequest -Uri $authMeUrl -OutFile $tempAuthMePath -Headers $headers
        if ((Get-Item $tempAuthMePath).Length -lt 100000) {
            throw 'The downloaded AuthMe file is unexpectedly small.'
        }
        Move-Item -Path $tempAuthMePath -Destination $authMePath -Force
        Write-Host 'AuthMe downloaded.'
    }
    catch {
        Remove-Item -Path $tempAuthMePath -Force -ErrorAction SilentlyContinue
        throw "AuthMe download failed: $_"
    }
}
else {
    Write-Host 'AuthMe.jar already exists; keeping it.'
}

# Set the required offline-mode/authentication flags while preserving other user settings.
if (-not (Test-Path $propertiesPath)) {
    @'
server-port=25565
server-ip=
motd=Paper 1.21.11 | AuthMe
max-players=20
difficulty=easy
gamemode=survival
online-mode=false
enforce-secure-profile=false
white-list=false
spawn-protection=16
view-distance=8
simulation-distance=6
enable-rcon=false
enable-query=false
'@ | Set-Content -Path $propertiesPath -Encoding ASCII
}
else {
    $properties = @(Get-Content $propertiesPath)
    foreach ($requiredSetting in @('online-mode=false', 'enforce-secure-profile=false', 'white-list=false')) {
        $key = $requiredSetting.Substring(0, $requiredSetting.IndexOf('='))
        $pattern = '^\s*' + [Regex]::Escape($key) + '\s*='
        $found = $false
        for ($i = 0; $i -lt $properties.Count; $i++) {
            if ($properties[$i] -match $pattern) {
                $properties[$i] = $requiredSetting
                $found = $true
            }
        }
        if (-not $found) { $properties += $requiredSetting }
    }
    Set-Content -Path $propertiesPath -Value $properties -Encoding ASCII
}

@'
@echo off
cd /d "%~dp0"
java -Xms2G -Xmx4G -jar paper.jar --nogui
pause
'@ | Set-Content -Path $launcherPath -Encoding ASCII

Write-Host ''
Write-Host 'Setup complete. Paper and AuthMe are ready.'
Write-Host 'Offline mode is enabled (online-mode=false); whitelist is disabled (white-list=false).'
Write-Host 'For future starts, double-click start.bat.'
Write-Host 'AuthMe: register with /register <password> <password>; later use /login <password>.'
Write-Host 'Security: without a whitelist, anyone can join and try to register a nickname. Do not expose this server publicly unless you understand that risk.'
Write-Host ''
Write-Host 'Starting the server now. Type stop in this window to shut it down safely.'
& java -Xms2G -Xmx4G -jar $paperPath --nogui
