export type ConnectionMode = 'auto' | 'windows' | 'wsl' | 'unix' | 'ssh' | 'custom'

export interface PlatformInfo {
  os: 'windows' | 'linux' | 'macos' | string
  arch: string
  supportsWsl: boolean
  displayServer?: string
}

export type SshAuthMethod = 'key' | 'password'

export interface SshEngineTarget {
  id: string
  name: string
  url: string
  authMethod?: SshAuthMethod
  identityFile?: string
  remoteSocket?: string
  hasSavedPassword?: boolean
  hasSavedPassphrase?: boolean
}

export interface SshConfigHostInfo {
  alias: string
  hostName?: string
  user?: string
  port?: number
  identityFile?: string
}

export interface SshTargetTestRequest {
  url: string
  authMethod?: SshAuthMethod
  identityFile?: string
  remoteSocket?: string
  password?: string
  passphrase?: string
  targetId?: string
}

export interface SshTargetTestResult {
  ok: boolean
  serverVersion?: string
  os?: string
  architecture?: string
  resolvedEndpoint?: string
  error?: string
  hint?: string
  passphraseRequired?: boolean
  keyPath?: string
}

export interface DockerConnectionConfig {
  mode: ConnectionMode
  wslDistro?: string
  customHost?: string
  sshTargetId?: string
  sshHost?: string
  sshAuthMethod?: SshAuthMethod
  sshIdentityFile?: string
  sshRemoteSocket?: string
  sshPassword?: string
  sshPassphrase?: string
}

export interface WslDistroInfo {
  name: string
  hasDockerSocket: boolean
  isDefault?: boolean
  state?: string
  error?: string
}

export interface DockerEngineStatus {
  connected: boolean
  connecting?: boolean
  targetLabel: string
  mode: ConnectionMode
  resolvedTarget: 'windows' | 'wsl' | 'unix' | 'ssh' | 'custom' | 'none'
  wslDistro?: string
  sshTargetId?: string
  endpoint: string
  error?: string
  hint?: string
  sshPassphraseRequired?: boolean
  sshKeyPath?: string
}

export type DaemonConfigTargetKind =
  | 'wsl'
  | 'windows-desktop'
  | 'windows-service'
  | 'unix'
  | 'remote'
  | 'none'

export interface DaemonConfigInfo {
  targetKind: DaemonConfigTargetKind
  targetLabel: string
  wslDistro?: string
  filePath: string
  exists: boolean
  editable: boolean
  canRestart: boolean
  restartHint?: string
  content: string
  parseError?: string
  activeInsecureRegistries: string[]
  error?: string
}

export interface SaveDaemonConfigRequest {
  content: string
  restart?: boolean
  wslDistro?: string
}

export interface SaveDaemonConfigResult {
  saved: boolean
  filePath: string
  restarted: boolean
  reconnected: boolean
  restartMethod?: string
  warning?: string
  error?: string
  engineStatus?: DockerEngineStatus
}

export interface RestartDaemonResult {
  restarted: boolean
  reconnected: boolean
  restartMethod?: string
  warning?: string
  error?: string
  engineStatus?: DockerEngineStatus
}

export type EnginePackageManager =
  | 'apt'
  | 'dnf'
  | 'yum'
  | 'pacman'
  | 'apk'
  | 'zypper'
  | 'snap'
  | 'docker-desktop'
  | 'windows-service'
  | 'static-binary'
  | 'unknown'

export type EnginePackageFlavor =
  | 'docker-ce'
  | 'docker-io'
  | 'moby-engine'
  | 'rootless'
  | 'docker-desktop'
  | 'windows-native'
  | 'unknown'

export type EngineUpgradeCapability =
  | 'automatic'
  | 'terminal-assisted'
  | 'manual-only'
  | 'managed-externally'

export type EngineUpdateSeverity = 'patch' | 'minor' | 'major'

export type EngineUpdateStage =
  | 'idle'
  | 'preflight'
  | 'refreshing-repos'
  | 'migrating-repo'
  | 'upgrading'
  | 'restarting'
  | 'reconnecting'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type EngineUpdateAction = 'upgrade' | 'migrate-docker-ce'

export interface EngineInstalledPackage {
  name: string
  installedVersion: string
  candidateVersion?: string
}

