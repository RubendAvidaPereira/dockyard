import React, { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  FileText,
  HardDrive,
  Layers,
  Play,
  RotateCw,
  Square,
  Terminal
} from 'lucide-react'
import type {
  ContainerSummary,
  EngineStatsSnapshot,
  ImageSummary,
  McpServerStatus,
  SystemInfo,
  VolumeSummary
} from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { queryKeys } from '@/hooks/useDockerQueries'
import { formatBytes, formatRelativeTime } from '@/utils/format'
import { Badge, Button, PulsingDot } from '@/components/ui'

interface ContainersActivityRowProps {
  containers: ContainerSummary[]
  latestStats: EngineStatsSnapshot | null
  images: ImageSummary[]
  volumes: VolumeSummary[]
  info?: SystemInfo
  mcpStatus?: McpServerStatus
}

export const ContainersActivityRow: React.FC<ContainersActivityRowProps> = ({
  containers,
  latestStats,
  images,
  volumes,
  info,
  mcpStatus
}) => {
  const queryClient = useQueryClient()
  const { setActiveNav, openContainerDetail, addToast, recentEvents } = useAppStore()
  const [filter, setFilter] = useState<'all' | 'running' | 'stopped'>('all')
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({})

  const statsById = useMemo(() => {
    const map = new Map<string, { cpuPercent: number; memoryUsage: number }>()
    if (latestStats) {
      for (const c of latestStats.containers) {
        map.set(c.id, { cpuPercent: c.cpuPercent, memoryUsage: c.memoryUsage })
      }
    }
    return map
  }, [latestStats])

  const filteredContainers = useMemo(() => {
    const sorted = [...containers].sort((a, b) => {
      if (a.state === 'running' && b.state !== 'running') return -1
      if (a.state !== 'running' && b.state === 'running') return 1
      return b.created - a.created
    })
    return sorted
      .filter((c) => {
        if (filter === 'running') return c.state === 'running'
        if (filter === 'stopped') return c.state !== 'running'
        return true
      })
      .slice(0, 6)
  }, [containers, filter])

  const runAction = async (
    c: ContainerSummary,
    action: 'start' | 'stop' | 'restart'
  ): Promise<void> => {
    setBusyIds((prev) => ({ ...prev, [c.id]: true }))
    try {
      if (action === 'start') await window.harbor.startContainer(c.id)
      else if (action === 'stop') await window.harbor.stopContainer(c.id)
      else await window.harbor.restartContainer(c.id)

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.containers }),
        queryClient.invalidateQueries({ queryKey: queryKeys.stacks }),
        queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo })
      ])
    } catch (err) {
      addToast({
        title: `Failed to ${action} ${c.name}`,
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setBusyIds((prev) => {
        const next = { ...prev }
        delete next[c.id]
        return next
      })
    }
  }

  const unusedImages = images.filter((i) => !i.inUse).length
  const unusedVolumes = volumes.filter((v) => !v.inUse).length

  const eventVariant = (action: string): 'success' | 'warning' | 'danger' | 'accent' | 'muted' => {
    const a = action.toLowerCase()
    if (a === 'start' || a === 'create' || a === 'pull' || a === 'unpause') return 'success'
    if (a === 'stop' || a === 'pause' || a === 'restart') return 'warning'
    if (a === 'die' || a === 'destroy' || a === 'kill' || a === 'remove') return 'danger'
    return 'accent'
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* Active & Recent Containers */}
      <div className="lg:col-span-2 rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-accent" />
            <h2 className="text-sm font-semibold text-primary">Active & Recent Containers</h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-0.5 bg-elevated/70 border border-border rounded-lg p-0.5">
              {(['all', 'running', 'stopped'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setFilter(tab)}
                  className={`px-2 py-0.5 text-[11px] rounded-md capitalize transition-colors ${
                    filter === tab
                      ? 'bg-accent text-on-accent font-semibold'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <Button size="sm" variant="ghost" onClick={() => setActiveNav('containers')}>
              View all
            </Button>
          </div>
        </div>

        {filteredContainers.length === 0 ? (
          <div className="py-10 text-center text-xs text-secondary">
            {containers.length === 0
              ? 'No containers found on this engine. Pull an image and run a container to get started.'
              : `No ${filter} containers found.`}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filteredContainers.map((c) => {
              const isRunning = c.state === 'running'
              const isBusy = Boolean(busyIds[c.id])
              const live = statsById.get(c.id)
              const firstPort = c.ports.find((p) => p.publicPort)

              return (
                <div
                  key={c.id}
                  className="py-2.5 flex items-center justify-between gap-3 hover:bg-elevated/35 px-2 rounded-lg transition-colors"
                >
                  <button
                    onClick={() => openContainerDetail(c.id, 'logs')}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    {isRunning ? (
                      <Play className="w-3.5 h-3.5 text-success shrink-0" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-muted shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-primary truncate">{c.name}</span>
                        {firstPort && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-elevated border border-border text-secondary shrink-0">
                            :{firstPort.publicPort}→{firstPort.privatePort}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-secondary font-mono truncate">{c.image}</div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    {live && isRunning && (
                      <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono px-2 py-0.5 rounded-md bg-elevated/70 border border-border text-secondary">
                        <span className="text-accent">{live.cpuPercent.toFixed(1)}%</span>
                        <span>·</span>
                        <span className="text-success">{formatBytes(live.memoryUsage)}</span>
                      </span>
                    )}

                    <Badge
                      variant={
                        isRunning ? 'success' : c.state === 'paused' ? 'warning' : 'muted'
                      }
                    >
                      {c.state}
                    </Badge>

                    <div className="flex items-center gap-1">
                      {isRunning ? (
                        <>
                          <button
                            disabled={isBusy}
                            onClick={() => runAction(c, 'stop')}
                            title="Stop container"
                            aria-label={`Stop ${c.name}`}
                            className="p-1 rounded-md hover:bg-danger-soft text-secondary hover:text-danger disabled:opacity-40 transition-colors"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                          <button
                            disabled={isBusy}
                            onClick={() => runAction(c, 'restart')}
                            title="Restart container"
                            aria-label={`Restart ${c.name}`}
                            className="p-1 rounded-md hover:bg-elevated text-secondary hover:text-primary disabled:opacity-40 transition-colors"
                          >
                            {isBusy ? <PulsingDot size="sm" /> : <RotateCw className="w-3.5 h-3.5" />}
                          </button>
                        </>
                      ) : (
                        <button
                          disabled={isBusy}
                          onClick={() => runAction(c, 'start')}
                          title="Start container"
                          aria-label={`Start ${c.name}`}
                          className="p-1 rounded-md hover:bg-success-soft text-secondary hover:text-success disabled:opacity-40 transition-colors"
                        >
                          <Play className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => openContainerDetail(c.id, 'logs')}
                        title="View logs"
                        aria-label={`View logs for ${c.name}`}
                        className="p-1 rounded-md hover:bg-elevated text-secondary hover:text-primary transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => openContainerDetail(c.id, 'terminal')}
                        title="Open terminal"
                        aria-label={`Open terminal for ${c.name}`}
                        className="p-1 rounded-md hover:bg-elevated text-secondary hover:text-primary transition-colors"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Live Activity & Engine Insights */}
      <div className="rounded-xl bg-surface border border-border p-4 flex flex-col justify-between min-w-0">
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-primary">Live Activity</h2>
            <span className="text-[11px] text-secondary font-mono">
              {recentEvents.length} event{recentEvents.length === 1 ? '' : 's'}
            </span>
          </div>

          {recentEvents.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-elevated/20 px-3 py-5 text-center text-xs text-secondary">
              Listening for live Docker engine events (container starts, stops, image pulls)...
            </div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {recentEvents.slice(0, 8).map((evt, idx) => (
                <div
                  key={`${evt.time}-${evt.id ?? idx}-${idx}`}
                  className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-md bg-elevated/40"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge variant={eventVariant(evt.action)}>{evt.action}</Badge>
                    <span className="text-primary truncate">{evt.type}</span>
                    {evt.id && (
                      <span className="text-[11px] font-mono text-secondary truncate">
                        {evt.id.slice(0, 12)}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-secondary shrink-0">
                    {formatRelativeTime(evt.time)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Engine Insights & Quick Cleanup */}
        <div className="mt-4 pt-3 border-t border-border space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
            Engine Insights
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              onClick={() => setActiveNav('images')}
              className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-elevated/50 hover:bg-elevated border border-border transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 text-secondary">
                <Layers className="w-3.5 h-3.5 text-accent" />
                Unused Img
              </span>
              <span className="font-mono font-semibold text-primary">{unusedImages}</span>
            </button>

            <button
              onClick={() => setActiveNav('volumes')}
              className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-elevated/50 hover:bg-elevated border border-border transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 text-secondary">
                <HardDrive className="w-3.5 h-3.5 text-warning" />
                Unused Vol
              </span>
              <span className="font-mono font-semibold text-primary">{unusedVolumes}</span>
            </button>
          </div>

          <div className="flex items-center justify-between text-[11px] text-secondary pt-1">
            <span>Storage: {info?.driver ?? '—'}</span>
            <span>
              MCP:{' '}
              <span className={mcpStatus?.running ? 'text-success font-medium' : 'text-muted'}>
                {mcpStatus?.running ? `:${mcpStatus.port}` : 'Off'}
              </span>
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
