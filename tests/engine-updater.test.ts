import { describe, expect, it } from 'vitest'
import {
  buildClientTargetKey,
  canAutoUpdateEngine,
  formatCapabilityLabel,
  formatPackageFlavorLabel,
  formatPackageManagerLabel,
  formatUpdateStageLabel,
  getTargetUpdateVersion,
  isEngineUpdateBusy,
  shouldShowEngineUpdateBadge
} from '../src/domain/engineUpdater'
import type { DockerEngineStatus, EngineUpdateCheckResult } from '../src/domain/types'

function makeStatus(overrides: Partial<DockerEngineStatus>): DockerEngineStatus {
  return {
    connected: true,
    targetLabel: 'WSL · Ubuntu',
    mode: 'wsl',
    resolvedTarget: 'wsl',
    wslDistro: 'Ubuntu',
    endpoint: 'http://127.0.0.1:1234',
    ...overrides
  }
}

function makeCheckResult(overrides: Partial<EngineUpdateCheckResult> = {}): EngineUpdateCheckResult {
  return {
    targetKey: 'wsl:Ubuntu',
    targetLabel: 'WSL · Ubuntu',
    resolvedTarget: 'wsl',
    currentVersion: '27.5.1',
    latestVersion: '28.1.0',
    repoCandidateVersion: '5:28.1.0-1~ubuntu.24.04~noble',
    updateAvailable: true,
    repoUpdateAvailable: true,
    isRecentRelease: true,
    severity: 'minor',
    packageManager: 'apt',
    packageFlavor: 'docker-ce',
    capability: 'automatic',
    canMigrateToDockerCe: false,
    installedPackages: [],
    runningContainers: 0,
    liveRestoreEnabled: false,
    releaseUrl: 'https://github.com/moby/moby/releases/tag/docker-v28.1.0',
    checkedAtMs: 1_764_879_000_000,
    ...overrides
  }
}

describe('buildClientTargetKey', () => {
  it('builds consistent keys for all connected target types and null when offline', () => {
    expect(buildClientTargetKey(null)).toBeNull()
    expect(buildClientTargetKey(makeStatus({ connected: false }))).toBeNull()
    expect(buildClientTargetKey(makeStatus({ resolvedTarget: 'none' }))).toBeNull()

    expect(
      buildClientTargetKey(makeStatus({ resolvedTarget: 'wsl', wslDistro: 'Ubuntu-24.04' }))
    ).toBe('wsl:Ubuntu-24.04')
    expect(buildClientTargetKey(makeStatus({ resolvedTarget: 'wsl', wslDistro: undefined }))).toBe(
      'wsl:default'
    )
    expect(
      buildClientTargetKey(
        makeStatus({ resolvedTarget: 'unix', endpoint: 'unix:///var/run/docker.sock' })
      )
    ).toBe('unix:unix:///var/run/docker.sock')
    expect(
      buildClientTargetKey(
        makeStatus({
          resolvedTarget: 'ssh',
          sshTargetId: 'prod-1',
          endpoint: 'ssh://deploy@1.2.3.4'
        })
      )
    ).toBe('ssh:prod-1')
    expect(
      buildClientTargetKey(
        makeStatus({
          resolvedTarget: 'ssh',
          sshTargetId: undefined,
          endpoint: 'ssh://deploy@1.2.3.4'
        })
      )
    ).toBe('ssh:ssh://deploy@1.2.3.4')
    expect(buildClientTargetKey(makeStatus({ resolvedTarget: 'windows' }))).toBe('windows')
    expect(
      buildClientTargetKey(
        makeStatus({ resolvedTarget: 'custom', endpoint: 'tcp://10.0.0.5:2375' })
      )
    ).toBe('custom:tcp://10.0.0.5:2375')
  })
})