export interface EngineUpdateCheckResult {
  targetKey: string
  targetLabel: string
  resolvedTarget: DockerEngineStatus['resolvedTarget']
  currentVersion: string
  latestVersion?: string
  repoCandidateVersion?: string
  updateAvailable: boolean
  repoUpdateAvailable: boolean
  isRecentRelease: boolean
  severity?: EngineUpdateSeverity
  packageManager: EnginePackageManager
  packageFlavor: EnginePackageFlavor
  capability: EngineUpgradeCapability
  canMigrateToDockerCe: boolean
  migrationCommand?: string
  installedPackages: EngineInstalledPackage[]
  runningContainers: number
  liveRestoreEnabled: boolean
  recommendedCommand?: string
  hostTerminalProfileId?: string
  releaseNotes?: string
  releaseUrl: string
  publishedAt?: string
  warning?: string
  error?: string
  checkedAtMs: number
}

export interface EngineUpdateStartRequest {
  expectedTargetKey: string
  action?: EngineUpdateAction
  includeCompanionPackages?: boolean
}

export interface EngineUpdateOutputChunk {
  opId: string
  stream: string
  text: string
  timestamp: number
}

export interface EngineUpdateStatusEvent {
  opId: string
  targetKey: string
  action: EngineUpdateAction
  stage: EngineUpdateStage
  message?: string
  previousVersion?: string
  newVersion?: string
  error?: string
  engineStatus?: DockerEngineStatus
}

export interface EngineUpdateRuntimeSnapshot {
  running: boolean
  opId?: string
  targetKey?: string
  action: EngineUpdateAction
  stage: EngineUpdateStage
  output: string
  previousVersion?: string
  newVersion?: string
  error?: string
}

export interface SystemInfo {
  name: string
  serverVersion: string
  apiVersion: string
  os: string
  osType: string
  architecture: string
  cpus: number
  memTotal: number
  containers: number
  containersRunning: number
  containersPaused: number
  containersStopped: number
  images: number
  driver: string
}

export interface SystemDiskUsage {
  imagesSize: number
  containersSize: number
  volumesSize: number
  buildCacheSize: number
  totalSize: number
}

export interface DockerEventMessage {
  type: string
  action: string
  id?: string
  time: number
}

export interface PortMapping {
  ip?: string
  privatePort: number
  publicPort?: number
  type: string
}

export type ContainerState = 'running' | 'paused' | 'exited' | 'created' | 'restarting' | 'dead' | 'removing'

export interface ContainerSummary {
  id: string
  shortId: string
  name: string
  image: string
  imageId: string
  command: string
  created: number
  state: ContainerState
  status: string
  ports: PortMapping[]
  composeProject?: string
  composeService?: string
  labels: Record<string, string>
  networks: string[]
  mountsCount: number
}

export interface LogChunk {
  streamId: string
  stream: 'stdout' | 'stderr' | 'tty'
  text: string
}

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'unknown'
export type LogStreamKind = 'stdout' | 'stderr' | 'tty'

export interface LogEntry {
  id: string
  containerId: string
  shortId: string
  containerName: string
  composeProject?: string
  composeService?: string
  stream: LogStreamKind
  timestamp?: string
  timestampMs?: number
  message: string
  plainText: string
  level: LogLevel
  isJson?: boolean
}

export interface MultiLogStartRequest {
  sessionId?: string
  containerIds: string[]
  autoAttachRunning?: boolean
  tail?: number
  since?: string | number
}

export interface MultiLogUpdateRequest {
  sessionId: string
  containerIds: string[]
  autoAttachRunning?: boolean
  tail?: number
}

export interface MultiLogStatusEvent {
  containerId: string
  containerName?: string
  status: 'attached' | 'detached' | 'ended' | 'error'
  error?: string
}

export interface MultiLogBatchEvent {
  sessionId: string
  entries: LogEntry[]
  statuses?: MultiLogStatusEvent[]
}

export interface LogQueryRequest {
  containerIds?: string[]
  stack?: string
  runningOnly?: boolean
  since?: string | number
  until?: string | number
  tailPerContainer?: number
  maxLines?: number
  stream?: 'all' | 'stdout' | 'stderr'
  levels?: LogLevel[]
  sort?: 'asc' | 'desc'
}

