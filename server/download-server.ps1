$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$version = '1.21.11'
$apiUrl = "https://api.papermc.io/v2/projects/paper/versions/$version/builds"

try {
    Write-Host "Looking up the latest Paper build for Minecraft $version..."
    $response = Invoke-RestMethod -Uri $apiUrl -Headers @{ 'User-Agent' = 'PaperServerSetup/1.0' }
    $build = $response.builds | Where-Object { $_.channel -eq 'default' } | Select-Object -Last 1
    if (-not $build) {
        throw "No stable Paper build was found for Minecraft $version."
    }

    $jarName = $build.downloads.application.name
    $downloadUrl = "https://api.papermc.io/v2/projects/paper/versions/$version/builds/$($build.build)/downloads/$jarName"
    $destination = Join-Path $PSScriptRoot 'paper.jar'
    Write-Host "Downloading Paper build $($build.build)..."
    Invoke-WebRequest -Uri $downloadUrl -OutFile $destination -Headers @{ 'User-Agent' = 'PaperServerSetup/1.0' }
    if ((Get-Item $destination).Length -lt 1000000) {
        Remove-Item $destination -Force
        throw 'The downloaded Paper file is unexpectedly small.'
    }
    Write-Host "Saved Paper to $destination"
}
catch {
    Write-Error "Paper download failed: $_"
    exit 1
}
