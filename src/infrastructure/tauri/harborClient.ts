import { invoke } from '@tauri-apps/api/core'
import { queryClient } from '@/app/queryClient'
import { useAppStore } from '@/app/store/appStore'
import { formatBytes } from '@/utils/format'
import { TAURI_EVENTS } from './events'
import { subscribe } from './subscribe'
import type {
  AppSettingsPatch,
  ContainerStatsPoint,
  ContainerSummary,
  CreateNetworkRequest,
  CreateStackRequest,
  CreateVolumeRequest,
  DeleteStackRequest,
  DockerConnectionConfig,
  DockerEngineStatus,
  DockerEventMessage,
  EngineUpdateCheckResult,
  EngineUpdateOutputChunk,
  EngineUpdateRuntimeSnapshot,
  EngineUpdateStage,
  EngineUpdateStartRequest,
  EngineUpdateStatusEvent,
  ExecStartOptions,
  ExternalHostTerminalRequest,
  ExternalTerminalRequest,
  FsWriteFileRequest,
  HarborApi,
  HostTerminalStartOptions,
  LogChunk,
  LogSearchRequest,
  McpApprovalRequest,
  McpApprovalResolution,
  MultiLogBatchEvent,
  MultiLogStartRequest,
  MultiLogUpdateRequest,
  PruneResult,
  PullProgressEvent,
  RunContainerRequest,
  SaveDaemonConfigRequest,
  StackDownOptions,
  StackOpStatusEvent,
  StackOutputChunk,
  StackSummary,
  StackUpOptions,
  UpdateCheckResult,
  UpdateProgressEvent,
  UpdateStackRequest,
  VolumeExecStartOptions
} from '@/domain/types'

const ENGINE_UPDATE_STAGE_PROGRESS: Partial<Record<EngineUpdateStage, { progress: number; label: string }>> = {
  preflight: { progress: 12, label: 'Engine upgrade: pre-flight checks...' },
  'refreshing-repos': { progress: 28, label: 'Engine upgrade: refreshing packages...' },
  'migrating-repo': { progress: 45, label: 'Engine upgrade: configuring Docker CE repo...' },
  upgrading: { progress: 65, label: 'Engine upgrade: installing packages...' },
  restarting: { progress: 80, label: 'Engine upgrade: restarting Docker...' },
  reconnecting: { progress: 90, label: 'Engine upgrade: reconnecting...' },
  verifying: { progress: 95, label: 'Engine upgrade: verifying version...' }
}

function resolveContainerName(id: string): string {
  const containers = queryClient.getQueryData<ContainerSummary[]>(['containers'])
  const match = containers?.find((c) => c.id === id || c.shortId === id)
  return match?.name ?? id.slice(0, 12)
}

function resolveStackName(id: string): string {
  const stacks = queryClient.getQueryData<StackSummary[]>(['stacks'])
  const match = stacks?.find((s) => s.id === id)
  return match?.name ?? id.replace(/^discovered:/, '')
}

export class TaskCancelledError extends Error {
  constructor(message = 'Task cancelled by user') {
    super(message)
    this.name = 'TaskCancelledError'
  }
}

export function isTaskCancelledError(err: unknown): boolean {
  if (err instanceof TaskCancelledError) return true
  if (err instanceof Error) {
    const msg = err.message.toLowerCase()
    return msg.includes('operation cancelled') || msg.includes('cancelled by user')
  }
  return false
}

async function trackCommand<T>(
  opts: {
    id?: string
    runningLabel: string
    completedLabel?: string | ((res: T) => string)
    failedLabel?: string
    onCancel?: (cmdId: string) => Promise<void> | void
  },
  fn: (cmdId: string) => Promise<T>
): Promise<T> {
  const store = useAppStore.getState()
  const cmdId = store.startCommand(opts.runningLabel, opts.id)
  let cancelled = false
  let rejectCancel: ((err: Error) => void) | null = null

  const cancelPromise = new Promise<never>((_resolve, reject) => {
    rejectCancel = reject
  })

  store.registerCommandCancel(cmdId, async () => {
    cancelled = true
    try {
      if (opts.onCancel) {
        await opts.onCancel(cmdId)
      } else {
        await invoke<boolean>('tasks_cancel', { taskId: cmdId }).catch(() => false)
      }
    } finally {
      rejectCancel?.(new TaskCancelledError())
    }
  })

  try {
    const result = await Promise.race([fn(cmdId), cancelPromise])
    const doneLabel =
      typeof opts.completedLabel === 'function'
        ? opts.completedLabel(result)
        : (opts.completedLabel ?? opts.runningLabel.replace(/\.+$/, ''))
    useAppStore.getState().finishCommand(cmdId, { ok: true, label: doneLabel })
    return result
  } catch (err) {
    if (cancelled || isTaskCancelledError(err)) {
      useAppStore.getState().finishCommand(cmdId, {
        cancelled: true,
        label: `Cancelled: ${opts.runningLabel.replace(/\.+$/, '')}`
      })
      throw err instanceof TaskCancelledError ? err : new TaskCancelledError()
    }
    const failLabel = opts.failedLabel ?? `Failed: ${opts.runningLabel.replace(/\.+$/, '')}`
    useAppStore.getState().finishCommand(cmdId, { ok: false, label: failLabel })
    throw err
  } finally {
    useAppStore.getState().unregisterCommandCancel(cmdId)
  }
}