export interface ScannedLogContainer {
  id: string
  shortId: string
  name: string
  state: ContainerState
  composeProject?: string
}

export interface LogContainerError {
  containerId: string
  containerName?: string
  error: string
}

export interface LogQueryResponse {
  entries: LogEntry[]
  scannedContainers: ScannedLogContainer[]
  totalMatched: number
  truncated: boolean
  errors: LogContainerError[]
}

export interface LogSearchRequest extends LogQueryRequest {
  query?: string
  regex?: boolean
  caseSensitive?: boolean
  exclude?: string
  excludeRegex?: boolean
  contextLines?: number
  maxMatches?: number
}

export interface LogSearchMatch {
  entry: LogEntry
  before: LogEntry[]
  after: LogEntry[]
}

export interface LogSearchResponse {
  matches: LogSearchMatch[]
  scannedContainers: ScannedLogContainer[]
  countsByContainer: Record<string, number>
  totalScannedLines: number
  totalMatches: number
  truncated: boolean
  errors: LogContainerError[]
}

export interface LogSummaryRequest {
  containerIds?: string[]
  stack?: string
  runningOnly?: boolean
  since?: string | number
  until?: string | number
  tailPerContainer?: number
  includeWarnings?: boolean
  maxGroups?: number
  maxRecentErrors?: number
}

export interface ContainerLogStats {
  containerId: string
  shortId: string
  containerName: string
  state: ContainerState
  composeProject?: string
  totalLines: number
  stdoutLines: number
  stderrLines: number
  levels: Record<LogLevel, number>
  firstLogAt?: string
  lastLogAt?: string
}

export interface LogErrorGroup {
  signature: string
  level: 'error' | 'warn'
  count: number
  containers: string[]
  firstSeen?: string
  lastSeen?: string
  sample: LogEntry
}

export interface LogSummaryResponse {
  containers: ContainerLogStats[]
  totals: {
    lines: number
    stdout: number
    stderr: number
    levels: Record<LogLevel, number>
  }
  errorGroups: LogErrorGroup[]
  recentErrors: LogEntry[]
  errors: LogContainerError[]
}

export interface ContainerStatsPoint {
  timestamp: number
  cpuPercent: number
  memoryUsage: number
  memoryLimit: number
  memoryPercent: number
  networkRx: number
  networkTx: number
  blockRead: number
  blockWrite: number
}

export interface ContainerResourceSample {
  id: string
  name: string
  image: string
  cpuPercent: number
  memoryUsage: number
  memoryLimit: number
  memoryPercent: number
  networkRx: number
  networkTx: number
  blockRead: number
  blockWrite: number
}

export interface EngineStatsSnapshot {
  timestamp: number
  runningContainers: number
  sampledContainers: number
  totalCpuPercent: number
  totalMemoryUsage: number
  totalNetworkRx: number
  totalNetworkTx: number
  totalBlockRead: number
  totalBlockWrite: number
  containers: ContainerResourceSample[]
}

export interface ImageSummary {
  id: string
  shortId: string
  repoTags: string[]
  size: number
  created: number
  containers: number
  inUse: boolean
}

export interface PullProgressEvent {
  pullId: string
  id?: string
  status: string
  progress?: string
  current?: number
  total?: number
  done?: boolean
  error?: string
}

export interface RunContainerRequest {
  image: string
  name?: string
  ports: Array<{ hostPort: string; containerPort: string; protocol?: 'tcp' | 'udp' }>
  env: Array<{ key: string; value: string }>
  volumes: Array<{ hostPath: string; containerPath: string; readOnly?: boolean }>
  restartPolicy?: 'no' | 'always' | 'unless-stopped' | 'on-failure'
}

export interface VolumeSummary {
  name: string
  driver: string
  mountpoint: string
  scope: string
  createdAt?: string
  inUse: boolean
  containersCount?: number
  containerNames?: string[]
  labels: Record<string, string>
}

export type FsEntryType = 'file' | 'dir' | 'symlink' | 'other'
export type FsChangeKind = 'added' | 'modified' | 'deleted'

export interface FsEntry {
  name: string
  path: string
  type: FsEntryType
  size: number
  mode: string
  owner?: string
  group?: string
  mtime?: string
  linkTarget?: string
  changeKind?: FsChangeKind
}

