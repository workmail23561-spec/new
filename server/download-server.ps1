$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$version = '1.21.11'
$apiUrl = "https://fill.papermc.io/v3/projects/paper/versions/$version/builds"
$headers = @{ 'User-Agent' = 'ArenaMinecraftServerSetup/1.0 (https://github.com/workmail23561-spec/new)' }

try {
    Write-Host "Looking up the latest stable Paper build for Minecraft $version..."
    $builds = Invoke-RestMethod -Uri $apiUrl -Headers $headers
    $build = $builds | Where-Object { $_.channel -eq 'STABLE' } | Select-Object -First 1
    if (-not $build) {
        throw "No stable Paper build was found for Minecraft $version."
    }

    $download = $build.downloads.'server:default'
    if (-not $download.url) {
        throw 'PaperMC response did not include the server download URL.'
    }

    $destination = Join-Path $PSScriptRoot 'paper.jar'
    Write-Host "Downloading stable Paper build $($build.id): $($download.name)..."
    Invoke-WebRequest -Uri $download.url -OutFile $destination -Headers $headers

    if ((Get-Item $destination).Length -lt 1000000) {
        Remove-Item $destination -Force
        throw 'The downloaded Paper file is unexpectedly small.'
    }

    if ($download.checksums.sha256) {
        $actualHash = (Get-FileHash -Path $destination -Algorithm SHA256).Hash.ToLowerInvariant()
        $expectedHash = $download.checksums.sha256.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            Remove-Item $destination -Force
            throw 'The Paper download failed its SHA-256 checksum check.'
        }
    }

    Write-Host "Saved Paper to $destination"
}
catch {
    Write-Error "Paper download failed: $_"
    exit 1
}