export function createTauriHarborApi(): HarborApi {
  return {
    // Engine & WSL
    getEngineStatus: () => invoke('engine_status'),
    getSystemInfo: () => invoke('engine_info'),
    getDiskUsage: () => invoke('engine_df'),
    getEngineStatsSnapshot: () => invoke('engine_stats_snapshot'),
    switchEngine: (
      config: DockerConnectionConfig,
      opts?: { suppressPassphrasePrompt?: boolean }
    ) =>
      trackCommand(
        {
          runningLabel: 'Switching Docker engine...',
          completedLabel: (next: DockerEngineStatus) =>
            next.connected
              ? `Connected to ${next.targetLabel}`
              : next.sshPassphraseRequired
                ? 'SSH key passphrase required'
                : 'Engine connection failed',
          failedLabel: 'Failed to switch Docker engine'
        },
        async () => {
          const next = await invoke<DockerEngineStatus>('engine_switch', { config })
          if (!opts?.suppressPassphrasePrompt && !next.connected && next.sshPassphraseRequired) {
            useAppStore.getState().openSshPassphrasePrompt({
              mode: 'connect',
              targetId: next.sshTargetId ?? config.sshTargetId,
              targetLabel: next.targetLabel.replace(/\s*\(Offline\)$/, ''),
              url: next.endpoint || config.sshHost || config.customHost || '',
              keyPath: next.sshKeyPath,
              connectionConfig: { ...config, sshPassphrase: undefined },
              error: config.sshPassphrase ? next.error : undefined
            })
          }
          return next
        }
      ),
    listWslDistros: () => invoke('engine_wsl_distros'),
    listSshConfigHosts: () => invoke('engine_ssh_config_hosts'),
    testSshTarget: (req) =>
      trackCommand(
        {
          runningLabel: `Testing SSH target ${req.url}...`,
          completedLabel: (res) =>
            res.ok
              ? 'SSH target verified'
              : res.passphraseRequired
                ? 'SSH key passphrase required'
                : 'SSH connection test failed'
        },
        () => invoke('engine_ssh_test', { req })
      ),
    setSshTargetPassword: (targetId: string, password: string, remember: boolean) =>
      invoke('engine_ssh_set_password', { targetId, password, remember }),
    clearSshTargetPassword: (targetId: string) =>
      invoke('engine_ssh_clear_password', { targetId }),
    setSshTargetPassphrase: (targetId: string, passphrase: string, remember: boolean) =>
      invoke('engine_ssh_set_passphrase', { targetId, passphrase, remember }),
    clearSshTargetPassphrase: (targetId: string) =>
      invoke('engine_ssh_clear_passphrase', { targetId }),
    getDaemonConfig: (wslDistro?: string) =>
      invoke('engine_daemon_config_get', { wslDistro: wslDistro ?? null }),
    saveDaemonConfig: (req: SaveDaemonConfigRequest) =>
      trackCommand(
        {
          runningLabel: req.restart
            ? 'Saving daemon.json & restarting Docker...'
            : 'Saving daemon.json...',
          completedLabel: req.restart ? 'Saved daemon.json & restarted' : 'Saved daemon.json'
        },
        () => invoke('engine_daemon_config_save', { req })
      ),
    restartDaemon: (wslDistro?: string) =>
      trackCommand(
        {
          runningLabel: 'Restarting Docker daemon...',
          completedLabel: 'Docker daemon restarted'
        },
        () => invoke('engine_daemon_restart', { wslDistro: wslDistro ?? null })
      ),
    onDockerEvent: (cb) => subscribe<DockerEventMessage>(TAURI_EVENTS.ENGINE_EVENT, cb),
    onEngineStatusChanged: (cb) =>
      subscribe<DockerEngineStatus>(TAURI_EVENTS.ENGINE_STATUS_CHANGED, cb),
    checkEngineUpdate: (refreshRepo?: boolean) =>
      refreshRepo
        ? trackCommand(
            {
              runningLabel: 'Checking Docker Engine updates...',
              completedLabel: 'Engine update check complete'
            },
            () => invoke('engine_update_check', { refreshRepo: true })
          )
        : invoke('engine_update_check', { refreshRepo: false }),
    startEngineUpdate: async (req: EngineUpdateStartRequest) => {
      const store = useAppStore.getState()
      const cmdId = store.startCommand('Preparing Docker Engine upgrade...')
      let targetOpId: string | null = null
      let settled = false
      let unsub: (() => void) | null = null

      const finalize = (ok: boolean, label: string): void => {
        if (settled) return
        settled = true
        unsub?.()
        unsub = null
        useAppStore.getState().finishCommand(cmdId, { ok, label })
      }

      try {
        unsub = subscribe<EngineUpdateStatusEvent>(TAURI_EVENTS.ENGINE_UPDATE_STATUS, (evt) => {
          if (!targetOpId || evt.opId !== targetOpId) return
          const stageMeta = ENGINE_UPDATE_STAGE_PROGRESS[evt.stage]
          if (stageMeta) {
            useAppStore.getState().updateCommandProgress(cmdId, stageMeta)
          } else if (evt.stage === 'completed') {
            finalize(
              true,
              evt.newVersion
                ? `Docker Engine updated to v${evt.newVersion}`
                : 'Docker Engine updated'
            )
          } else if (evt.stage === 'failed' || evt.stage === 'cancelled') {
            finalize(
              false,
              evt.stage === 'cancelled'
                ? 'Docker Engine update cancelled'
                : 'Docker Engine update failed'
            )
          }
        })
      } catch {
        unsub = null
      }

      try {
        const opId = await invoke<string>('engine_update_start', { req })
        targetOpId = opId
        if (!unsub) {
          finalize(true, 'Docker Engine upgrade started')
        }
        return opId
      } catch (err) {
        finalize(false, 'Docker Engine upgrade failed to start')
        throw err
      }
    },
    getEngineUpdateState: () => invoke('engine_update_state'),
    dismissEngineUpdateVersion: (targetKey: string, version?: string) =>
      invoke('engine_update_dismiss_version', { targetKey, version: version ?? null }),
    onEngineUpdateOutput: (cb) =>
      subscribe<EngineUpdateOutputChunk>(TAURI_EVENTS.ENGINE_UPDATE_OUTPUT, cb),
    onEngineUpdateStatus: (cb) =>
      subscribe<EngineUpdateStatusEvent>(TAURI_EVENTS.ENGINE_UPDATE_STATUS, cb),

    // Containers
    listContainers: () => invoke('containers_list'),
    inspectContainer: (id: string) => invoke('containers_inspect', { id }),
    startContainer: (id: string) => {
      const name = resolveContainerName(id)
      return trackCommand(
        { runningLabel: `Starting container ${name}...`, completedLabel: `Started ${name}` },
        () => invoke('containers_start', { id })
      )
    },
    stopContainer: (id: string) => {
      const name = resolveContainerName(id)
      return trackCommand(
        { runningLabel: `Stopping container ${name}...`, completedLabel: `Stopped ${name}` },
        () => invoke('containers_stop', { id })
      )
    },
    restartContainer: (id: string) => {
      const name = resolveContainerName(id)
      return trackCommand(
        { runningLabel: `Restarting container ${name}...`, completedLabel: `Restarted ${name}` },
        () => invoke('containers_restart', { id })
      )
    },
    pauseContainer: (id: string) => {
      const name = resolveContainerName(id)
      return trackCommand(
        { runningLabel: `Pausing container ${name}...`, completedLabel: `Paused ${name}` },
        () => invoke('containers_pause', { id })
      )
    },
    unpauseContainer: (id: string) => {
      const name = resolveContainerName(id)
      return trackCommand(
        { runningLabel: `Resuming container ${name}...`, completedLabel: `Resumed ${name}` },
        () => invoke('containers_unpause', { id })
      )
    },
    removeContainer: (id: string, force?: boolean) => {
      const name = resolveContainerName(id)
      return trackCommand(
        { runningLabel: `Removing container ${name}...`, completedLabel: `Removed ${name}` },
        () => invoke('containers_remove', { id, force: force ?? null })
      )
    },
    createAndStartContainer: (req: RunContainerRequest) => {
      const label = req.name?.trim() || req.image
      return trackCommand(
        { runningLabel: `Creating container ${label}...`, completedLabel: `Started ${label}` },
        () => invoke('containers_create_and_start', { req })
      )
    },
    listContainerFiles: (id: string, dirPath?: string) =>
      invoke('containers_files_list', { id, dirPath: dirPath ?? null }),
    readContainerFile: (id: string, filePath: string, opts) =>
      invoke('containers_file_read', { id, filePath, opts: opts ?? null }),
    writeContainerFile: (id: string, req: FsWriteFileRequest) =>
      trackCommand(
        { runningLabel: 'Saving container file...', completedLabel: 'Container file saved' },
        () => invoke('containers_file_write', { id, req })
      ),
    deleteContainerFile: (id: string, targetPath: string) =>
      trackCommand(
        { runningLabel: 'Deleting container path...', completedLabel: 'Container path deleted' },
        () => invoke('containers_file_delete', { id, targetPath })
      ),
    mkdirContainer: (id: string, dirPath: string) =>
      trackCommand(
        { runningLabel: 'Creating container folder...', completedLabel: 'Container folder created' },
        () => invoke('containers_file_mkdir', { id, dirPath })
      ),
    renameContainerFile: (id: string, oldPath: string, newPath: string) =>
      trackCommand(
        { runningLabel: 'Renaming container path...', completedLabel: 'Container path renamed' },
        () => invoke('containers_file_rename', { id, oldPath, newPath })
      ),
    exportContainerPath: (id: string, containerPath: string, hostDestPath: string) =>
      trackCommand(
        { runningLabel: 'Exporting container files...', completedLabel: 'Exported container files' },
        () => invoke('containers_file_export', { id, containerPath, hostDestPath })
      ),
    importHostPathToContainer: (id: string, hostSrcPath: string, containerDestDir: string) =>
      trackCommand(
        {
          runningLabel: 'Importing files to container...',
          completedLabel: 'Imported files to container'
        },
        () => invoke('containers_file_import', { id, hostSrcPath, containerDestDir })
      ),
    getContainerChanges: (id: string) => invoke('containers_changes', { id }),
    getContainerTop: (id: string, psArgs?: string) =>
      invoke('containers_top', { id, psArgs: psArgs ?? null }),
    getContainerMounts: (id: string) => invoke('containers_mounts', { id }),
    getContainerHealth: (id: string) => invoke('containers_health', { id }),
    renameContainer: (id: string, name: string) =>
      trackCommand(
        { runningLabel: `Renaming container to ${name}...`, completedLabel: `Renamed to ${name}` },
        () => invoke('containers_rename', { id, name })
      ),
    pruneContainers: () =>
      trackCommand<PruneResult>(
        {
          runningLabel: 'Pruning stopped containers...',
          completedLabel: (res) =>
            `Pruned ${res.deletedCount} stopped container(s) (${formatBytes(res.spaceReclaimed)} reclaimed)`
        },
        async () => {
          const res = await invoke<PruneResult>('containers_prune')
          void queryClient.invalidateQueries({ queryKey: ['engine', 'df'] })
          return res
        }
      ),

    // Logs
    startLogs: (containerId: string, tail?: number, timestamps?: boolean) =>
      invoke('logs_start', {
        containerId,
        tail: tail ?? null,
        timestamps: timestamps ?? null
      }),
    stopLogs: (streamId: string) => invoke('logs_stop', { streamId }),
    onLogData: (cb) => subscribe<LogChunk>(TAURI_EVENTS.LOGS_DATA, cb),
    onLogEnd: (cb) =>
      subscribe<{ streamId: string; error?: string }>(TAURI_EVENTS.LOGS_END, cb),
    startMultiLogs: (req: MultiLogStartRequest) => invoke('logs_multi_start', { req }),
    updateMultiLogs: (req: MultiLogUpdateRequest) => invoke('logs_multi_update', { req }),
    stopMultiLogs: (sessionId: string) => invoke('logs_multi_stop', { sessionId }),
    onMultiLogBatch: (cb) => subscribe<MultiLogBatchEvent>(TAURI_EVENTS.LOGS_MULTI_BATCH, cb),
    searchLogs: (req: LogSearchRequest) => invoke('logs_search', { req }),
    getLogsSummary: (req) => invoke('logs_summary', { req }),

    // Stats
    startStats: (containerId: string) => invoke('stats_start', { containerId }),
    stopStats: (streamId: string) => invoke('stats_stop', { streamId }),
    onStatsData: (cb) =>
      subscribe<{ streamId: string; stats: ContainerStatsPoint }>(TAURI_EVENTS.STATS_DATA, cb),

    // Exec PTY
    startExec: (containerIdOrOpts: string | ExecStartOptions, cols?: number, rows?: number) => {
      const opts: ExecStartOptions =
        typeof containerIdOrOpts === 'string'
          ? { containerId: containerIdOrOpts, cols, rows }
          : containerIdOrOpts
      return invoke('exec_start', { opts })
    },
    sendExecInput: (sessionId: string, data: string) => {
      void invoke('exec_input', { sessionId, data })
    },
    resizeExec: (sessionId: string, cols: number, rows: number) => {
      void invoke('exec_resize', { sessionId, cols, rows })
    },
    stopExec: (sessionId: string) => invoke('exec_stop', { sessionId }),
    onExecData: (cb) => subscribe<{ sessionId: string; data: string }>(TAURI_EVENTS.EXEC_DATA, cb),
    onExecExit: (cb) =>
      subscribe<{ sessionId: string; error?: string }>(TAURI_EVENTS.EXEC_EXIT, cb),

    // Images
    listImages: () => invoke('images_list'),
    inspectImage: (id: string) => invoke('images_inspect', { id }),
    getImageHistory: (id: string) => invoke('images_history', { id }),
    tagImage: (id: string, repo: string, tag?: string) => {
      const fullTag = `${repo}:${tag || 'latest'}`
      return trackCommand(
        { runningLabel: `Tagging image ${fullTag}...`, completedLabel: `Tagged ${fullTag}` },
        () => invoke('images_tag', { id, repo, tag: tag ?? null })
      )
    },
    pullImage: (imageRef: string, pullId: string) =>
      trackCommand(
        {
          id: pullId,
          runningLabel: `Pulling ${imageRef}...`,
          completedLabel: `Pulled ${imageRef}`,
          failedLabel: `Failed to pull ${imageRef}`
        },
        async (cmdId) => {
          const layers = new Map<string, { current: number; total: number }>()
          let unsub: (() => void) | null = null
          try {
            unsub = subscribe<PullProgressEvent>(TAURI_EVENTS.IMAGES_PULL_PROGRESS, (evt) => {
              if (evt.pullId !== pullId || !evt.id) return
              if (evt.total && evt.total > 0) {
                layers.set(evt.id, { current: evt.current ?? 0, total: evt.total })
                let totalBytes = 0
                let currentBytes = 0
                for (const layer of layers.values()) {
                  totalBytes += layer.total
                  currentBytes += Math.min(layer.current, layer.total)
                }
                if (totalBytes > 0) {
                  const pct = Math.min(99, Math.max(1, Math.round((currentBytes / totalBytes) * 100)))
                  useAppStore.getState().updateCommandProgress(cmdId, {
                    progress: pct,
                    label: `Pulling ${imageRef} (${pct}%)...`
                  })
                }
              }
            })
          } catch {
            unsub = null
          }

          try {
            await invoke('images_pull', { imageRef, pullId })
          } finally {
            unsub?.()
          }
        }
      ),
    onPullProgress: (cb) => subscribe<PullProgressEvent>(TAURI_EVENTS.IMAGES_PULL_PROGRESS, cb),
    removeImage: (id: string, force?: boolean) =>
      trackCommand(
        {
          runningLabel: `Removing image ${id.replace(/^sha256:/, '').slice(0, 12)}...`,
          completedLabel: 'Image removed'
        },
        () => invoke('images_remove', { id, force: force ?? null })
      ),
    pruneImages: () =>
      trackCommand<PruneResult>(
        {
          runningLabel: 'Pruning unused images...',
          completedLabel: (res) =>
            `Unused images pruned (${formatBytes(res.spaceReclaimed)} reclaimed)`
        },
        async () => {
          const res = await invoke<PruneResult>('images_prune')
          void queryClient.invalidateQueries({ queryKey: ['engine', 'df'] })
          return res
        }
      ),

    // Volumes
    listVolumes: () => invoke('volumes_list'),
    createVolume: (req: CreateVolumeRequest) =>
      trackCommand(
        {
          runningLabel: `Creating volume ${req.name}...`,
          completedLabel: `Created volume ${req.name}`
        },
        () => invoke('volumes_create', { req })
      ),
    inspectVolume: (name: string) => invoke('volumes_inspect', { name }),
    getVolumeDetail: (name: string) => invoke('volumes_detail', { name }),
    getVolumeContainers: (name: string) => invoke('volumes_containers', { name }),
    listVolumeFiles: (name: string, subPath?: string) =>
      invoke('volumes_files_list', { name, subPath: subPath ?? null }),
    readVolumeFile: (name: string, subPath: string, opts) =>
      invoke('volumes_file_read', { name, subPath, opts: opts ?? null }),
    writeVolumeFile: (name: string, req: FsWriteFileRequest) =>
      trackCommand(
        { runningLabel: `Saving file in ${name}...`, completedLabel: 'Volume file saved' },
        () => invoke('volumes_file_write', { name, req })
      ),
    deleteVolumeFile: (name: string, subPath: string) =>
      trackCommand(
        { runningLabel: `Deleting path in ${name}...`, completedLabel: 'Volume path deleted' },
        () => invoke('volumes_file_delete', { name, subPath })
      ),
    mkdirVolume: (name: string, subPath: string) =>
      trackCommand(
        { runningLabel: `Creating folder in ${name}...`, completedLabel: 'Volume folder created' },
        () => invoke('volumes_file_mkdir', { name, subPath })
      ),
    renameVolumeFile: (name: string, oldSubPath: string, newSubPath: string) =>
      trackCommand(
        { runningLabel: `Renaming path in ${name}...`, completedLabel: 'Volume path renamed' },
        () => invoke('volumes_file_rename', { name, oldSubPath, newSubPath })
      ),
    exportVolumeFile: (name: string, subPath: string, hostDestPath: string) =>
      trackCommand(
        { runningLabel: `Exporting file from ${name}...`, completedLabel: 'Exported volume file' },
        () => invoke('volumes_file_export', { name, subPath, hostDestPath })
      ),
    importHostToVolume: (name: string, hostSrcPath: string, targetSubDir: string) =>
      trackCommand(
        { runningLabel: `Importing files to ${name}...`, completedLabel: 'Imported files to volume' },
        () => invoke('volumes_file_import', { name, hostSrcPath, targetSubDir })
      ),
    execInVolume: (name: string, cmd: string | string[], opts) =>
      invoke('volumes_exec_run', {
        name,
        cmd: Array.isArray(cmd) ? cmd : [cmd],
        isStringCmd: !Array.isArray(cmd),
        opts: opts ?? null
      }),
    startVolumeExec: (opts: VolumeExecStartOptions) => invoke('volumes_exec_start', { opts }),
    exportVolumeArchive: (name: string, hostDestPath: string, subpath?: string) =>
      trackCommand(
        {
          runningLabel: `Exporting archive for ${name}...`,
          completedLabel: `Exported ${name} archive`
        },
        () => invoke('volumes_export_archive', { name, hostDestPath, subpath: subpath ?? null })
      ),
    importVolumeArchive: (name: string, hostSrcPath: string, targetSubpath?: string) =>
      trackCommand(
        {
          runningLabel: `Importing archive into ${name}...`,
          completedLabel: `Imported archive into ${name}`
        },
        () => invoke('volumes_import_archive', { name, hostSrcPath, targetSubpath: targetSubpath ?? null })
      ),
    cloneVolume: (sourceName: string, targetName: string) =>
      trackCommand(
        {
          runningLabel: `Cloning volume ${sourceName} → ${targetName}...`,
          completedLabel: `Cloned volume to ${targetName}`
        },
        () => invoke('volumes_clone', { sourceName, targetName })
      ),
    removeVolume: (name: string, force?: boolean) =>
      trackCommand(
        {
          runningLabel: `Removing volume ${name}...`,
          completedLabel: `Removed volume ${name}`
        },
        () => invoke('volumes_remove', { name, force: force ?? null })
      ),
    pruneVolumes: () =>
      trackCommand<PruneResult>(
        {
          runningLabel: 'Pruning unused volumes...',
          completedLabel: (res) =>
            `Pruned ${res.deletedCount} unused volume(s) (${formatBytes(res.spaceReclaimed)} reclaimed)`
        },
        async () => {
          const res = await invoke<PruneResult>('volumes_prune')
          void queryClient.invalidateQueries({ queryKey: ['engine', 'df'] })
          return res
        }
      ),

    // Networks
    listNetworks: () => invoke('networks_list'),
    createNetwork: (req: CreateNetworkRequest) =>
      trackCommand(
        {
          runningLabel: `Creating network ${req.name}...`,
          completedLabel: `Created network ${req.name}`
        },
        () => invoke('networks_create', { req })
      ),
    inspectNetwork: (id: string) => invoke('networks_inspect', { id }),
    connectNetwork: (networkId: string, containerId: string, opts) =>
      trackCommand(
        {
          runningLabel: 'Connecting container to network...',
          completedLabel: 'Container connected to network'
        },
        () => invoke('networks_connect', { networkId, containerId, opts: opts ?? null })
      ),
    disconnectNetwork: (networkId: string, containerId: string, force?: boolean) =>
      trackCommand(
        {
          runningLabel: 'Disconnecting container from network...',
          completedLabel: 'Container disconnected from network'
        },
        () =>
          invoke('networks_disconnect', { networkId, containerId, force: force ?? null })
      ),
    removeNetwork: (id: string) =>
      trackCommand(
        { runningLabel: 'Removing network...', completedLabel: 'Network removed' },
        () => invoke('networks_remove', { id })
      ),
    pruneNetworks: () =>
      trackCommand<PruneResult>(
        {
          runningLabel: 'Pruning unused networks...',
          completedLabel: (res) => `Pruned ${res.deletedCount} unused network(s)`
        },
        () => invoke<PruneResult>('networks_prune')
      ),

    // Stacks
    listStacks: () => invoke('stacks_list'),
    getStackFiles: (id: string) => invoke('stacks_get_files', { id }),
    createStack: (req: CreateStackRequest) =>
      trackCommand(
        {
          runningLabel: req.launchNow
            ? `Creating & launching stack ${req.name}...`
            : `Saving stack ${req.name}...`,
          completedLabel: req.launchNow ? `Launched stack ${req.name}` : `Saved stack ${req.name}`
        },
        () => invoke('stacks_create', { req })
      ),
    updateStack: (id: string, req: UpdateStackRequest) => {
      const name = resolveStackName(id)
      return trackCommand(
        {
          runningLabel: req.redeploy ? `Redeploying stack ${name}...` : `Updating stack ${name}...`,
          completedLabel: req.redeploy ? `Redeployed stack ${name}` : `Updated stack ${name}`
        },
        () => invoke('stacks_update', { id, req })
      )
    },
    deleteStack: (req: DeleteStackRequest) => {
      const name = resolveStackName(req.id)
      return trackCommand(
        { runningLabel: `Deleting stack ${name}...`, completedLabel: 'Stack deleted' },
        () => invoke('stacks_delete', { req })
      )
    },
    upStack: (id: string, opts?: StackUpOptions) => {
      const name = resolveStackName(id)
      return trackCommand(
        { runningLabel: `Deploying stack ${name}...`, completedLabel: `Deployed stack ${name}` },
        (cmdId) => invoke('stacks_up', { id, opts: opts ?? null, taskId: cmdId })
      )
    },
    downStack: (id: string, opts?: StackDownOptions) => {
      const name = resolveStackName(id)
      return trackCommand(
        { runningLabel: `Stopping stack ${name}...`, completedLabel: `Stopped stack ${name}` },
        (cmdId) => invoke('stacks_down', { id, opts: opts ?? null, taskId: cmdId })
      )
    },
    startStack: (id: string) => {
      const name = resolveStackName(id)
      return trackCommand(
        { runningLabel: `Starting stack ${name}...`, completedLabel: `Started stack ${name}` },
        (cmdId) => invoke('stacks_start', { id, taskId: cmdId })
      )
    },
    stopStack: (id: string) => {
      const name = resolveStackName(id)
      return trackCommand(
        { runningLabel: `Stopping stack ${name}...`, completedLabel: `Stopped stack ${name}` },
        (cmdId) => invoke('stacks_stop', { id, taskId: cmdId })
      )
    },
    restartStack: (id: string) => {
      const name = resolveStackName(id)
      return trackCommand(
        { runningLabel: `Restarting stack ${name}...`, completedLabel: `Restarted stack ${name}` },
        (cmdId) => invoke('stacks_restart', { id, taskId: cmdId })
      )
    },
    pullStack: (id: string) => {
      const name = resolveStackName(id)
      return trackCommand(
        {
          runningLabel: `Pulling images for stack ${name}...`,
          completedLabel: `Pulled images for ${name}`
        },
        (cmdId) => invoke('stacks_pull', { id, taskId: cmdId })
      )
    },
    cancelStackOp: (id: string) => invoke<boolean>('stacks_cancel_op', { id }),
    cancelTask: (taskId: string) => invoke<boolean>('tasks_cancel', { taskId }),
    getStackOutput: (id: string) => invoke('stacks_get_output', { id }),
    pickStackFile: (kind?: 'compose' | 'env') =>
      invoke('stacks_pick_file', { kind: kind ?? 'compose' }),
    onStackOutput: (cb) => subscribe<StackOutputChunk>(TAURI_EVENTS.STACKS_OUTPUT, cb),
    onStackOpStatus: (cb) => subscribe<StackOpStatusEvent>(TAURI_EVENTS.STACKS_OP_STATUS, cb),

    // Settings & Window
    getPlatformInfo: () => invoke('system_platform_info'),
    getSettings: () => invoke('settings_get'),
    updateSettings: (partial: AppSettingsPatch) => invoke('settings_update', { partial }),
    getMcpStatus: () => invoke('mcp_status'),
    generateMcpToken: () => invoke('mcp_generate_token'),
    listMcpApprovals: () => invoke('mcp_approvals_list'),
    respondMcpApproval: (id: string, approved: boolean, reason?: string) =>
      invoke('mcp_approval_respond', { id, approved, reason: reason ?? null }),
    onMcpApprovalRequested: (cb) =>
      subscribe<McpApprovalRequest>(TAURI_EVENTS.MCP_APPROVAL_REQUESTED, cb),
    onMcpApprovalResolved: (cb) =>
      subscribe<McpApprovalResolution>(TAURI_EVENTS.MCP_APPROVAL_RESOLVED, cb),
    notifyThemeChanged: (resolvedTheme: 'dark' | 'light') => {
      void invoke('window_theme_changed', { resolvedTheme })
    },
    openExternal: (url: string) => invoke('window_open_external', { url }),

    // Updater
    checkForUpdates: () => invoke('updater_check'),
    installUpdate: () =>
      trackCommand(
        {
          runningLabel: 'Downloading Dockyard update...',
          completedLabel: 'Update installed',
          failedLabel: 'Update installation failed'
        },
        async (cmdId) => {
          let unsub: (() => void) | null = null
          try {
            unsub = subscribe<UpdateProgressEvent>(TAURI_EVENTS.UPDATER_PROGRESS, (evt) => {
              useAppStore.getState().updateCommandProgress(cmdId, {
                progress: evt.percent,
                label:
                  evt.stage === 'installing' || evt.stage === 'restarting'
                    ? 'Installing Dockyard update...'
                    : 'Downloading Dockyard update...'
              })
            })
          } catch {
            unsub = null
          }

          try {
            await invoke('updater_install')
          } finally {
            unsub?.()
          }
        }
      ),
    onUpdateProgress: (cb) => subscribe<UpdateProgressEvent>(TAURI_EVENTS.UPDATER_PROGRESS, cb),
    onUpdateCheckResult: (cb) =>
      subscribe<UpdateCheckResult>(TAURI_EVENTS.UPDATER_CHECK_RESULT, cb),

    // External CLI & Host Explorer
    openExternalTerminal: (req: ExternalTerminalRequest) =>
      invoke('cli_open_external_terminal', { req }),
    getCliCommand: (req: ExternalTerminalRequest) => invoke('cli_get_command', { req }),
    revealHostPath: (hostPath: string) => invoke('host_reveal_path', { hostPath }),
    pickUploadFile: (allowDirectory?: boolean) =>
      invoke('host_pick_upload_file', { allowDirectory: allowDirectory ?? false }),
    pickSavePath: (defaultName: string) => invoke('host_pick_save_path', { defaultName }),
    saveTextFile: (hostDestPath: string, content: string) =>
      invoke('host_save_text_file', { hostDestPath, content }),
    pickSshKeyFile: () => invoke('host_pick_ssh_key_file'),

    // Host PC CLI
    listHostShellProfiles: () => invoke('host_terminal_profiles'),
    startHostTerminal: (opts: HostTerminalStartOptions) => invoke('host_terminal_start', { opts }),
    sendHostTerminalInput: (sessionId: string, data: string) => {
      void invoke('host_terminal_input', { sessionId, data })
    },
    resizeHostTerminal: (sessionId: string, cols: number, rows: number) => {
      void invoke('host_terminal_resize', { sessionId, cols, rows })
    },
    stopHostTerminal: (sessionId: string) => invoke('host_terminal_stop', { sessionId }),
    openExternalHostTerminal: (req: ExternalHostTerminalRequest) =>
      invoke('host_terminal_open_external', { req }),
    onHostTerminalData: (cb) =>
      subscribe<{ sessionId: string; data: string }>(TAURI_EVENTS.HOST_TERMINAL_DATA, cb),
    onHostTerminalExit: (cb) =>
      subscribe<{ sessionId: string; exitCode?: number; error?: string }>(
        TAURI_EVENTS.HOST_TERMINAL_EXIT,
        cb
      )
  }
}