describe('getTargetUpdateVersion & shouldShowEngineUpdateBadge', () => {
  it('shows badge only when an update is available, recent, and not dismissed', () => {
    const info = makeCheckResult()
    expect(getTargetUpdateVersion(info)).toBe('28.1.0')
    expect(shouldShowEngineUpdateBadge(info)).toBe(true)

    expect(shouldShowEngineUpdateBadge(makeCheckResult({ updateAvailable: false }))).toBe(false)
    expect(shouldShowEngineUpdateBadge(makeCheckResult({ isRecentRelease: false }))).toBe(false)
    expect(
      shouldShowEngineUpdateBadge(
        makeCheckResult({ latestVersion: undefined, repoCandidateVersion: undefined })
      )
    ).toBe(false)

    expect(shouldShowEngineUpdateBadge(info, { 'wsl:Ubuntu': '28.1.0' })).toBe(false)
    expect(shouldShowEngineUpdateBadge(info, { 'wsl:Ubuntu': '28.0.5' })).toBe(true)
    expect(shouldShowEngineUpdateBadge(info, { 'wsl:Debian': '28.1.0' })).toBe(true)

    const repoOnly = makeCheckResult({
      latestVersion: undefined,
      repoCandidateVersion: '5:27.5.2-1~ubuntu.24.04~noble'
    })
    expect(getTargetUpdateVersion(repoOnly)).toBe('5:27.5.2-1~ubuntu.24.04~noble')
    expect(shouldShowEngineUpdateBadge(repoOnly)).toBe(true)
  })
})

describe('canAutoUpdateEngine', () => {
  it('enforces safe conditions for unattended upgrades', () => {
    const safeMinor = makeCheckResult({
      severity: 'minor',
      capability: 'automatic',
      runningContainers: 0,
      liveRestoreEnabled: false
    })

    expect(canAutoUpdateEngine(safeMinor, false)).toBe(false)
    expect(canAutoUpdateEngine(safeMinor, true)).toBe(true)
    expect(canAutoUpdateEngine(safeMinor, true, { 'wsl:Ubuntu': '28.1.0' })).toBe(false)

    expect(
      canAutoUpdateEngine(makeCheckResult({ severity: 'major', runningContainers: 0 }), true)
    ).toBe(false)

    expect(
      canAutoUpdateEngine(makeCheckResult({ capability: 'terminal-assisted' }), true)
    ).toBe(false)
    expect(
      canAutoUpdateEngine(makeCheckResult({ capability: 'manual-only' }), true)
    ).toBe(false)
    expect(
      canAutoUpdateEngine(makeCheckResult({ capability: 'managed-externally' }), true)
    ).toBe(false)

    expect(
      canAutoUpdateEngine(
        makeCheckResult({ runningContainers: 2, liveRestoreEnabled: false }),
        true
      )
    ).toBe(false)

    expect(
      canAutoUpdateEngine(
        makeCheckResult({ severity: 'patch', runningContainers: 2, liveRestoreEnabled: true }),
        true
      )
    ).toBe(true)
  })
})

describe('isEngineUpdateBusy & label formatters', () => {
  it('classifies active vs terminal stages accurately', () => {
    for (const active of [
      'preflight',
      'refreshing-repos',
      'migrating-repo',
      'upgrading',
      'restarting',
      'reconnecting',
      'verifying'
    ] as const) {
      expect(isEngineUpdateBusy(active)).toBe(true)
    }

    for (const inactive of ['idle', 'completed', 'failed', 'cancelled'] as const) {
      expect(isEngineUpdateBusy(inactive)).toBe(false)
    }
  })

  it('formats package managers, flavors, capabilities, and stages', () => {
    expect(formatPackageManagerLabel('apt')).toBe('APT')
    expect(formatPackageManagerLabel('docker-desktop')).toBe('Docker Desktop')
    expect(formatPackageFlavorLabel('docker-ce')).toBe('Official Docker CE')
    expect(formatPackageFlavorLabel('docker-io')).toBe('Distro docker.io')
    expect(formatCapabilityLabel('automatic')).toBe('One-click in-app upgrade')
    expect(formatCapabilityLabel('terminal-assisted')).toBe('Host Terminal assisted')
    expect(formatUpdateStageLabel('migrating-repo')).toBe('Configuring Docker CE Repo')
    expect(formatUpdateStageLabel('completed')).toBe('Completed')
  })
})