export interface FsListResult {
  path: string
  entries: FsEntry[]
  mode: 'live' | 'changes-only'
  note?: string
}

export interface FsReadFileResult {
  path: string
  size: number
  encoding: 'utf8' | 'base64'
  content: string
  isBinary: boolean
  truncated: boolean
  mode?: string
  mtime?: string
}

export interface FsWriteFileRequest {
  path: string
  content: string
  encoding?: 'utf8' | 'base64'
  mode?: number
}

export interface ContainerChangeEntry {
  path: string
  kind: FsChangeKind
}

export interface ContainerTopResult {
  titles: string[]
  processes: string[][]
}

export interface ContainerMount {
  type: 'volume' | 'bind' | 'tmpfs' | 'npipe' | 'other'
  name?: string
  source: string
  destination: string
  rw: boolean
  driver?: string
  propagation?: string
}

export interface ContainerHealthInfo {
  status: 'none' | 'starting' | 'healthy' | 'unhealthy'
  failingStreak: number
  log: Array<{
    start: string
    end: string
    exitCode: number
    output: string
  }>
}

export interface VolumeContainerRef {
  id: string
  shortId: string
  name: string
  image: string
  state: ContainerState
  destination: string
  rw: boolean
}

export interface VolumeDetailInfo {
  name: string
  driver: string
  mountpoint: string
  scope: string
  createdAt?: string
  labels: Record<string, string>
  options: Record<string, string>
  inUse: boolean
  containers: VolumeContainerRef[]
  sizeBytes?: number
}

export interface ExecStartOptions {
  containerId: string
  cols?: number
  rows?: number
  shell?: string
  workdir?: string
  user?: string
}

export interface VolumeExecStartOptions {
  volumeName: string
  cols?: number
  rows?: number
  subpath?: string
}

export interface VolumeExecResult {
  exitCode: number
  stdout: string
  stderr: string
}

export interface ExternalTerminalRequest {
  target: 'container' | 'volume'
  idOrName: string
  workdir?: string
  shell?: string
  user?: string
}

export interface CliCommandInfo {
  command: string
  targetLabel: string
}

export type HostShellKind = 'windows' | 'wsl' | 'linux' | 'ssh'

export interface HostShellProfile {
  id: string
  label: string
  kind: HostShellKind
  shell: string
  subtitle?: string
  wslDistro?: string
  wslState?: string
  sshTargetId?: string
  sshUrl?: string
  sshAuthMethod?: SshAuthMethod
  sshIdentityFile?: string
  isDefault: boolean
}

export interface HostTerminalStartOptions {
  profileId: string
  cols?: number
  rows?: number
  cwd?: string
}

export interface HostTerminalStartResult {
  sessionId: string
  profile: HostShellProfile
  cwd?: string
}

export interface ExternalHostTerminalRequest {
  profileId: string
  cwd?: string
}

export interface CreateVolumeRequest {
  name: string
  driver?: string
}

export interface NetworkContainerRef {
  id: string
  name: string
  ipv4Address?: string
}

export interface NetworkSummary {
  id: string
  shortId: string
  name: string
  driver: string
  scope: string
  internal: boolean
  subnet?: string
  gateway?: string
  containers: NetworkContainerRef[]
  created?: string
}

export interface CreateNetworkRequest {
  name: string
  driver?: string
  subnet?: string
  gateway?: string
  internal?: boolean
}

export type ThemeMode = 'dark' | 'light' | 'system'

export type ThemeStyle = 'aesthetic' | 'retro'

export type ThemeColor =
  | 'pastel-blue'
  | 'ocean-cyan'
  | 'synth-violet'
  | 'arcade-rose'
  | 'emerald-mint'
  | 'sunset-amber'

export interface McpSettings {
  enabled: boolean
  port: number
  authToken?: string
  safeMode?: boolean
  redactSecrets?: boolean
  approvalTimeoutSecs?: number
}

export interface McpServerStatus {
  running: boolean
  enabled: boolean
  port: number
  url: string
  authEnabled: boolean
  safeMode?: boolean
  redactSecrets?: boolean
  pendingApprovals?: number
  error?: string
}

