import React, { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  Blocks,
  Check,
  ExternalLink,
  Globe,
  HardDrive,
  Monitor,
  Network,
  Play,
  RotateCw,
  ScrollText,
  Server,
  Settings,
  Square,
  TerminalSquare,
  Zap
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import type {
  ContainerSummary,
  DockerConnectionConfig,
  DockerEngineStatus,
  DockerEventMessage,
  NetworkSummary,
  SshEngineTarget,
  StackSummary,
  WslDistroInfo
} from '@/domain/types'
import { queryKeys } from '@/hooks/useDockerQueries'
import { formatRelativeTime } from '@/utils/format'
import { Badge, Button, PulsingDot } from '@/components/ui'

/* -------------------------------------------------------------------------- */
/* 1. Stacks Overview Widget                                                  */
/* -------------------------------------------------------------------------- */

interface StacksOverviewWidgetProps {
  stacks: StackSummary[]
  maxItems?: number
}

export const StacksOverviewWidget: React.FC<StacksOverviewWidgetProps> = ({
  stacks,
  maxItems = 6
}) => {
  const queryClient = useQueryClient()
  const { setActiveNav, addToast } = useAppStore()
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({})

  const sortedStacks = useMemo(() => {
    const rank = (status: StackSummary['status']): number => {
      if (status === 'running' || status === 'deploying') return 0
      if (status === 'partial') return 1
      if (status === 'error') return 2
      return 3
    }
    return [...stacks]
      .sort((a, b) => rank(a.status) - rank(b.status) || a.name.localeCompare(b.name))
      .slice(0, maxItems)
  }, [stacks, maxItems])

  const runStackAction = async (
    stack: StackSummary,
    action: 'start' | 'stop' | 'restart'
  ): Promise<void> => {
    setBusyIds((prev) => ({ ...prev, [stack.id]: true }))
    try {
      if (action === 'start') await window.harbor.startStack(stack.id)
      else if (action === 'stop') await window.harbor.stopStack(stack.id)
      else await window.harbor.restartStack(stack.id)

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.stacks }),
        queryClient.invalidateQueries({ queryKey: queryKeys.containers })
      ])
    } catch (err) {
      addToast({
        title: `Failed to ${action} stack ${stack.name}`,
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setBusyIds((prev) => {
        const next = { ...prev }
        delete next[stack.id]
        return next
      })
    }
  }

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Blocks className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-semibold text-primary truncate">Stacks Overview</h2>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setActiveNav('stacks')}>
          View all
        </Button>
      </div>

      {sortedStacks.length === 0 ? (
        <div className="flex-1 flex items-center justify-center py-8 text-center text-xs text-secondary">
          No Compose stacks detected.
        </div>
      ) : (
        <div className="divide-y divide-border">
          {sortedStacks.map((s) => {
            const isActive = s.status === 'running' || s.status === 'partial'
            const isBusy = Boolean(busyIds[s.id]) || s.status === 'deploying'
            return (
              <div
                key={s.id}
                className="py-2 flex items-center justify-between gap-2 hover:bg-elevated/35 px-1.5 rounded-lg transition-colors"
              >
                <button
                  type="button"
                  onClick={() => setActiveNav('stacks')}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-primary truncate">{s.name}</span>
                    {s.autoStart && (
                      <span title="Auto-launch enabled" className="text-accent shrink-0">
                        <Zap className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-secondary font-mono">
                    {s.runningCount}/{s.totalCount} services
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Badge
                    variant={
                      s.status === 'running'
                        ? 'success'
                        : s.status === 'partial' || s.status === 'deploying'
                          ? 'warning'
                          : s.status === 'error'
                            ? 'danger'
                            : 'muted'
                    }
                  >
                    {s.status}
                  </Badge>

                  {isActive ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runStackAction(s, 'stop')}
                        title="Stop stack"
                        aria-label={`Stop ${s.name}`}
                        className="p-1 rounded-md hover:bg-danger-soft text-secondary hover:text-danger disabled:opacity-40 transition-colors"
                      >
                        <Square className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runStackAction(s, 'restart')}
                        title="Restart stack"
                        aria-label={`Restart ${s.name}`}
                        className="p-1 rounded-md hover:bg-elevated text-secondary hover:text-primary disabled:opacity-40 transition-colors"
                      >
                        {isBusy ? <PulsingDot size="xs" /> : <RotateCw className="w-3 h-3" />}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => runStackAction(s, 'start')}
                      title="Start stack"
                      aria-label={`Start ${s.name}`}
                      className="p-1 rounded-md hover:bg-success-soft text-secondary hover:text-success disabled:opacity-40 transition-colors"
                    >
                      {isBusy ? <PulsingDot size="xs" /> : <Play className="w-3 h-3" />}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. Exposed Ports Widget                                                    */
/* -------------------------------------------------------------------------- */

interface ExposedPortsWidgetProps {
  containers: ContainerSummary[]
  maxItems?: number
}

export const ExposedPortsWidget: React.FC<ExposedPortsWidgetProps> = ({
  containers,
  maxItems = 8
}) => {
  const { openContainerDetail, setActiveNav } = useAppStore()

  const portMappings = useMemo(() => {
    const seen = new Set<string>()
    const rows: Array<{
      key: string
      containerId: string
      containerName: string
      running: boolean
      publicPort: number
      privatePort: number
      protocol: string
    }> = []

    for (const c of containers) {
      for (const p of c.ports) {
        if (!p.publicPort) continue
        const key = `${c.id}:${p.publicPort}:${p.privatePort}:${p.type}`
        if (seen.has(key)) continue
        seen.add(key)
        rows.push({
          key,
          containerId: c.id,
          containerName: c.name,
          running: c.state === 'running',
          publicPort: p.publicPort,
          privatePort: p.privatePort,
          protocol: p.type
        })
      }
    }

    return rows
      .sort(
        (a, b) =>
          Number(b.running) - Number(a.running) ||
          a.publicPort - b.publicPort ||
          a.containerName.localeCompare(b.containerName)
      )
      .slice(0, maxItems)
  }, [containers, maxItems])

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-semibold text-primary truncate">Exposed Ports</h2>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setActiveNav('containers')}>
          Containers
        </Button>
      </div>

      {portMappings.length === 0 ? (
        <div className="flex-1 flex items-center justify-center py-8 text-center text-xs text-secondary">
          No published host ports found.
        </div>
      ) : (
        <div className="divide-y divide-border">
          {portMappings.map((item) => (
            <div
              key={item.key}
              className="py-2 flex items-center justify-between gap-2 hover:bg-elevated/35 px-1.5 rounded-lg transition-colors"
            >
              <button
                type="button"
                onClick={() => openContainerDetail(item.containerId, 'logs')}
                className="flex items-center gap-2 min-w-0 flex-1 text-left"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    item.running ? 'bg-success' : 'bg-muted'
                  }`}
                />
                <span className="text-xs font-medium text-primary truncate">
                  {item.containerName}
                </span>
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-elevated border border-border text-primary">
                  :{item.publicPort} → {item.privatePort}/{item.protocol}
                </span>
                {item.running && (
                  <button
                    type="button"
                    onClick={() => void window.harbor.openExternal(`http://localhost:${item.publicPort}`)}
                    title={`Open http://localhost:${item.publicPort}`}
                    aria-label={`Open localhost:${item.publicPort}`}
                    className="p-1 rounded-md hover:bg-elevated text-secondary hover:text-accent transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. Recent Events Widget                                                    */
/* -------------------------------------------------------------------------- */

interface RecentEventsWidgetProps {
  events: DockerEventMessage[]
  containers: ContainerSummary[]
  maxItems?: number
}

function eventBadgeVariant(
  action: string
): 'success' | 'warning' | 'danger' | 'accent' | 'muted' {
  const a = action.toLowerCase()
  if (a === 'start' || a === 'create' || a === 'pull' || a === 'unpause') return 'success'
  if (a === 'stop' || a === 'pause' || a === 'restart') return 'warning'
  if (a === 'die' || a === 'destroy' || a === 'kill' || a === 'remove') return 'danger'
  return 'accent'
}

export const RecentEventsWidget: React.FC<RecentEventsWidgetProps> = ({
  events,
  containers,
  maxItems = 6
}) => {
  const { setActiveNav } = useAppStore()

  const containerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of containers) {
      map.set(c.id, c.name)
      if (c.shortId) map.set(c.shortId, c.name)
    }
    return map
  }, [containers])

  const recent = events.slice(0, maxItems)

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-semibold text-primary truncate">Recent Events</h2>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setActiveNav('activity')}>
          View all
        </Button>
      </div>

      {recent.length === 0 ? (
        <div className="flex-1 flex items-center justify-center py-8 text-center text-xs text-secondary">
          Listening for Docker engine events...
        </div>
      ) : (
        <div className="divide-y divide-border">
          {recent.map((evt, index) => {
            const targetName = evt.id
              ? (containerNameById.get(evt.id) ??
                containerNameById.get(evt.id.slice(0, 12)) ??
                evt.id.slice(0, 12))
              : 'engine'
            return (
              <div
                key={`${evt.type}-${evt.action}-${evt.id ?? 'none'}-${evt.time}-${index}`}
                className="py-2 flex items-center justify-between gap-2 px-1"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Badge variant={eventBadgeVariant(evt.action)}>{evt.action}</Badge>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-primary truncate">{targetName}</div>
                    <div className="text-[10px] text-secondary uppercase tracking-wide">
                      {evt.type}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-secondary shrink-0">
                  {evt.time ? formatRelativeTime(evt.time) : '—'}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 4. Networks Overview Widget                                                */
/* -------------------------------------------------------------------------- */

interface NetworksOverviewWidgetProps {
  networks: NetworkSummary[]
  maxItems?: number
}

export const NetworksOverviewWidget: React.FC<NetworksOverviewWidgetProps> = ({
  networks,
  maxItems = 6
}) => {
  const { setActiveNav } = useAppStore()

  const sortedNetworks = useMemo(
    () =>
      [...networks]
        .sort((a, b) => b.containers.length - a.containers.length || a.name.localeCompare(b.name))
        .slice(0, maxItems),
    [networks, maxItems]
  )

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Network className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-semibold text-primary truncate">Networks Overview</h2>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setActiveNav('networks')}>
          Manage
        </Button>
      </div>

      {sortedNetworks.length === 0 ? (
        <div className="flex-1 flex items-center justify-center py-8 text-center text-xs text-secondary">
          No Docker networks found.
        </div>
      ) : (
        <div className="divide-y divide-border">
          {sortedNetworks.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => setActiveNav('networks')}
              className="w-full py-2 px-1.5 flex items-center justify-between gap-2 hover:bg-elevated/35 rounded-lg transition-colors text-left"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-medium text-primary truncate">{n.name}</span>
                  {n.internal && <Badge variant="warning">internal</Badge>}
                </div>
                <div className="text-[11px] text-secondary font-mono truncate">
                  {n.driver}
                  {n.subnet ? ` · ${n.subnet}` : ''}
                </div>
              </div>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-elevated border border-border text-secondary shrink-0">
                {n.containers.length} attached
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 5. Quick Actions Widget                                                    */
/* -------------------------------------------------------------------------- */

export const QuickActionsWidget: React.FC<{ span?: number }> = ({ span = 20 }) => {
  const { setActiveNav, openHostTerminal, openLogs } = useAppStore()

  const actions = [
    {
      label: 'Host Terminal',
      description: 'Open shell drawer',
      icon: <TerminalSquare className="w-4 h-4 text-accent" />,
      onClick: () => openHostTerminal()
    },
    {
      label: 'Container Logs',
      description: 'Multi-container stream',
      icon: <ScrollText className="w-4 h-4 text-success" />,
      onClick: () => openLogs({ mode: 'live' })
    },
    {
      label: 'Stacks',
      description: 'Compose services',
      icon: <Blocks className="w-4 h-4 text-accent" />,
      onClick: () => setActiveNav('stacks')
    },
    {
      label: 'Volumes',
      description: 'Inspect data mounts',
      icon: <HardDrive className="w-4 h-4 text-warning" />,
      onClick: () => setActiveNav('volumes')
    },
    {
      label: 'Hosts & SSH',
      description: 'Switch Docker targets',
      icon: <Server className="w-4 h-4 text-accent" />,
      onClick: () => setActiveNav('hosts')
    },
    {
      label: 'Settings',
      description: 'Daemon, MCP & theme',
      icon: <Settings className="w-4 h-4 text-secondary" />,
      onClick: () => setActiveNav('settings')
    }
  ]

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center gap-2 mb-3">
        <Zap className="w-4 h-4 text-accent shrink-0" />
        <h2 className="text-sm font-semibold text-primary truncate">Quick Actions</h2>
      </div>

      <div
        className={`grid gap-2 flex-1 ${
          span <= 15 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
        }`}
      >
        {actions.map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={item.onClick}
            className="flex items-center gap-2.5 p-2.5 rounded-lg bg-elevated/45 hover:bg-elevated border border-border text-left transition-colors min-w-0"
          >
            <div className="p-1.5 rounded-md bg-surface border border-border shrink-0">
              {item.icon}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-primary truncate">{item.label}</div>
              <div className="text-[11px] text-secondary truncate">{item.description}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 6. Host Switcher Widget                                                    */
/* -------------------------------------------------------------------------- */

export interface HostSwitcherWidgetProps {
  engineStatus?: DockerEngineStatus
  sshTargets?: SshEngineTarget[]
  wslDistros?: WslDistroInfo[]
  supportsWsl?: boolean
  isLinux?: boolean
}

interface HostTargetOption {
  key: string
  label: string
  subtitle: string
  kind: 'local' | 'wsl' | 'ssh'
  active: boolean
  statusBadge?: { label: string; variant: 'success' | 'muted' }
  config: DockerConnectionConfig
}

export const HostSwitcherWidget: React.FC<HostSwitcherWidgetProps> = ({
  engineStatus,
  sshTargets = [],
  wslDistros = [],
  supportsWsl = false,
  isLinux = false
}) => {
  const queryClient = useQueryClient()
  const { setActiveNav, addToast } = useAppStore()
  const [switchingKey, setSwitchingKey] = useState<string | null>(null)

  const handleSwitchHost = async (opt: HostTargetOption): Promise<void> => {
    setSwitchingKey(opt.key)
    try {
      const next = await window.harbor.switchEngine(opt.config)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo })
      ])
      if (next.connected) {
        addToast({
          title: 'Engine switched',
          description: `Connected to ${next.targetLabel}`,
          variant: 'success'
        })
      } else if (!next.sshPassphraseRequired) {
        addToast({
          title: 'Connection failed',
          description: next.error || `Could not reach ${opt.label}`,
          variant: 'warning'
        })
      }
    } catch (err) {
      addToast({
        title: 'Switch error',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setSwitchingKey(null)
    }
  }

  const options = useMemo<HostTargetOption[]>(() => {
    const items: HostTargetOption[] = [
      {
        key: 'local:auto',
        label: 'Local Computer (Auto)',
        subtitle: isLinux ? '/var/run/docker.sock or Rootless' : 'Windows pipe first, then WSL2',
        kind: 'local',
        active: engineStatus?.mode === 'auto',
        config: { mode: 'auto' }
      },
      isLinux
        ? {
            key: 'local:unix',
            label: 'Linux Unix Socket',
            subtitle: '/var/run/docker.sock',
            kind: 'local',
            active: engineStatus?.mode === 'unix',
            config: { mode: 'unix' }
          }
        : {
            key: 'local:windows',
            label: 'Local Windows Engine',
            subtitle: '//./pipe/docker_engine',
            kind: 'local',
            active: engineStatus?.mode === 'windows',
            config: { mode: 'windows' }
          }
    ]

    if (supportsWsl) {
      for (const distro of wslDistros) {
        items.push({
          key: `wsl:${distro.name}`,
          label: distro.name,
          subtitle: 'WSL2 Distribution',
          kind: 'wsl',
          active: engineStatus?.mode === 'wsl' && engineStatus?.wslDistro === distro.name,
          statusBadge: {
            label:
              distro.state === 'Stopped'
                ? 'stopped'
                : distro.hasDockerSocket
                  ? 'ready'
                  : 'no sock',
            variant: distro.hasDockerSocket ? 'success' : 'muted'
          },
          config: { mode: 'wsl', wslDistro: distro.name }
        })
      }
    }

    for (const target of sshTargets) {
      items.push({
        key: `ssh:${target.id}`,
        label: target.name,
        subtitle: target.url,
        kind: 'ssh',
        active: engineStatus?.mode === 'ssh' && engineStatus?.sshTargetId === target.id,
        config: {
          mode: 'ssh',
          sshTargetId: target.id,
          sshHost: target.url,
          sshAuthMethod: target.authMethod ?? 'key',
          sshIdentityFile: target.identityFile,
          sshRemoteSocket: target.remoteSocket
        }
      })
    }

    return items
  }, [engineStatus, isLinux, supportsWsl, wslDistros, sshTargets])

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Server className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-semibold text-primary truncate">Host Switcher</h2>
          {engineStatus && (
            <Badge variant={engineStatus.connected ? 'success' : 'muted'}>
              {engineStatus.connected ? engineStatus.targetLabel : 'Disconnected'}
            </Badge>
          )}
        </div>
        <button
          type="button"
          onClick={() => setActiveNav('hosts')}
          className="text-[11px] text-accent hover:underline inline-flex items-center gap-1 shrink-0"
        >
          Manage <ExternalLink className="w-3 h-3" />
        </button>
      </div>

      <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
        {options.map((opt) => {
          const busy = switchingKey === opt.key
          return (
            <button
              key={opt.key}
              type="button"
              disabled={switchingKey !== null}
              onClick={() => void handleSwitchHost(opt)}
              className={`w-full flex items-center justify-between gap-2.5 p-2 rounded-lg border text-left transition-colors min-w-0 ${
                opt.active
                  ? 'bg-accent-soft/45 border-accent/55 text-primary'
                  : 'bg-elevated/40 hover:bg-elevated border-border text-secondary hover:text-primary'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="p-1.5 rounded-md bg-surface border border-border shrink-0">
                  {opt.kind === 'local' ? (
                    <Monitor className="w-3.5 h-3.5 text-accent" />
                  ) : opt.kind === 'wsl' ? (
                    <TerminalSquare className="w-3.5 h-3.5 text-accent" />
                  ) : (
                    <Server className="w-3.5 h-3.5 text-accent" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-primary truncate">{opt.label}</span>
                    {opt.statusBadge && (
                      <Badge variant={opt.statusBadge.variant}>{opt.statusBadge.label}</Badge>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-secondary truncate">{opt.subtitle}</div>
                </div>
              </div>

              <div className="shrink-0">
                {busy ? (
                  <PulsingDot size="xs" />
                ) : opt.active ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent">
                    <Check className="w-3.5 h-3.5" />
                    Active
                  </span>
                ) : null}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
