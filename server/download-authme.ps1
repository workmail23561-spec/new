$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$url = 'https://github.com/AuthMe/AuthMeReloaded/releases/download/6.0.1/AuthMe-6.0.1-Paper.jar'
$plugins = Join-Path $PSScriptRoot 'plugins'
$destination = Join-Path $plugins 'AuthMe.jar'

try {
    New-Item -ItemType Directory -Path $plugins -Force | Out-Null
    Write-Host 'Downloading AuthMe Reloaded 6.0.1...'
    Invoke-WebRequest -Uri $url -OutFile $destination -Headers @{ 'User-Agent' = 'PaperServerSetup/1.0' }
    if ((Get-Item $destination).Length -lt 100000) {
        Remove-Item $destination -Force
        throw 'The downloaded AuthMe file is unexpectedly small.'
    }
    Write-Host "Saved AuthMe to $destination"
}
catch {
    Write-Error "AuthMe download failed: $_"
    exit 1
}
