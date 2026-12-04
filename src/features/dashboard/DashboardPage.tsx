import React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpCircle,
  Blocks,
  Box,
  Cpu,
  HardDrive,
  Layers,
  MemoryStick,
  Network,
  RefreshCw,
  Search
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import {
  queryKeys,
  useContainers,
  useDiskUsage,
  useEngineStatus,
  useImages,
  useMcpStatus,
  useNetworks,
  useStacks,
  useSystemInfo,
  useVolumes
} from '@/hooks/useDockerQueries'
import { useEngineStatsHistory } from '@/hooks/useEngineStatsHistory'
import { useEngineUpdater } from '@/hooks/useEngineUpdater'
import { formatBytes } from '@/utils/format'
import { Badge, Button } from '@/components/ui'
import { LiveTelemetryCharts } from '@/features/dashboard/components/LiveTelemetryCharts'
import { ResourceChartsRow } from '@/features/dashboard/components/ResourceChartsRow'
import { ContainersActivityRow } from '@/features/dashboard/components/ContainersActivityRow'

export const Dashboard: React.FC = () => {
  const queryClient = useQueryClient()
  const { setActiveNav, setCommandPaletteOpen } = useAppStore()
  const { data: engineStatus } = useEngineStatus()
  const connected = engineStatus?.connected ?? false

  const { data: info, isFetching: infoFetching } = useSystemInfo(connected)
  const { data: df } = useDiskUsage(connected)
  const { data: containers = [] } = useContainers(connected)
  const { data: stacks = [] } = useStacks(connected)
  const { data: images = [] } = useImages(connected)
  const { data: volumes = [] } = useVolumes(connected)
  const { data: networks = [] } = useNetworks(connected)
  const { data: mcpStatus } = useMcpStatus()
  const {
    isBusy: engineUpdateBusy,
    shouldShowBadge: engineUpdateBadge,
    targetVersion: engineTargetVersion,
    setModalOpen: setEngineUpdateModalOpen
  } = useEngineUpdater()

  const runningContainers = containers.filter((c) => c.state === 'running')
  const pausedContainers = containers.filter((c) => c.state === 'paused')
  const stoppedContainers = Math.max(
    0,
    containers.length - runningContainers.length - pausedContainers.length
  )
  const runningStacks = stacks.filter((s) => s.status === 'running' || s.status === 'partial')
  const unusedImages = images.filter((i) => !i.inUse).length
  const unusedVolumes = volumes.filter((v) => !v.inUse).length
  const connectedEndpoints = networks.reduce((sum, n) => sum + n.containers.length, 0)

  const { history, latest, isLoading, paused, setPaused } = useEngineStatsHistory(
    connected,
    info?.memTotal ?? 0,
    3000
  )

  const handleRefresh = (): void => {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo }),
      queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage }),
      queryClient.invalidateQueries({ queryKey: queryKeys.containers }),
      queryClient.invalidateQueries({ queryKey: queryKeys.stacks }),
      queryClient.invalidateQueries({ queryKey: queryKeys.images }),
      queryClient.invalidateQueries({ queryKey: queryKeys.volumes }),
      queryClient.invalidateQueries({ queryKey: queryKeys.networks })
    ])
  }

  const totalContainers = Math.max(1, containers.length)
  const runPct = (runningContainers.length / totalContainers) * 100
  const pausePct = (pausedContainers.length / totalContainers) * 100

  return (
    <div className="p-6 space-y-5 max-w-7xl mx-auto">
      {/* Hero Engine Header */}
      <div className="rounded-2xl bg-surface border border-border p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5 mb-1">
            <h1 className="text-lg font-semibold text-primary">
              {info?.name ?? 'Docker Engine'}
            </h1>
            <Badge variant="success">
              <span className="w-1.5 h-1.5 rounded-full bg-success" />
              {engineStatus?.targetLabel}
            </Badge>
            {mcpStatus?.running && (
              <Badge variant="accent">MCP :{mcpStatus.port}</Badge>
            )}
            {(engineUpdateBusy || engineUpdateBadge) && (
              <button
                type="button"
                onClick={() => setEngineUpdateModalOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-accent-soft text-accent border border-accent/35 hover:bg-accent/20 transition-colors"
                title={
                  engineUpdateBusy
                    ? 'Docker Engine update in progress'
                    : `Docker Engine v${engineTargetVersion} available`
                }
              >
                {engineUpdateBusy ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span>Updating Engine...</span>
                  </>
                ) : (
                  <>
                    <ArrowUpCircle className="w-3 h-3" />
                    <span>Engine v{engineTargetVersion} available</span>
                  </>
                )}
              </button>
            )}
          </div>
          <p className="text-xs text-secondary">
            Docker v{info?.serverVersion ?? '—'} · API {info?.apiVersion ?? '—'} ·{' '}
            {info?.os ?? '—'} ({info?.architecture ?? '—'}) · Driver {info?.driver ?? '—'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
          <div className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-elevated/60 border border-border">
            <Cpu className="w-3.5 h-3.5 text-accent" />
            <span>{info?.cpus ?? 0} CPUs</span>
          </div>
          <div className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-elevated/60 border border-border">
            <MemoryStick className="w-3.5 h-3.5 text-accent" />
            <span>{formatBytes(info?.memTotal ?? 0)} RAM</span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            className="h-8 !py-0"
            onClick={() => setCommandPaletteOpen(true)}
            title="Open Command Palette (Ctrl+K)"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Search</span>
            <kbd className="text-[10px] leading-none font-mono px-1.5 py-0.5 rounded bg-surface border border-border text-secondary">
              Ctrl+K
            </kbd>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="h-8 w-8 !p-0"
            onClick={handleRefresh}
            title="Refresh telemetry"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${infoFetching ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* 5 Enhanced KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <button
          onClick={() => setActiveNav('containers')}
          className="text-left rounded-xl bg-surface hover:bg-elevated/50 border border-border p-4 transition-colors"
        >
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-medium text-secondary">Containers</span>
            <Box className="w-4 h-4 text-accent" />
          </div>
          <div className="text-2xl font-semibold text-primary">{containers.length}</div>
          <div className="text-xs text-secondary mt-1">
            <span className="text-success font-medium">{runningContainers.length} running</span> ·{' '}
            {stoppedContainers} stopped
          </div>
          <div className="mt-2.5 h-1.5 rounded-full bg-elevated overflow-hidden flex">
            {containers.length > 0 && (
              <>
                <div className="bg-success h-full" style={{ width: `${runPct}%` }} />
                <div className="bg-warning h-full" style={{ width: `${pausePct}%` }} />
              </>
            )}
          </div>
        </button>

        <button
          onClick={() => setActiveNav('stacks')}
          className="text-left rounded-xl bg-surface hover:bg-elevated/50 border border-border p-4 transition-colors"
        >
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-medium text-secondary">Stacks</span>
            <Blocks className="w-4 h-4 text-accent" />
          </div>
          <div className="text-2xl font-semibold text-primary">{stacks.length}</div>
          <div className="text-xs text-secondary mt-1">
            <span className="text-success font-medium">{runningStacks.length} active</span> ·{' '}
            {stacks.filter((s) => s.autoStart).length} auto-launch
          </div>
        </button>

        <button
          onClick={() => setActiveNav('images')}
          className="text-left rounded-xl bg-surface hover:bg-elevated/50 border border-border p-4 transition-colors"
        >
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-medium text-secondary">Images</span>
            <Layers className="w-4 h-4 text-accent" />
          </div>
          <div className="text-2xl font-semibold text-primary">{images.length}</div>
          <div className="text-xs text-secondary mt-1">
            {formatBytes(df?.imagesSize ?? 0)} ·{' '}
            <span className={unusedImages > 0 ? 'text-warning font-medium' : ''}>
              {unusedImages} unused
            </span>
          </div>
        </button>

        <button
          onClick={() => setActiveNav('volumes')}
          className="text-left rounded-xl bg-surface hover:bg-elevated/50 border border-border p-4 transition-colors"
        >
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-medium text-secondary">Volumes</span>
            <HardDrive className="w-4 h-4 text-accent" />
          </div>
          <div className="text-2xl font-semibold text-primary">{volumes.length}</div>
          <div className="text-xs text-secondary mt-1">
            {formatBytes(df?.volumesSize ?? 0)} ·{' '}
            <span className={unusedVolumes > 0 ? 'text-warning font-medium' : ''}>
              {unusedVolumes} unused
            </span>
          </div>
        </button>

        <button
          onClick={() => setActiveNav('networks')}
          className="text-left rounded-xl bg-surface hover:bg-elevated/50 border border-border p-4 transition-colors"
        >
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-medium text-secondary">Networks</span>
            <Network className="w-4 h-4 text-accent" />
          </div>
          <div className="text-2xl font-semibold text-primary">{networks.length}</div>
          <div className="text-xs text-secondary mt-1">
            {connectedEndpoints} connected endpoint{connectedEndpoints === 1 ? '' : 's'}
          </div>
        </button>
      </div>

      {/* Live Cluster Telemetry Area Charts */}
      <LiveTelemetryCharts
        history={history}
        latest={latest}
        runningContainers={runningContainers.length}
        memTotalBytes={info?.memTotal ?? 0}
        isLoading={isLoading}
        paused={paused}
        onTogglePause={() => setPaused((p) => !p)}
      />

      {/* Resource Breakdown Donuts + Top Consumers / Largest Images */}
      <ResourceChartsRow
        df={df}
        containers={containers}
        stacks={stacks}
        images={images}
        latestStats={latest}
      />

      {/* Active & Recent Containers + Live Activity Feed */}
      <ContainersActivityRow
        containers={containers}
        latestStats={latest}
        images={images}
        volumes={volumes}
        info={info}
        mcpStatus={mcpStatus}
      />
    </div>
  )
}
