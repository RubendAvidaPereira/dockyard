import type {
  DockerEngineStatus,
  EnginePackageFlavor,
  EnginePackageManager,
  EngineUpdateCheckResult,
  EngineUpdateStage,
  EngineUpgradeCapability
} from './types'

export function buildClientTargetKey(status?: DockerEngineStatus | null): string | null {
  if (!status || !status.connected) {
    return null
  }
  switch (status.resolvedTarget) {
    case 'wsl':
      return `wsl:${status.wslDistro?.trim() || 'default'}`
    case 'unix':
      return `unix:${status.endpoint.trim()}`
    case 'ssh':
      return status.sshTargetId?.trim()
        ? `ssh:${status.sshTargetId.trim()}`
        : `ssh:${status.endpoint.trim()}`
    case 'windows':
      return 'windows'
    case 'custom':
      return `custom:${status.endpoint.trim()}`
    case 'none':
    default:
      return null
  }
}

export function getTargetUpdateVersion(info?: EngineUpdateCheckResult | null): string | null {
  if (!info) return null
  return info.latestVersion ?? info.repoCandidateVersion ?? null
}

export function isEngineUpdateBusy(stage: EngineUpdateStage): boolean {
  return (
    stage === 'preflight' ||
    stage === 'refreshing-repos' ||
    stage === 'migrating-repo' ||
    stage === 'upgrading' ||
    stage === 'restarting' ||
    stage === 'reconnecting' ||
    stage === 'verifying'
  )
}

export function shouldShowEngineUpdateBadge(
  info?: EngineUpdateCheckResult | null,
  dismissedVersions?: Record<string, string>
): boolean {
  if (!info || !info.updateAvailable || !info.isRecentRelease) {
    return false
  }
  const targetVersion = getTargetUpdateVersion(info)
  if (!targetVersion) {
    return false
  }
  return dismissedVersions?.[info.targetKey] !== targetVersion
}

export function canAutoUpdateEngine(
  info?: EngineUpdateCheckResult | null,
  autoUpdateEnabled?: boolean,
  dismissedVersions?: Record<string, string>
): boolean {
  if (!autoUpdateEnabled) return false
  if (!shouldShowEngineUpdateBadge(info, dismissedVersions)) return false
  if (!info || info.capability !== 'automatic') return false
  if (info.severity === 'major') return false
  return info.runningContainers === 0 || info.liveRestoreEnabled
}

export function formatPackageManagerLabel(pm: EnginePackageManager): string {
  switch (pm) {
    case 'apt':
      return 'APT'
    case 'dnf':
      return 'DNF'
    case 'yum':
      return 'YUM'
    case 'pacman':
      return 'Pacman'
    case 'apk':
      return 'APK'
    case 'zypper':
      return 'Zypper'
    case 'snap':
      return 'Snap'
    case 'docker-desktop':
      return 'Docker Desktop'
    case 'windows-service':
      return 'Windows Service'
    case 'static-binary':
      return 'Static Binary'
    case 'unknown':
    default:
      return 'Unknown'
  }
}

export function formatPackageFlavorLabel(flavor: EnginePackageFlavor): string {
  switch (flavor) {
    case 'docker-ce':
      return 'Official Docker CE'
    case 'docker-io':
      return 'Distro docker.io'
    case 'moby-engine':
      return 'Moby Engine'
    case 'rootless':
      return 'Rootless'
    case 'docker-desktop':
      return 'Docker Desktop'
    case 'windows-native':
      return 'Windows Native'
    case 'unknown':
    default:
      return 'Unknown'
  }
}

export function formatCapabilityLabel(cap: EngineUpgradeCapability): string {
  switch (cap) {
    case 'automatic':
      return 'One-click in-app upgrade'
    case 'terminal-assisted':
      return 'Host Terminal assisted'
    case 'managed-externally':
      return 'Managed externally'
    case 'manual-only':
    default:
      return 'Manual upgrade'
  }
}

export function formatUpdateStageLabel(stage: EngineUpdateStage): string {
  switch (stage) {
    case 'idle':
      return 'Idle'
    case 'preflight':
      return 'Pre-flight'
    case 'refreshing-repos':
      return 'Refreshing Repos'
    case 'migrating-repo':
      return 'Configuring Docker CE Repo'
    case 'upgrading':
      return 'Upgrading Packages'
    case 'restarting':
      return 'Restarting Daemon'
    case 'reconnecting':
      return 'Reconnecting'
    case 'verifying':
      return 'Verifying'
    case 'completed':
      return 'Completed'
    case 'failed':
      return 'Failed'
    case 'cancelled':
      return 'Cancelled'
  }
}
