# Code Signing Policy

Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## Purpose & Scope

This repository signs official Windows release artifacts—specifically the Windows installer (`Dockyard_<version>_x64_en-US.msi`) and the Portable edition binaries (`Dockyard.exe` and `dockyard-mcp-stdio.exe` packaged inside `Dockyard-Portable-<version>-x64.zip`)—to guarantee publisher authenticity and integrity.

## Build Provenance & Security Controls

- All signed Windows releases are compiled and packaged exclusively inside automated GitHub Actions workflows (`.github/workflows/release.yml`) triggered from verified builds on the `main` branch and tagged `v*.*.*`.
- No private signing keys are ever stored on developer machines or checked into the repository; signing requests are submitted directly from GitHub Actions artifacts to SignPath's Hardware Security Module (HSM).

## Team Roles

- **Committers & Reviewers:** Contributors and maintainers of `RubendAvidaPereira/dockyard`.
- **Approvers:** Repository maintainers authorized in SignPath to review and approve `release-signing` requests.

## Privacy Policy

Dockyard is a local desktop client for Docker Engine. It does not collect telemetry, analytics, or user usage data. Outbound network requests are limited to:

1. User-configured Docker Engine endpoints.
2. Checking `https://github.com/RubendAvidaPereira/dockyard/releases` (and `latest.json`) for application updates, which can be disabled in **Settings → Software Updates**.

## SignPath Artifact Configuration

The following SignPath artifact configuration matches the unsigned artifact ZIP produced by `.github/workflows/release.yml`:

```xml
<artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
  <zip-file>
    <msi-file path="Dockyard_*_x64_en-US.msi">
      <authenticode-sign/>
    </msi-file>
    <zip-file path="Dockyard-Portable-*-x64.zip">
      <pe-file path="Dockyard.exe">
        <authenticode-sign/>
      </pe-file>
      <pe-file path="dockyard-mcp-stdio.exe">
        <authenticode-sign/>
      </pe-file>
    </zip-file>
  </zip-file>
</artifact-configuration>
```