export type McpRiskSeverity = 'critical' | 'high' | 'medium'

export type McpApprovalStatus = 'pending' | 'approved' | 'denied' | 'timed-out' | 'cancelled'

export interface McpApprovalRequest {
  id: string
  toolName: string
  category: string
  severity: McpRiskSeverity
  summary: string
  impact: string
  arguments: Record<string, unknown> | unknown
  targetLabel: string
  isRemoteTarget: boolean
  createdAtMs: number
  expiresAtMs: number
}

export interface McpApprovalResolution {
  id: string
  toolName: string
  status: McpApprovalStatus
  reason?: string
  resolvedAtMs: number
}

export interface AppSettings {
  connection: DockerConnectionConfig
  sshTargets?: SshEngineTarget[]
  theme: ThemeMode
  themeStyle?: ThemeStyle
  themeColor?: ThemeColor
  logBufferLimit: number
  mcp: McpSettings
  launchAtStartup: boolean
  startMinimized: boolean
  minimizeToTrayOnClose?: boolean
  trayNotifications?: boolean
  volumeHelperImage?: string
  autoCheckUpdates?: boolean
  autoCheckEngineUpdates?: boolean
  autoUpdateEngine?: boolean
  dismissedEngineVersions?: Record<string, string>
  redactSecretsInUi?: boolean
}

export type AppSettingsPatch = Omit<Partial<AppSettings>, 'mcp' | 'connection'> & {
  connection?: Partial<DockerConnectionConfig>
  mcp?: Partial<McpSettings>
}

export type UpdateInstallMode = 'in-app' | 'portable' | 'manual'

export interface UpdateCheckResult {
  available: boolean
  currentVersion: string
  version?: string
  notes?: string
  pubDate?: string
  installMode: UpdateInstallMode
  releaseUrl: string
  configured: boolean
  error?: string
}

export interface UpdateProgressEvent {
  stage: 'downloading' | 'installing' | 'restarting' | 'error'
  downloadedBytes: number
  totalBytes?: number
  percent?: number
  message?: string
}

export interface PruneResult {
  spaceReclaimed: number
  deletedCount: number
}

export type StackSourceType = 'inline' | 'file'

export type StackStatus = 'running' | 'partial' | 'stopped' | 'deploying' | 'error'

export type StackAction = 'up' | 'down' | 'start' | 'stop' | 'restart' | 'pull'

export interface StackServiceSummary {
  containerId: string
  shortId: string
  name: string
  serviceName: string
  image: string
  state: ContainerState
  status: string
  ports: PortMapping[]
}

export interface StackSummary {
  id: string
  name: string
  managed: boolean
  sourceType: StackSourceType | 'discovered'
  composeFilePath?: string
  workingDir?: string
  envFilePath?: string
  autoStart: boolean
  status: StackStatus
  activeAction?: StackAction
  services: StackServiceSummary[]
  runningCount: number
  totalCount: number
  lastError?: string
  createdAt?: number
  updatedAt?: number
}

export interface StackFilesContent {
  composeYaml: string
  envContent: string
  editable: boolean
  composeFilePath?: string
  envFilePath?: string
}

export interface CreateStackRequest {
  name: string
  sourceType: StackSourceType
  composeYaml?: string
  envContent?: string
  composeFilePath?: string
  envFilePath?: string
  autoStart: boolean
  launchNow?: boolean
}

export interface UpdateStackRequest {
  name?: string
  composeYaml?: string
  envContent?: string
  composeFilePath?: string
  envFilePath?: string
  autoStart?: boolean
  redeploy?: boolean
}

export interface DeleteStackRequest {
  id: string
  downFirst?: boolean
  removeVolumes?: boolean
}

export interface StackUpOptions {
  build?: boolean
  pull?: boolean
}

export interface StackDownOptions {
  removeVolumes?: boolean
}

export interface StackOutputChunk {
  stackId: string
  opId: string
  stream: 'stdout' | 'stderr'
  text: string
  timestamp: number
}

export interface StackOpStatusEvent {
  stackId: string
  stackName: string
  opId: string
  action: StackAction
  status: 'running' | 'success' | 'error'
  error?: string
  autoLaunch?: boolean
}

