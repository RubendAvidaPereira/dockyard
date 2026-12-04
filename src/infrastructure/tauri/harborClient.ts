import { invoke } from '@tauri-apps/api/core'
import { TAURI_EVENTS } from './events'
import { subscribe } from './subscribe'
import type {
  AppSettingsPatch,
  ContainerStatsPoint,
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
  PullProgressEvent,
  RunContainerRequest,
  SaveDaemonConfigRequest,
  StackDownOptions,
  StackOpStatusEvent,
  StackOutputChunk,
  StackUpOptions,
  UpdateProgressEvent,
  UpdateStackRequest,
  VolumeExecStartOptions
} from '@/domain/types'

export function createTauriHarborApi(): HarborApi {
  return {
    // Engine & WSL
    getEngineStatus: () => invoke('engine_status'),
    getSystemInfo: () => invoke('engine_info'),
    getDiskUsage: () => invoke('engine_df'),
    getEngineStatsSnapshot: () => invoke('engine_stats_snapshot'),
    switchEngine: (config: DockerConnectionConfig) => invoke('engine_switch', { config }),
    listWslDistros: () => invoke('engine_wsl_distros'),
    listSshConfigHosts: () => invoke('engine_ssh_config_hosts'),
    testSshTarget: (req) => invoke('engine_ssh_test', { req }),
    setSshTargetPassword: (targetId: string, password: string, remember: boolean) =>
      invoke('engine_ssh_set_password', { targetId, password, remember }),
    clearSshTargetPassword: (targetId: string) =>
      invoke('engine_ssh_clear_password', { targetId }),
    getDaemonConfig: (wslDistro?: string) =>
      invoke('engine_daemon_config_get', { wslDistro: wslDistro ?? null }),
    saveDaemonConfig: (req: SaveDaemonConfigRequest) => invoke('engine_daemon_config_save', { req }),
    restartDaemon: (wslDistro?: string) =>
      invoke('engine_daemon_restart', { wslDistro: wslDistro ?? null }),
    onDockerEvent: (cb) => subscribe<DockerEventMessage>(TAURI_EVENTS.ENGINE_EVENT, cb),
    onEngineStatusChanged: (cb) =>
      subscribe<DockerEngineStatus>(TAURI_EVENTS.ENGINE_STATUS_CHANGED, cb),
    checkEngineUpdate: (refreshRepo?: boolean) =>
      invoke('engine_update_check', { refreshRepo: refreshRepo ?? false }),
    startEngineUpdate: (req: EngineUpdateStartRequest) => invoke('engine_update_start', { req }),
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
    startContainer: (id: string) => invoke('containers_start', { id }),
    stopContainer: (id: string) => invoke('containers_stop', { id }),
    restartContainer: (id: string) => invoke('containers_restart', { id }),
    pauseContainer: (id: string) => invoke('containers_pause', { id }),
    unpauseContainer: (id: string) => invoke('containers_unpause', { id }),
    removeContainer: (id: string, force?: boolean) =>
      invoke('containers_remove', { id, force: force ?? null }),
    createAndStartContainer: (req: RunContainerRequest) =>
      invoke('containers_create_and_start', { req }),
    listContainerFiles: (id: string, dirPath?: string) =>
      invoke('containers_files_list', { id, dirPath: dirPath ?? null }),
    readContainerFile: (id: string, filePath: string, opts) =>
      invoke('containers_file_read', { id, filePath, opts: opts ?? null }),
    writeContainerFile: (id: string, req: FsWriteFileRequest) =>
      invoke('containers_file_write', { id, req }),
    deleteContainerFile: (id: string, targetPath: string) =>
      invoke('containers_file_delete', { id, targetPath }),
    mkdirContainer: (id: string, dirPath: string) =>
      invoke('containers_file_mkdir', { id, dirPath }),
    renameContainerFile: (id: string, oldPath: string, newPath: string) =>
      invoke('containers_file_rename', { id, oldPath, newPath }),
    exportContainerPath: (id: string, containerPath: string, hostDestPath: string) =>
      invoke('containers_file_export', { id, containerPath, hostDestPath }),
    importHostPathToContainer: (id: string, hostSrcPath: string, containerDestDir: string) =>
      invoke('containers_file_import', { id, hostSrcPath, containerDestDir }),
    getContainerChanges: (id: string) => invoke('containers_changes', { id }),
    getContainerTop: (id: string, psArgs?: string) =>
      invoke('containers_top', { id, psArgs: psArgs ?? null }),
    getContainerMounts: (id: string) => invoke('containers_mounts', { id }),
    getContainerHealth: (id: string) => invoke('containers_health', { id }),
    renameContainer: (id: string, name: string) => invoke('containers_rename', { id, name }),
    pruneContainers: () => invoke('containers_prune'),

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
    tagImage: (id: string, repo: string, tag?: string) =>
      invoke('images_tag', { id, repo, tag: tag ?? null }),
    pullImage: (imageRef: string, pullId: string) => invoke('images_pull', { imageRef, pullId }),
    onPullProgress: (cb) => subscribe<PullProgressEvent>(TAURI_EVENTS.IMAGES_PULL_PROGRESS, cb),
    removeImage: (id: string, force?: boolean) =>
      invoke('images_remove', { id, force: force ?? null }),
    pruneImages: () => invoke('images_prune'),

    // Volumes
    listVolumes: () => invoke('volumes_list'),
    createVolume: (req: CreateVolumeRequest) => invoke('volumes_create', { req }),
    inspectVolume: (name: string) => invoke('volumes_inspect', { name }),
    getVolumeDetail: (name: string) => invoke('volumes_detail', { name }),
    getVolumeContainers: (name: string) => invoke('volumes_containers', { name }),
    listVolumeFiles: (name: string, subPath?: string) =>
      invoke('volumes_files_list', { name, subPath: subPath ?? null }),
    readVolumeFile: (name: string, subPath: string, opts) =>
      invoke('volumes_file_read', { name, subPath, opts: opts ?? null }),
    writeVolumeFile: (name: string, req: FsWriteFileRequest) =>
      invoke('volumes_file_write', { name, req }),
    deleteVolumeFile: (name: string, subPath: string) =>
      invoke('volumes_file_delete', { name, subPath }),
    mkdirVolume: (name: string, subPath: string) => invoke('volumes_file_mkdir', { name, subPath }),
    renameVolumeFile: (name: string, oldSubPath: string, newSubPath: string) =>
      invoke('volumes_file_rename', { name, oldSubPath, newSubPath }),
    exportVolumeFile: (name: string, subPath: string, hostDestPath: string) =>
      invoke('volumes_file_export', { name, subPath, hostDestPath }),
    importHostToVolume: (name: string, hostSrcPath: string, targetSubDir: string) =>
      invoke('volumes_file_import', { name, hostSrcPath, targetSubDir }),
    execInVolume: (name: string, cmd: string | string[], opts) =>
      invoke('volumes_exec_run', {
        name,
        cmd: Array.isArray(cmd) ? cmd : [cmd],
        isStringCmd: !Array.isArray(cmd),
        opts: opts ?? null
      }),
    startVolumeExec: (opts: VolumeExecStartOptions) => invoke('volumes_exec_start', { opts }),
    exportVolumeArchive: (name: string, hostDestPath: string, subpath?: string) =>
      invoke('volumes_export_archive', { name, hostDestPath, subpath: subpath ?? null }),
    importVolumeArchive: (name: string, hostSrcPath: string, targetSubpath?: string) =>
      invoke('volumes_import_archive', { name, hostSrcPath, targetSubpath: targetSubpath ?? null }),
    cloneVolume: (sourceName: string, targetName: string) =>
      invoke('volumes_clone', { sourceName, targetName }),
    removeVolume: (name: string, force?: boolean) =>
      invoke('volumes_remove', { name, force: force ?? null }),
    pruneVolumes: () => invoke('volumes_prune'),

    // Networks
    listNetworks: () => invoke('networks_list'),
    createNetwork: (req: CreateNetworkRequest) => invoke('networks_create', { req }),
    inspectNetwork: (id: string) => invoke('networks_inspect', { id }),
    connectNetwork: (networkId: string, containerId: string, opts) =>
      invoke('networks_connect', { networkId, containerId, opts: opts ?? null }),
    disconnectNetwork: (networkId: string, containerId: string, force?: boolean) =>
      invoke('networks_disconnect', { networkId, containerId, force: force ?? null }),
    removeNetwork: (id: string) => invoke('networks_remove', { id }),
    pruneNetworks: () => invoke('networks_prune'),

    // Stacks
    listStacks: () => invoke('stacks_list'),
    getStackFiles: (id: string) => invoke('stacks_get_files', { id }),
    createStack: (req: CreateStackRequest) => invoke('stacks_create', { req }),
    updateStack: (id: string, req: UpdateStackRequest) => invoke('stacks_update', { id, req }),
    deleteStack: (req: DeleteStackRequest) => invoke('stacks_delete', { req }),
    upStack: (id: string, opts?: StackUpOptions) => invoke('stacks_up', { id, opts: opts ?? null }),
    downStack: (id: string, opts?: StackDownOptions) =>
      invoke('stacks_down', { id, opts: opts ?? null }),
    startStack: (id: string) => invoke('stacks_start', { id }),
    stopStack: (id: string) => invoke('stacks_stop', { id }),
    restartStack: (id: string) => invoke('stacks_restart', { id }),
    pullStack: (id: string) => invoke('stacks_pull', { id }),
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
    installUpdate: () => invoke('updater_install'),
    onUpdateProgress: (cb) => subscribe<UpdateProgressEvent>(TAURI_EVENTS.UPDATER_PROGRESS, cb),

    // External CLI & Host Explorer
    openExternalTerminal: (req: ExternalTerminalRequest) =>
      invoke('cli_open_external_terminal', { req }),
    getCliCommand: (req: ExternalTerminalRequest) => invoke('cli_get_command', { req }),
    revealHostPath: (hostPath: string) => invoke('host_reveal_path', { hostPath }),
    pickUploadFile: (allowDirectory?: boolean) =>
      invoke('host_pick_upload_file', { allowDirectory: allowDirectory ?? false }),
    pickSavePath: (defaultName: string) => invoke('host_pick_save_path', { defaultName }),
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
