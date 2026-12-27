# Isolated Win64 diagnostic dependencies only. Run with PowerShell from the repo.
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or (node -p 'process.arch') -ne 'x64') { throw 'Windows x64 required' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$lab = Join-Path $root 'dist/csp1-lab'
New-Item -ItemType Directory -Force -Path $lab | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'deps.json') -Destination (Join-Path $lab 'package.json')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'deps-lock.json') -Destination (Join-Path $lab 'package-lock.json')
npm.cmd ci --prefix $lab --include=optional --ignore-scripts --no-fund --no-audit
if ($LASTEXITCODE) { throw 'Koffi installation failed' }
$zip = Join-Path $lab 'sdl.zip'
$sha = '274a51d063f1e66dc4a529af80e52e5f9de382be3f045b84f0560d76b277f417'
if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip).Hash -ne $sha) {
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/libsdl-org/SDL/releases/download/release-3.4.22/SDL3-3.4.22-win32-x64.zip' -OutFile $zip
}
if ((Get-FileHash -LiteralPath $zip).Hash -ne $sha) { throw 'SDL archive SHA256 mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $lab 'sdl') -Force
node (Join-Path $PSScriptRoot 'stage.mjs')
if ($LASTEXITCODE) { throw 'ASAR staging failed' }