export interface StackOutputBuffer {
  stackId: string
  opId?: string
  action?: StackAction
  running: boolean
  text: string
  error?: string
}

export interface PickedStackFile {
  filePath: string
  suggestedName: string
}

export interface HarborApi {
  // Engine & WSL
  getEngineStatus: () => Promise<DockerEngineStatus>
  getSystemInfo: () => Promise<SystemInfo>
  getDiskUsage: () => Promise<SystemDiskUsage>
  getEngineStatsSnapshot: () => Promise<EngineStatsSnapshot>
  switchEngine: (
    config: DockerConnectionConfig,
    opts?: { suppressPassphrasePrompt?: boolean }
  ) => Promise<DockerEngineStatus>
  listWslDistros: () => Promise<WslDistroInfo[]>
  listSshConfigHosts: () => Promise<SshConfigHostInfo[]>
  testSshTarget: (req: SshTargetTestRequest) => Promise<SshTargetTestResult>
  setSshTargetPassword: (targetId: string, password: string, remember: boolean) => Promise<void>
  clearSshTargetPassword: (targetId: string) => Promise<void>
  setSshTargetPassphrase: (targetId: string, passphrase: string, remember: boolean) => Promise<void>
  clearSshTargetPassphrase: (targetId: string) => Promise<void>
  getDaemonConfig: (wslDistro?: string) => Promise<DaemonConfigInfo>
  saveDaemonConfig: (req: SaveDaemonConfigRequest) => Promise<SaveDaemonConfigResult>
  restartDaemon: (wslDistro?: string) => Promise<RestartDaemonResult>
  onDockerEvent: (cb: (event: DockerEventMessage) => void) => () => void
  onEngineStatusChanged: (cb: (status: DockerEngineStatus) => void) => () => void
  checkEngineUpdate: (refreshRepo?: boolean) => Promise<EngineUpdateCheckResult>
  startEngineUpdate: (req: EngineUpdateStartRequest) => Promise<string>
  getEngineUpdateState: () => Promise<EngineUpdateRuntimeSnapshot>
  dismissEngineUpdateVersion: (targetKey: string, version?: string) => Promise<AppSettings>
  onEngineUpdateOutput: (cb: (chunk: EngineUpdateOutputChunk) => void) => () => void
  onEngineUpdateStatus: (cb: (event: EngineUpdateStatusEvent) => void) => () => void

  // Containers
  listContainers: () => Promise<ContainerSummary[]>
  inspectContainer: (id: string) => Promise<Record<string, unknown>>
  startContainer: (id: string) => Promise<void>
  stopContainer: (id: string) => Promise<void>
  restartContainer: (id: string) => Promise<void>
  pauseContainer: (id: string) => Promise<void>
  unpauseContainer: (id: string) => Promise<void>
  removeContainer: (id: string, force?: boolean) => Promise<void>
  createAndStartContainer: (req: RunContainerRequest) => Promise<{ id: string }>
  listContainerFiles: (id: string, dirPath?: string) => Promise<FsListResult>
  readContainerFile: (
    id: string,
    filePath: string,
    opts?: { maxBytes?: number; encoding?: 'auto' | 'utf8' | 'base64' }
  ) => Promise<FsReadFileResult>
  writeContainerFile: (id: string, req: FsWriteFileRequest) => Promise<void>
  deleteContainerFile: (id: string, targetPath: string) => Promise<void>
  mkdirContainer: (id: string, dirPath: string) => Promise<void>
  renameContainerFile: (id: string, oldPath: string, newPath: string) => Promise<void>
  exportContainerPath: (
    id: string,
    containerPath: string,
    hostDestPath: string
  ) => Promise<{ bytesWritten: number; destination: string }>
  importHostPathToContainer: (
    id: string,
    hostSrcPath: string,
    containerDestDir: string
  ) => Promise<void>
  getContainerChanges: (id: string) => Promise<ContainerChangeEntry[]>
  getContainerTop: (id: string, psArgs?: string) => Promise<ContainerTopResult>
  getContainerMounts: (id: string) => Promise<ContainerMount[]>
  getContainerHealth: (id: string) => Promise<ContainerHealthInfo>
  renameContainer: (id: string, name: string) => Promise<void>
  pruneContainers: () => Promise<PruneResult>

