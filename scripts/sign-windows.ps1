<#
.SYNOPSIS
  Authenticode signing helper for Dockyard Windows binaries and .msi installers.
.DESCRIPTION
  Supports:
    - $env:DOCKYARD_SIGN_THUMBPRINT (Certificate Store SHA1 thumbprint)
    - $env:DOCKYARD_SIGN_PFX + $env:DOCKYARD_SIGN_PASSWORD (PFX file)
    - -CreateDevCert to generate a local self-signed code-signing cert in Cert:\CurrentUser\My
#>
param(
  [Parameter(Position = 0)]
  [string]$TargetPath,

  [switch]$CreateDevCert,
  [switch]$RequireSignature,
  [switch]$Verify
)

$ErrorActionPreference = 'Stop'

if ($CreateDevCert) {
  $cert = New-SelfSignedCertificate `
    -Type CodeSigningCert `
    -Subject 'CN=Dockyard Dev Code Signing' `
    -CertStoreLocation 'Cert:\CurrentUser\My' `
    -NotAfter (Get-Date).AddYears(3)
  Write-Host "Created self-signed dev code signing certificate:"
  Write-Host "  Thumbprint: $($cert.Thumbprint)"
  Write-Host "  Set in PowerShell: `$env:DOCKYARD_SIGN_THUMBPRINT = '$($cert.Thumbprint)'"
  exit 0
}

if (-not $TargetPath) {
  throw "Usage: sign-windows.ps1 <path-to-exe-or-msi> [-RequireSignature] [-Verify] | [-CreateDevCert]"
}

if (-not (Test-Path $TargetPath)) {
  throw "Target file not found: $TargetPath"
}

$thumbprint = $env:DOCKYARD_SIGN_THUMBPRINT
$pfxPath = $env:DOCKYARD_SIGN_PFX
$pfxPass = $env:DOCKYARD_SIGN_PASSWORD

if (-not $thumbprint -and -not $pfxPath) {
  if ($RequireSignature) {
    throw "Code signing required, but neither DOCKYARD_SIGN_THUMBPRINT nor DOCKYARD_SIGN_PFX is set."
  }
  Write-Warning "[sign-windows] Skipping Authenticode signing for '$TargetPath' (no DOCKYARD_SIGN_THUMBPRINT or DOCKYARD_SIGN_PFX set)."
  exit 0
}

$signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match '\\x64\\' } |
  Sort-Object FullName -Descending |
  Select-Object -First 1 -ExpandProperty FullName

if (-not $signtool) {
  $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
  if ($cmd) { $signtool = $cmd.Source }
}

if (-not $signtool) {
  throw "signtool.exe not found. Install Windows 10/11 SDK."
}

$args = @('sign', '/fd', 'sha256', '/tr', 'http://timestamp.digicert.com', '/td', 'sha256', '/d', 'Dockyard')
if ($thumbprint) {
  $args += @('/sha1', $thumbprint)
} elseif ($pfxPath) {
  $args += @('/f', $pfxPath)
  if ($pfxPass) {
    $args += @('/p', $pfxPass)
  }
}
$args += $TargetPath

Write-Host "[sign-windows] Signing $TargetPath..."
& $signtool @args
if ($LASTEXITCODE -ne 0) {
  throw "signtool sign failed with exit code $LASTEXITCODE"
}

if ($Verify) {
  Write-Host "[sign-windows] Verifying signature on $TargetPath..."
  & $signtool verify /pa /v $TargetPath
  if ($LASTEXITCODE -ne 0) {
    throw "signtool verify failed with exit code $LASTEXITCODE"
  }
}
