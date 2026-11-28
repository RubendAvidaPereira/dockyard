param(
  [switch]$RequireSignature
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root

try {
  $cargo = "$env:USERPROFILE\.cargo\bin\cargo.exe"
  if (-not (Test-Path $cargo)) {
    $cargo = 'cargo'
  }

  $pkgJson = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
  $version = $pkgJson.version

  Write-Host "[portable] Preparing MCP stdio sidecar..."
  $sidecarScript = Join-Path $PSScriptRoot 'prepare-sidecar.ps1'
  $sidecarArgs = @{ Profile = 'release' }
  if ($RequireSignature) { $sidecarArgs['RequireSignature'] = $true }
  & $sidecarScript @sidecarArgs

  Write-Host "[portable] Building frontend..."
  npm run build:web
  if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }

  Write-Host "[portable] Building release Dockyard binary..."
  & $cargo build --manifest-path (Join-Path $root 'src-tauri\Cargo.toml') --release -p dockyard
  if ($LASTEXITCODE -ne 0) { throw "Cargo release build failed" }

  $targetDir = Join-Path $root 'src-tauri\target\release'
  $mainExe = Join-Path $targetDir 'Dockyard.exe'
  $mcpExe = Join-Path $root 'src-tauri\binaries\dockyard-mcp-stdio-x86_64-pc-windows-msvc.exe'

  if (-not (Test-Path $mainExe)) { throw "Missing $mainExe" }
  if (-not (Test-Path $mcpExe)) { throw "Missing $mcpExe" }

  $signScript = Join-Path $PSScriptRoot 'sign-windows.ps1'
  $signArgs = @{}
  if ($RequireSignature) { $signArgs['RequireSignature'] = $true }
  & $signScript $mainExe @signArgs

  $distDir = Join-Path $root 'dist'
  $stageDir = Join-Path $distDir "Dockyard-Portable-$version-x64"
  $zipPath = Join-Path $distDir "Dockyard-Portable-$version-x64.zip"

  if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

  Copy-Item $mainExe (Join-Path $stageDir 'Dockyard.exe')
  Copy-Item $mcpExe (Join-Path $stageDir 'dockyard-mcp-stdio.exe')

  @"
Dockyard Portable ($version)
============================
- Run Dockyard.exe to start the application.
- Create an empty file named 'portable.flag' next to Dockyard.exe to store settings.json and stacks.json in a local 'data' folder instead of %APPDATA%\dockyard.
- dockyard-mcp-stdio.exe can be used by external MCP clients over stdio.
"@ | Set-Content -Path (Join-Path $stageDir 'README-PORTABLE.txt') -Encoding UTF8

  Compress-Archive -Path "$stageDir\*" -DestinationPath $zipPath -CompressionLevel Optimal
  Write-Host "[portable] Created $zipPath"
} finally {
  Pop-Location
}