  // Logs
  startLogs: (containerId: string, tail?: number, timestamps?: boolean) => Promise<string>
  stopLogs: (streamId: string) => Promise<void>
  onLogData: (cb: (chunk: LogChunk) => void) => () => void
  onLogEnd: (cb: (payload: { streamId: string; error?: string }) => void) => () => void
  startMultiLogs: (req: MultiLogStartRequest) => Promise<string>
  updateMultiLogs: (req: MultiLogUpdateRequest) => Promise<void>
  stopMultiLogs: (sessionId: string) => Promise<void>
  onMultiLogBatch: (cb: (event: MultiLogBatchEvent) => void) => () => void
  searchLogs: (req: LogSearchRequest) => Promise<LogSearchResponse>
  getLogsSummary: (req: LogSummaryRequest) => Promise<LogSummaryResponse>

  // Stats
  startStats: (containerId: string) => Promise<string>
  stopStats: (streamId: string) => Promise<void>
  onStatsData: (cb: (payload: { streamId: string; stats: ContainerStatsPoint }) => void) => () => void

  // Exec PTY
  startExec: (
    containerIdOrOpts: string | ExecStartOptions,
    cols?: number,
    rows?: number
  ) => Promise<string>
  sendExecInput: (sessionId: string, data: string) => void
  resizeExec: (sessionId: string, cols: number, rows: number) => void
  stopExec: (sessionId: string) => Promise<void>
  onExecData: (cb: (payload: { sessionId: string; data: string }) => void) => () => void
  onExecExit: (cb: (payload: { sessionId: string; error?: string }) => void) => () => void

  // Images
  listImages: () => Promise<ImageSummary[]>
  inspectImage: (id: string) => Promise<Record<string, unknown>>
  getImageHistory: (id: string) => Promise<unknown[]>
  tagImage: (id: string, repo: string, tag?: string) => Promise<void>
  pullImage: (imageRef: string, pullId: string) => Promise<void>
  onPullProgress: (cb: (event: PullProgressEvent) => void) => () => void
  removeImage: (id: string, force?: boolean) => Promise<void>
  pruneImages: () => Promise<PruneResult>

  // Volumes
  listVolumes: () => Promise<VolumeSummary[]>
  createVolume: (req: CreateVolumeRequest) => Promise<VolumeSummary>
  inspectVolume: (name: string) => Promise<Record<string, unknown>>
  getVolumeDetail: (name: string) => Promise<VolumeDetailInfo>
  getVolumeContainers: (name: string) => Promise<VolumeContainerRef[]>
  listVolumeFiles: (name: string, subPath?: string) => Promise<FsListResult>
  readVolumeFile: (
    name: string,
    subPath: string,
    opts?: { maxBytes?: number; encoding?: 'auto' | 'utf8' | 'base64' }
  ) => Promise<FsReadFileResult>
  writeVolumeFile: (name: string, req: FsWriteFileRequest) => Promise<void>
  deleteVolumeFile: (name: string, subPath: string) => Promise<void>
  mkdirVolume: (name: string, subPath: string) => Promise<void>
  renameVolumeFile: (name: string, oldSubPath: string, newSubPath: string) => Promise<void>
  exportVolumeFile: (
    name: string,
    subPath: string,
    hostDestPath: string
  ) => Promise<{ bytesWritten: number; destination: string }>
  importHostToVolume: (name: string, hostSrcPath: string, targetSubDir: string) => Promise<void>
  execInVolume: (
    name: string,
    cmd: string | string[],
    opts?: { subpath?: string; timeoutMs?: number }
  ) => Promise<VolumeExecResult>
  startVolumeExec: (opts: VolumeExecStartOptions) => Promise<string>
  exportVolumeArchive: (
    name: string,
    hostDestPath: string,
    subpath?: string
  ) => Promise<{ bytesWritten: number; destination: string }>
  importVolumeArchive: (name: string, hostSrcPath: string, targetSubpath?: string) => Promise<void>
  cloneVolume: (sourceName: string, targetName: string) => Promise<VolumeSummary>
  removeVolume: (name: string, force?: boolean) => Promise<void>
  pruneVolumes: () => Promise<PruneResult>

