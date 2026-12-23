param(
  [Parameter(Mandatory = $true)]
  [string]$SiteUrl,
  [Parameter(Mandatory = $true)]
  [string]$ExtensionDir,
  [string]$BackendDir = ""
)

$ErrorActionPreference = "Stop"
$base = $SiteUrl.TrimEnd("/")
if ($base -notmatch "^https?://") {
  throw "SiteUrl must start with https:// or http://"
}

function Update-FromZip {
  param(
    [string]$Url,
    [string]$TargetDir,
    [string]$RequiredFile
  )
  $tmpZip = Join-Path ([System.IO.Path]::GetTempPath()) ("helpex-" + [guid]::NewGuid().ToString("N") + ".zip")
  $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("helpex-" + [guid]::NewGuid().ToString("N"))
  try {
    Write-Host "Downloading $Url ..."
    Invoke-WebRequest -Uri $Url -OutFile $tmpZip -UseBasicParsing
    Expand-Archive -Path $tmpZip -DestinationPath $tmpDir -Force
    if ($RequiredFile -and -not (Test-Path (Join-Path $tmpDir $RequiredFile))) {
      throw "Downloaded ZIP did not contain expected file: $RequiredFile"
    }
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
    Copy-Item -Path (Join-Path $tmpDir "*") -Destination $TargetDir -Recurse -Force
    Write-Host "Updated $TargetDir"
  } finally {
    Remove-Item -Path $tmpZip -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Update-FromZip -Url "$base/downloads/helpex-chrome.zip" -TargetDir $ExtensionDir -RequiredFile "manifest.json"
if ($BackendDir) {
  Update-FromZip -Url "$base/downloads/helpex-local-ai.zip" -TargetDir $BackendDir -RequiredFile "server.js"
  Write-Host "If backend dependencies changed, run 'npm ci' inside $BackendDir and restart 'npm start'."
}
Write-Host "Done! Open chrome://extensions and click the Reload icon on HELPEX."
