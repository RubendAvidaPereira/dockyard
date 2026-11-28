param(
  [ValidateSet('debug', 'release')]
  [string]$Profile = 'release',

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

  $cargoArgs = @('build', '--manifest-path', (Join-Path $root 'src-tauri\Cargo.toml'), '-p', 'dockyard-mcp-stdio')
  if ($Profile -eq 'release') {
    $cargoArgs += '--release'
  }

  Write-Host "[sidecar] Building dockyard-mcp-stdio ($Profile)..."
  & $cargo @cargoArgs
  if ($LASTEXITCODE -ne 0) { throw "Failed to build dockyard-mcp-stdio ($Profile)" }

  $srcExe = Join-Path $root "src-tauri\target\$Profile\dockyard-mcp-stdio.exe"
  if (-not (Test-Path $srcExe)) { throw "Missing $srcExe" }

  $binDir = Join-Path $root 'src-tauri\binaries'
  New-Item -ItemType Directory -Path $binDir -Force | Out-Null
  $destExe = Join-Path $binDir 'dockyard-mcp-stdio-x86_64-pc-windows-msvc.exe'
  Copy-Item $srcExe $destExe -Force

  if ($Profile -eq 'release') {
    $signScript = Join-Path $PSScriptRoot 'sign-windows.ps1'
    $signArgs = @{}
    if ($RequireSignature) { $signArgs['RequireSignature'] = $true }
    & $signScript $destExe @signArgs
  }

  Write-Host "[sidecar] Prepared $destExe"
} finally {
  Pop-Location
}