  // Networks
  listNetworks: () => Promise<NetworkSummary[]>
  createNetwork: (req: CreateNetworkRequest) => Promise<{ id: string }>
  inspectNetwork: (id: string) => Promise<Record<string, unknown>>
  connectNetwork: (
    networkId: string,
    containerId: string,
    opts?: { aliases?: string[]; ipv4Address?: string }
  ) => Promise<void>
  disconnectNetwork: (networkId: string, containerId: string, force?: boolean) => Promise<void>
  removeNetwork: (id: string) => Promise<void>
  pruneNetworks: () => Promise<PruneResult>

  // Stacks
  listStacks: () => Promise<StackSummary[]>
  getStackFiles: (id: string) => Promise<StackFilesContent>
  createStack: (req: CreateStackRequest) => Promise<StackSummary>
  updateStack: (id: string, req: UpdateStackRequest) => Promise<StackSummary>
  deleteStack: (req: DeleteStackRequest) => Promise<void>
  upStack: (id: string, opts?: StackUpOptions) => Promise<void>
  downStack: (id: string, opts?: StackDownOptions) => Promise<void>
  startStack: (id: string) => Promise<void>
  stopStack: (id: string) => Promise<void>
  restartStack: (id: string) => Promise<void>
  pullStack: (id: string) => Promise<void>
  cancelStackOp: (id: string) => Promise<boolean>
  cancelTask: (taskId: string) => Promise<boolean>
  getStackOutput: (id: string) => Promise<StackOutputBuffer>
  pickStackFile: (kind?: 'compose' | 'env') => Promise<PickedStackFile | null>
  onStackOutput: (cb: (chunk: StackOutputChunk) => void) => () => void
  onStackOpStatus: (cb: (event: StackOpStatusEvent) => void) => () => void

  // Settings & Window
  getPlatformInfo: () => Promise<PlatformInfo>
  getSettings: () => Promise<AppSettings>
  updateSettings: (partial: AppSettingsPatch) => Promise<AppSettings>
  getMcpStatus: () => Promise<McpServerStatus>
  generateMcpToken: () => Promise<string>
  listMcpApprovals: () => Promise<McpApprovalRequest[]>
  respondMcpApproval: (
    id: string,
    approved: boolean,
    reason?: string
  ) => Promise<McpApprovalResolution>
  onMcpApprovalRequested: (cb: (req: McpApprovalRequest) => void) => () => void
  onMcpApprovalResolved: (cb: (res: McpApprovalResolution) => void) => () => void
  notifyThemeChanged: (resolvedTheme: 'dark' | 'light') => void
  openExternal: (url: string) => Promise<void>

  // Updater
  checkForUpdates: () => Promise<UpdateCheckResult>
  installUpdate: () => Promise<void>
  onUpdateProgress: (cb: (event: UpdateProgressEvent) => void) => () => void
  onUpdateCheckResult: (cb: (result: UpdateCheckResult) => void) => () => void

  // External CLI & Host Explorer
  openExternalTerminal: (req: ExternalTerminalRequest) => Promise<CliCommandInfo>
  getCliCommand: (req: ExternalTerminalRequest) => Promise<CliCommandInfo>
  revealHostPath: (hostPath: string) => Promise<void>
  pickUploadFile: (allowDirectory?: boolean) => Promise<string | null>
  pickSavePath: (defaultName: string) => Promise<string | null>
  saveTextFile: (hostDestPath: string, content: string) => Promise<number>
  pickSshKeyFile: () => Promise<string | null>

  // Host PC CLI
  listHostShellProfiles: () => Promise<HostShellProfile[]>
  startHostTerminal: (opts: HostTerminalStartOptions) => Promise<HostTerminalStartResult>
  sendHostTerminalInput: (sessionId: string, data: string) => void
  resizeHostTerminal: (sessionId: string, cols: number, rows: number) => void
  stopHostTerminal: (sessionId: string) => Promise<void>
  openExternalHostTerminal: (req: ExternalHostTerminalRequest) => Promise<void>
  onHostTerminalData: (cb: (payload: { sessionId: string; data: string }) => void) => () => void
  onHostTerminalExit: (
    cb: (payload: { sessionId: string; exitCode?: number; error?: string }) => void
  ) => () => void
}

declare global {
  interface Window {
    harbor: HarborApi
  }
}
