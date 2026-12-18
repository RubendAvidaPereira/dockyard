import React, { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { getVersion } from '@tauri-apps/api/app'
import {
  Activity,
  AlertTriangle,
  ArrowUpCircle,
  Ban,
  Bot,
  Box,
  CheckCircle2,
  Copy,
  HardDrive,
  Lock,
  Power,
  Settings,
  Shield,
  ShieldCheck,
  ShieldOff,
  TerminalSquare,
  Unlock,
  X
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import { Badge, Button, PulsingDot } from '@/components/ui'
import {
  queryKeys,
  useContainers,
  useDiskUsage,
  useEngineStatus,
  useMcpStatus,
  useSettings,
  useSystemInfo
} from '@/hooks/useDockerQueries'
import { useEngineUpdater } from '@/hooks/useEngineUpdater'
import { formatBytes, formatRelativeTime } from '@/utils/format'
import {
  buildMcpConfigSnippet,
  buildMcpEndpointUrl,
  formatDockerEventSummary,
  summarizeContainerHealth
} from '@/utils/mcpConfig'

type FooterPopover = 'mcp' | 'events' | 'tasks' | null

export const StatusFooter: React.FC = () => {
  const queryClient = useQueryClient()
  const {
    recentEvents,
    activeCommands,
    lastCommandResult,
    cancelCommand,
    cancelAllCommands,
    setActiveNav,
    openSettingsSection,
    openContainerDetail,
    terminalDrawerOpen,
    toggleTerminalDrawer,
    activeHostTerminalCount,
    addToast
  } = useAppStore()

  const { data: engineStatus, refetch: refetchEngine } = useEngineStatus()
  const connected = engineStatus?.connected ?? false

  const { data: systemInfo } = useSystemInfo(connected)
  const { data: diskUsage } = useDiskUsage(connected)
  const { data: containers = [] } = useContainers(connected)
  const { data: mcpStatus } = useMcpStatus()
  const { data: settings } = useSettings()
  const {
    isBusy: engineUpdateBusy,
    shouldShowBadge: engineUpdateBadge,
    targetVersion: engineTargetVersion,
    setModalOpen: setEngineUpdateModalOpen
  } = useEngineUpdater()

  const [openPopover, setOpenPopover] = useState<FooterPopover>(null)
  const [togglingMcp, setTogglingMcp] = useState(false)
  const [appVersion, setAppVersion] = useState('dev')
  const [, setTick] = useState(0)

  const footerRef = useRef<HTMLElement>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const version = await getVersion()
        if (active && version) {
          setAppVersion(version)
        }
      } catch {
        // Running outside Tauri webview (e.g., Vite browser preview)
      }
    })()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (recentEvents.length === 0) return
    const timer = setInterval(() => setTick((t) => t + 1), 15000)
    return () => clearInterval(timer)
  }, [recentEvents.length])

  useEffect(() => {
    if (openPopover === 'tasks' && activeCommands.length === 0) {
      setOpenPopover(null)
    }
  }, [openPopover, activeCommands.length])

  useEffect(() => {
    if (!openPopover) return

    const onMouseDown = (e: MouseEvent): void => {
      if (footerRef.current && !footerRef.current.contains(e.target as Node)) {
        setOpenPopover(null)
      }
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpenPopover(null)
      }
    }

    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openPopover])

  const mcpPort = mcpStatus?.port ?? settings?.mcp?.port ?? 47832
  const mcpUrl = mcpStatus?.url ?? buildMcpEndpointUrl(mcpPort)
  const mcpRunning = mcpStatus?.running ?? false
  const mcpError = mcpStatus?.error
  const mcpEnabled = mcpStatus?.enabled ?? settings?.mcp?.enabled ?? false
  const mcpSafeMode = mcpStatus?.safeMode ?? settings?.mcp?.safeMode ?? true
  const mcpRedactSecrets = mcpStatus?.redactSecrets ?? settings?.mcp?.redactSecrets ?? true
  const pendingApprovals = mcpStatus?.pendingApprovals ?? 0

  const handleToggleMcp = async (): Promise<void> => {
    setTogglingMcp(true)
    const nextEnabled = !mcpEnabled
    try {
      await window.harbor.updateSettings({
        mcp: {
          enabled: nextEnabled,
          port: settings?.mcp?.port ?? mcpPort,
          authToken: settings?.mcp?.authToken,
          safeMode: settings?.mcp?.safeMode ?? mcpSafeMode,
          redactSecrets: settings?.mcp?.redactSecrets ?? mcpRedactSecrets,
          approvalTimeoutSecs: settings?.mcp?.approvalTimeoutSecs
        }
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.mcpStatus })
      ])
      const nextStatus = await window.harbor.getMcpStatus()
      if (nextStatus.error) {
        addToast({
          title: 'MCP Server Error',
          description: nextStatus.error,
          variant: 'danger'
        })
      } else {
        addToast({
          title: nextStatus.running ? 'MCP server started' : 'MCP server stopped',
          description: nextStatus.running ? nextStatus.url : undefined,
          variant: nextStatus.running ? 'success' : 'info'
        })
      }
    } catch (err) {
      addToast({
        title: 'Failed to update MCP server',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setTogglingMcp(false)
    }
  }

  const handleToggleSafeMode = async (): Promise<void> => {
    setTogglingMcp(true)
    const nextSafeMode = !mcpSafeMode
    try {
      await window.harbor.updateSettings({
        mcp: {
          safeMode: nextSafeMode
        }
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.mcpStatus })
      ])
      addToast({
        title: nextSafeMode ? 'MCP Safe Mode enabled' : 'MCP Safe Mode disabled',
        description: nextSafeMode
          ? 'Destructive MCP calls require approval'
          : 'Destructive MCP calls run without approval',
        variant: nextSafeMode ? 'success' : 'warning'
      })
    } catch (err) {
      addToast({
        title: 'Failed to update MCP Safe Mode',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setTogglingMcp(false)
    }
  }

  const handleCopyMcpUrl = async (): Promise<void> => {
    await navigator.clipboard.writeText(mcpUrl)
    addToast({
      title: 'MCP endpoint copied',
      description: mcpUrl,
      variant: 'success'
    })
  }

  const handleCopyMcpConfig = async (): Promise<void> => {
    const snippet = buildMcpConfigSnippet(mcpPort, settings?.mcp?.authToken)
    await navigator.clipboard.writeText(snippet)
    addToast({
      title: 'MCP config copied',
      description: `Copied HTTP MCP configuration for ${mcpUrl}`,
      variant: 'success'
    })
  }

  const health = summarizeContainerHealth(containers)
  const latestEvent = recentEvents[0]
  const runningCommand = activeCommands.length > 0 ? activeCommands[activeCommands.length - 1] : null
  const displayCommand = runningCommand ?? lastCommandResult
  const extraCommandCount = Math.max(0, activeCommands.length - 1)

  const engineTooltip = connected
    ? [
        `Endpoint: ${engineStatus?.endpoint ?? 'Unknown'}`,
        systemInfo ? `OS: ${systemInfo.os} (${systemInfo.architecture})` : null,
        systemInfo ? `Driver: ${systemInfo.driver}` : null
      ]
        .filter(Boolean)
        .join('\n')
    : 'Click to retry Docker connection'

  const diskTooltip = diskUsage
    ? [
        `Images: ${formatBytes(diskUsage.imagesSize)}`,
        `Containers: ${formatBytes(diskUsage.containersSize)}`,
        `Volumes: ${formatBytes(diskUsage.volumesSize)}`,
        `Build Cache: ${formatBytes(diskUsage.buildCacheSize)}`
      ].join('\n')
    : undefined

  return (
    <footer
      ref={footerRef}
      className="h-7 shrink-0 bg-sidebar border-t border-border px-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-[11px] text-secondary select-none relative z-30 transition-colors"
    >
      {displayCommand && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-accent/[0.04] transition-opacity"
          />
          <div
            role="progressbar"
            aria-label={displayCommand.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={
              displayCommand.progress !== undefined
                ? Math.round(displayCommand.progress)
                : undefined
            }
            className="pointer-events-none absolute inset-x-0 -top-px h-[2.5px] overflow-hidden dockyard-footer-progress-track z-40"
          >
            {displayCommand.status === 'running' ? (
              displayCommand.progress !== undefined ? (
                <div
                  className="h-full dockyard-footer-progress-determinate"
                  style={{ width: `${Math.max(6, Math.min(100, displayCommand.progress))}%` }}
                />
              ) : (
                <div className="h-full dockyard-footer-progress-indeterminate" />
              )
            ) : (
              <div
                className={`h-full w-full ${
                  displayCommand.status === 'failed'
                    ? 'dockyard-footer-progress-failed'
                    : 'dockyard-footer-progress-complete'
                }`}
              />
            )}
          </div>
        </>
      )}

      {/* Left cluster: MCP Server + Docker Engine */}
      <div className="flex items-center gap-1 min-w-0 justify-self-start max-w-full">
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setOpenPopover((prev) => (prev === 'mcp' ? null : 'mcp'))}
            aria-expanded={openPopover === 'mcp'}
            aria-haspopup="dialog"
            title={
              mcpRunning
                ? `MCP Server listening at ${mcpUrl}`
                : mcpError
                  ? `MCP Server error: ${mcpError}`
                  : 'MCP Server stopped — click to manage'
            }
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md transition-colors ${
              openPopover === 'mcp'
                ? 'bg-elevated text-primary'
                : 'hover:bg-elevated/80 hover:text-primary'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                mcpRunning ? 'bg-success' : mcpError ? 'bg-danger' : 'bg-muted'
              }`}
            />
            <span className="font-medium text-primary">
              {mcpRunning ? `MCP :${mcpPort}` : mcpError ? 'MCP Error' : 'MCP Off'}
            </span>
            {mcpRunning && mcpSafeMode && (
              <ShieldCheck
                className="w-3 h-3 text-success shrink-0"
                aria-label="MCP Safe Mode enabled"
              />
            )}
            {mcpRunning && mcpStatus?.authEnabled && (
              <Lock className="w-3 h-3 text-accent shrink-0" />
            )}
            {pendingApprovals > 0 && (
              <span className="px-1.5 py-0 rounded-full bg-warning-soft text-warning border border-warning/40 text-[10px] font-semibold animate-pulse">
                {pendingApprovals}
              </span>
            )}
          </button>

          {openPopover === 'mcp' && (
            <div
              role="dialog"
              aria-label="MCP Server details"
              className="absolute left-0 bottom-full mb-1.5 w-72 rounded-xl bg-surface border border-border shadow-xl p-3 z-50 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <Bot className="w-3.5 h-3.5 text-accent" />
                  <span>MCP Server</span>
                </div>
                <Badge variant={mcpRunning ? 'success' : mcpError ? 'danger' : 'muted'}>
                  {mcpRunning ? 'Listening' : mcpError ? 'Error' : 'Stopped'}
                </Badge>
              </div>

              <div className="rounded-lg bg-base/60 border border-border px-2.5 py-2 space-y-1">
                <div className="text-[11px] font-mono text-primary break-all">{mcpUrl}</div>
                <div className="flex items-center gap-1 text-[10px] text-secondary">
                  {mcpStatus?.authEnabled ? (
                    <>
                      <Lock className="w-3 h-3 text-accent" />
                      <span>Bearer token auth enabled</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3 h-3 text-muted" />
                      <span>No auth token configured</span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1 text-[10px] text-secondary">
                  {mcpSafeMode ? (
                    <>
                      <ShieldCheck className="w-3 h-3 text-success" />
                      <span>Safe Mode: approval required for destructive calls</span>
                    </>
                  ) : (
                    <>
                      <ShieldOff className="w-3 h-3 text-warning" />
                      <span>Safe Mode disabled</span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1 text-[10px] text-secondary">
                  <Shield className={`w-3 h-3 ${mcpRedactSecrets ? 'text-accent' : 'text-muted'}`} />
                  <span>
                    {mcpRedactSecrets
                      ? 'Secret redaction active on MCP responses'
                      : 'MCP secret redaction disabled'}
                  </span>
                </div>
              </div>

              {mcpError && (
                <p className="text-[11px] text-danger font-mono bg-danger/10 border border-danger/30 rounded-lg px-2.5 py-1.5 break-words">
                  {mcpError}
                </p>
              )}

              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant={mcpEnabled ? 'secondary' : 'primary'}
                  className="flex-1"
                  disabled={togglingMcp}
                  onClick={() => void handleToggleMcp()}
                >
                  <Power className="w-3.5 h-3.5" />
                  {togglingMcp
                    ? 'Applying...'
                    : mcpEnabled
                      ? 'Stop Server'
                      : 'Start Server'}
                </Button>
                <Button
                  size="sm"
                  variant={mcpSafeMode ? 'secondary' : 'ghost'}
                  disabled={togglingMcp}
                  onClick={() => void handleToggleSafeMode()}
                  title="Toggle MCP Safe Mode"
                >
                  {mcpSafeMode ? (
                    <ShieldCheck className="w-3.5 h-3.5 text-success" />
                  ) : (
                    <ShieldOff className="w-3.5 h-3.5 text-warning" />
                  )}
                  Safe Mode
                </Button>
              </div>

              <div className="flex items-center gap-1.5 pt-1 border-t border-border">
                <Button
                  size="sm"
                  variant="ghost"
                  className="flex-1 px-2 text-[11px]"
                  onClick={() => void handleCopyMcpUrl()}
                >
                  <Copy className="w-3 h-3" />
                  Copy URL
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="flex-1 px-2 text-[11px]"
                  onClick={() => void handleCopyMcpConfig()}
                >
                  <Copy className="w-3 h-3" />
                  Config
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="px-2 text-[11px]"
                  onClick={() => {
                    setOpenPopover(null)
                    openSettingsSection('mcp-settings')
                  }}
                >
                  <Settings className="w-3 h-3" />
                  Settings
                </Button>
              </div>
            </div>
          )}
        </div>

        <span className="h-3.5 w-px bg-border mx-1 shrink-0" aria-hidden="true" />

        {connected ? (
          <div className="inline-flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => setActiveNav('dashboard')}
              title={engineTooltip}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md hover:bg-elevated/80 hover:text-primary transition-colors truncate"
            >
              <span className="w-2 h-2 rounded-full bg-success shrink-0" />
              <span className="truncate">
                Docker {systemInfo?.serverVersion ?? 'Connected'}
                {systemInfo && (
                  <span className="hidden md:inline text-muted">
                    {' '}
                    · {systemInfo.cpus} CPU · {formatBytes(systemInfo.memTotal)}
                  </span>
                )}
              </span>
            </button>
            {(engineUpdateBusy || engineUpdateBadge) && (
              <button
                type="button"
                onClick={() => setEngineUpdateModalOpen(true)}
                title={
                  engineUpdateBusy
                    ? 'Docker Engine update in progress'
                    : `Docker Engine v${engineTargetVersion} available — click to update`
                }
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-accent-soft text-accent border border-accent/35 hover:bg-accent/20 transition-colors text-[10px] font-medium shrink-0"
              >
                {engineUpdateBusy ? (
                  <>
                    <PulsingDot size="xs" />
                    <span>Updating...</span>
                  </>
                ) : (
                  <>
                    <ArrowUpCircle className="w-2.5 h-2.5" />
                    <span>v{engineTargetVersion}</span>
                  </>
                )}
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void refetchEngine()}
            title={engineTooltip}
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-warning hover:bg-elevated/80 transition-colors"
          >
            <span className="w-2 h-2 rounded-full bg-danger shrink-0" />
            <span>Engine Offline</span>
          </button>
        )}
      </div>

      {/* Center: Active / Recently Completed Command Status */}
      <div className="relative z-20 flex items-center justify-center min-w-0">
        {displayCommand && (
          <>
          <div
            role="status"
            aria-live="polite"
            title={
              displayCommand.status === 'running'
                ? `${displayCommand.label} — click to view active tasks`
                : displayCommand.label
            }
            onClick={() => {
              if (activeCommands.length > 0) {
                setOpenPopover((prev) => (prev === 'tasks' ? null : 'tasks'))
              }
            }}
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border min-w-0 max-w-[280px] sm:max-w-[380px] transition-colors ${
              activeCommands.length > 0 ? 'cursor-pointer' : ''
            } ${
              displayCommand.status === 'failed'
                ? 'bg-danger-soft/70 border-danger/30 text-danger'
                : displayCommand.status === 'cancelled'
                  ? 'bg-warning-soft/60 border-warning/30 text-warning'
                  : displayCommand.status === 'completed'
                    ? 'bg-success-soft/70 border-success/30 text-success'
                    : 'bg-accent-soft/70 border-accent/30 text-primary hover:bg-accent-soft'
            }`}
          >
            {displayCommand.status === 'running' ? (
              <PulsingDot size="xs" />
            ) : displayCommand.status === 'failed' ? (
              <AlertTriangle className="w-3 h-3 text-danger shrink-0" />
            ) : displayCommand.status === 'cancelled' ? (
              <Ban className="w-3 h-3 text-warning shrink-0" />
            ) : (
              <CheckCircle2 className="w-3 h-3 text-success shrink-0" />
            )}
            <span className="truncate font-medium">{displayCommand.label}</span>
            {displayCommand.status === 'running' && displayCommand.progress !== undefined && (
              <span className="font-mono tabular-nums text-[10px] text-accent shrink-0">
                {Math.round(displayCommand.progress)}%
              </span>
            )}
            {extraCommandCount > 0 && (
              <span className="px-1 rounded bg-elevated text-accent font-mono text-[10px] shrink-0">
                +{extraCommandCount}
              </span>
            )}
            {displayCommand.status === 'running' && (
              <button
                type="button"
                disabled={displayCommand.cancelling}
                onClick={(e) => {
                  e.stopPropagation()
                  void cancelCommand(displayCommand.id)
                }}
                title={displayCommand.cancelling ? 'Cancelling task...' : 'Cancel task'}
                aria-label="Cancel task"
                className="ml-0.5 p-0.5 rounded text-secondary hover:text-danger hover:bg-danger-soft/70 disabled:opacity-40 transition-colors shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {openPopover === 'tasks' && activeCommands.length > 0 && (
            <div
              role="dialog"
              aria-label="Active tasks"
              className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-80 rounded-xl bg-surface border border-border shadow-2xl p-3 space-y-2 z-50"
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-border">
                <span className="text-xs font-semibold text-primary">
                  Active Tasks ({activeCommands.length})
                </span>
                {activeCommands.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void cancelAllCommands()}
                    className="text-[11px] font-medium text-danger hover:underline"
                  >
                    Cancel All
                  </button>
                )}
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {activeCommands.map((cmd) => (
                  <div
                    key={cmd.id}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-elevated/60 border border-border/60"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <PulsingDot size="xs" />
                      <span className="text-xs text-primary truncate" title={cmd.label}>
                        {cmd.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {cmd.progress !== undefined && (
                        <span className="font-mono text-[10px] text-accent">
                          {Math.round(cmd.progress)}%
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={cmd.cancelling}
                        onClick={() => void cancelCommand(cmd.id)}
                        title={cmd.cancelling ? 'Cancelling...' : 'Cancel task'}
                        aria-label={`Cancel ${cmd.label}`}
                        className="p-1 rounded text-secondary hover:text-danger hover:bg-danger-soft/70 disabled:opacity-40 transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          </>
        )}
      </div>

      {/* Right cluster: Container Health + Live Events + Disk Usage + Version */}
      <div className="flex items-center gap-1 min-w-0 justify-self-end max-w-full">
        {connected && (
          <>
            <button
              type="button"
              onClick={() => setActiveNav('containers')}
              title="View containers"
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md hover:bg-elevated/80 hover:text-primary transition-colors shrink-0"
            >
              <Box className="w-3 h-3 text-accent shrink-0" />
              <span>
                {health.running}/{health.total} running
              </span>
              {health.attentionCount > 0 && (
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    health.unhealthy > 0 ? 'text-danger' : 'text-warning'
                  }`}
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  {health.attentionCount}
                </span>
              )}
            </button>

            <div className={`relative shrink-0 ${displayCommand ? 'hidden xl:flex' : 'hidden lg:flex'}`}>
              <button
                type="button"
                onClick={() => setOpenPopover((prev) => (prev === 'events' ? null : 'events'))}
                aria-expanded={openPopover === 'events'}
                aria-haspopup="dialog"
                title="Recent Docker events"
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md transition-colors w-[175px] 2xl:w-[220px] justify-start ${
                  openPopover === 'events'
                    ? 'bg-elevated text-primary'
                    : 'hover:bg-elevated/80 hover:text-primary'
                }`}
              >
                <Activity className="w-3 h-3 text-accent shrink-0" />
                {latestEvent ? (
                  <span className="truncate">
                    {formatDockerEventSummary(latestEvent)} · {formatRelativeTime(latestEvent.time)}
                  </span>
                ) : (
                  <span className="text-muted">No recent events</span>
                )}
              </button>

              {openPopover === 'events' && (
                <div
                  role="dialog"
                  aria-label="Recent Docker events"
                  className="absolute right-0 bottom-full mb-1.5 w-80 rounded-xl bg-surface border border-border shadow-xl py-1.5 z-50"
                >
                  <div className="px-3 py-1 flex items-center justify-between border-b border-border">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-secondary">
                      Recent Docker Events
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPopover(null)
                        setActiveNav('activity')
                      }}
                      className="text-[10px] font-medium text-accent hover:underline"
                    >
                      Open Live Activity
                    </button>
                  </div>
                  <div className="max-h-60 overflow-y-auto">
                    {recentEvents.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-muted text-center">
                        No Docker events captured yet
                      </div>
                    ) : (
                      recentEvents.slice(0, 10).map((evt, idx) => {
                        const clickable = evt.type === 'container' && Boolean(evt.id)
                        return (
                          <button
                            key={`${evt.time}-${evt.type}-${evt.action}-${evt.id ?? idx}`}
                            type="button"
                            disabled={!clickable}
                            onClick={() => {
                              if (clickable && evt.id) {
                                setOpenPopover(null)
                                openContainerDetail(evt.id, 'logs')
                              }
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] ${
                              clickable
                                ? 'hover:bg-elevated text-primary cursor-pointer'
                                : 'text-secondary cursor-default'
                            }`}
                          >
                            <span className="truncate font-mono">{formatDockerEventSummary(evt)}</span>
                            <span className="text-[10px] text-muted shrink-0">
                              {formatRelativeTime(evt.time)}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {diskUsage && (
              <button
                type="button"
                onClick={() => setActiveNav('images')}
                title={diskTooltip}
                className="hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md hover:bg-elevated/80 hover:text-primary transition-colors shrink-0"
              >
                <HardDrive className="w-3 h-3 text-secondary shrink-0" />
                <span>{formatBytes(diskUsage.totalSize)}</span>
              </button>
            )}
          </>
        )}

        <span className="h-3.5 w-px bg-border mx-0.5 shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={toggleTerminalDrawer}
          aria-pressed={terminalDrawerOpen}
          aria-label="Toggle Terminal"
          title={terminalDrawerOpen ? 'Hide Terminal (Ctrl+`)' : 'Open Terminal (Ctrl+`)'}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md transition-colors shrink-0 ${
            terminalDrawerOpen
              ? 'bg-accent-soft text-accent'
              : 'hover:bg-elevated/80 hover:text-primary'
          }`}
        >
          <TerminalSquare className="w-3.5 h-3.5 shrink-0" />
          {activeHostTerminalCount > 0 && (
            <span className="w-1.5 h-1.5 rounded-full bg-success shrink-0" />
          )}
          {activeHostTerminalCount > 1 && (
            <span className="font-mono text-[10px] leading-none">{activeHostTerminalCount}</span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveNav('settings')}
          title={`Dockyard v${appVersion} — Open Settings`}
          className="font-mono text-[10px] text-muted hover:text-primary px-1.5 py-0.5 rounded-md hover:bg-elevated/80 transition-colors shrink-0"
        >
          v{appVersion}
        </button>
      </div>
    </footer>
  )
}
