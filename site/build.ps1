$ErrorActionPreference = 'Stop'

$project = Split-Path -Parent $PSScriptRoot
$extension = Join-Path $project 'extension/dist'
$manifestPath = Join-Path $extension 'manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw 'Build the extension in the extension directory before preparing the beta website.'
}

$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.host_permissions -notcontains 'http://127.0.0.1/*') {
    throw 'The beta website guide expects the extension built for the local AI backend.'
}

$output = Join-Path $PSScriptRoot 'dist'
$downloads = Join-Path $output 'downloads'
New-Item -ItemType Directory -Path $downloads -Force | Out-Null

$html = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'index.html') -Raw
$html.Replace('{{VERSION}}', $manifest.version).Replace('{{CHROME_VERSION}}', $manifest.minimum_chrome_version) |
    Set-Content -LiteralPath (Join-Path $output 'index.html') -Encoding utf8
foreach ($asset in @('styles.css', 'site.js')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $asset) -Destination (Join-Path $output $asset) -Force
}
Copy-Item -LiteralPath (Join-Path $extension 'icons/helpex-128.png') -Destination (Join-Path $output 'icon.png') -Force

Compress-Archive -Path (Join-Path $extension '*') -DestinationPath (Join-Path $downloads 'helpex-chrome.zip') -Force
$backendFiles = @('package.json', 'package-lock.json', 'server.js', '.env.example') |
    ForEach-Object { Join-Path $project "backend/$_" }
Compress-Archive -LiteralPath $backendFiles -DestinationPath (Join-Path $downloads 'helpex-local-ai.zip') -Force

Write-Output "Beta site is ready at $output"
