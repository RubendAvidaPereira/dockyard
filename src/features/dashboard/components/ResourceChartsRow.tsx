import React, { useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import { Blocks, HardDrive, Layers, PieChart as PieIcon } from 'lucide-react'
import type {
  ContainerSummary,
  EngineStatsSnapshot,
  ImageSummary,
  StackSummary,
  SystemDiskUsage
} from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { formatBytes } from '@/utils/format'
import { Badge } from '@/components/ui'

interface ResourceChartsRowProps {
  df?: SystemDiskUsage
  containers: ContainerSummary[]
  stacks: StackSummary[]
  images: ImageSummary[]
  latestStats: EngineStatsSnapshot | null
}

interface PieTooltipProps {
  active?: boolean
  payload?: Array<{
    name: string
    value: number
    payload: { color: string; formatted?: string }
  }>
}

const DonutTooltip: React.FC<PieTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null
  const item = payload[0]
  return (
    <div
      className="bg-surface/95 backdrop-blur-md border border-border/90 rounded-xl px-3 py-2 text-xs"
      style={{ boxShadow: 'var(--tooltip-shadow)' }}
    >
      <div className="flex items-center gap-2">
        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.payload.color }} />
        <span className="text-secondary">{item.name}:</span>
        <span className="font-mono font-semibold text-primary">
          {item.payload.formatted ?? item.value}
        </span>
      </div>
    </div>
  )
}

interface BarTooltipProps {
  active?: boolean
  payload?: Array<{
    payload: {
      fullName: string
      displayValue: string
      subtitle?: string
    }
  }>
}

const HorizontalBarTooltip: React.FC<BarTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null
  const item = payload[0].payload
  return (
    <div
      className="bg-surface/95 backdrop-blur-md border border-border/90 rounded-xl px-3 py-2 text-xs max-w-xs"
      style={{ boxShadow: 'var(--tooltip-shadow)' }}
    >
      <div className="font-medium text-primary truncate">{item.fullName}</div>
      {item.subtitle && <div className="text-[11px] text-secondary truncate">{item.subtitle}</div>}
      <div className="font-mono font-semibold text-accent mt-0.5">{item.displayValue}</div>
    </div>
  )
}

export interface DiskBreakdownWidgetProps {
  df?: SystemDiskUsage
  images: ImageSummary[]
}

export const DiskBreakdownWidget: React.FC<DiskBreakdownWidgetProps> = ({ df, images }) => {
  const { setActiveNav } = useAppStore()

  const diskData = useMemo(() => {
    const items = [
      { name: 'Images', value: df?.imagesSize ?? 0, color: 'var(--accent)' },
      { name: 'Containers', value: df?.containersSize ?? 0, color: 'var(--success)' },
      { name: 'Volumes', value: df?.volumesSize ?? 0, color: 'var(--warning)' },
      { name: 'Build Cache', value: df?.buildCacheSize ?? 0, color: 'var(--muted)' }
    ].map((d) => ({
      ...d,
      formatted: formatBytes(d.value)
    }))
    return items
  }, [df])

  const nonZeroDisk = diskData.filter((d) => d.value > 0)
  const totalDisk = df?.totalSize ?? 0
  const unusedImagesCount = images.filter((i) => !i.inUse).length

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <HardDrive className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-semibold text-primary truncate">Disk Breakdown</h2>
        </div>
        <span className="text-xs font-mono text-accent shrink-0">{formatBytes(totalDisk)}</span>
      </div>

      <div className="relative h-40 shrink-0 w-full min-w-0 overflow-hidden">
        {nonZeroDisk.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-secondary">
            No disk usage reported
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={160} minWidth={0}>
            <PieChart>
              <Pie
                data={nonZeroDisk}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={46}
                outerRadius={66}
                paddingAngle={3}
                stroke="none"
                isAnimationActive={false}
              >
                {nonZeroDisk.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip content={<DonutTooltip />} />
            </PieChart>
          </ResponsiveContainer>
        )}
        {nonZeroDisk.length > 0 && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-[10px] text-secondary uppercase tracking-wider">Total</span>
            <span className="text-xs font-semibold font-mono text-primary">
              {formatBytes(totalDisk)}
            </span>
          </div>
        )}
      </div>

      <div className="mt-2 space-y-1.5 text-xs">
        {diskData.map((d) => {
          const pct = totalDisk > 0 ? Math.round((d.value / totalDisk) * 100) : 0
          return (
            <div key={d.name} className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-secondary">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: d.color }}
                />
                <span>{d.name}</span>
              </div>
              <div className="flex items-center gap-2 font-mono">
                <span className="text-primary">{d.formatted}</span>
                <span className="text-[11px] text-secondary w-8 text-right">{pct}%</span>
              </div>
            </div>
          )
        })}
      </div>

      {unusedImagesCount > 0 && (
        <button
          type="button"
          onClick={() => setActiveNav('images')}
          className="mt-3 pt-2 border-t border-border text-[11px] text-accent hover:underline text-left"
        >
          {unusedImagesCount} unused image{unusedImagesCount === 1 ? '' : 's'} can be pruned →
        </button>
      )}
    </div>
  )
}

export interface ContainerHealthWidgetProps {
  containers: ContainerSummary[]
  stacks: StackSummary[]
}

export const ContainerHealthWidget: React.FC<ContainerHealthWidgetProps> = ({
  containers,
  stacks
}) => {
  const { setActiveNav } = useAppStore()

  const healthData = useMemo(() => {
    const running = containers.filter((c) => c.state === 'running').length
    const paused = containers.filter((c) => c.state === 'paused').length
    const stopped = containers.filter((c) => c.state === 'exited' || c.state === 'created').length
    const other = Math.max(0, containers.length - running - paused - stopped)

    return [
      { name: 'Running', value: running, color: 'var(--success)' },
      { name: 'Paused', value: paused, color: 'var(--warning)' },
      { name: 'Stopped', value: stopped, color: 'var(--muted)' },
      { name: 'Other', value: other, color: 'var(--danger)' }
    ].filter((d) => d.value > 0)
  }, [containers])

  const runningCount = containers.filter((c) => c.state === 'running').length

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <PieIcon className="w-4 h-4 text-success shrink-0" />
          <h2 className="text-sm font-semibold text-primary truncate">
            Container &amp; Stack Health
          </h2>
        </div>
        <span className="text-xs font-mono text-secondary shrink-0">
          {runningCount}/{containers.length} up
        </span>
      </div>

      <div className="relative h-40 shrink-0 w-full min-w-0 overflow-hidden">
        {containers.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-secondary">
            No containers present
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={160} minWidth={0}>
            <PieChart>
              <Pie
                data={healthData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={46}
                outerRadius={66}
                paddingAngle={3}
                stroke="none"
                isAnimationActive={false}
              >
                {healthData.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip content={<DonutTooltip />} />
            </PieChart>
          </ResponsiveContainer>
        )}
        {containers.length > 0 && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-sm font-semibold font-mono text-primary">
              {runningCount}/{containers.length}
            </span>
            <span className="text-[10px] text-secondary">Running</span>
          </div>
        )}
      </div>

      <div className="mt-2 pt-2.5 border-t border-border flex-1 flex flex-col">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-secondary inline-flex items-center gap-1.5">
            <Blocks className="w-3.5 h-3.5 text-accent" />
            Stacks ({stacks.length})
          </span>
          <button
            type="button"
            onClick={() => setActiveNav('stacks')}
            className="text-[11px] text-accent hover:underline"
          >
            Manage
          </button>
        </div>
        {stacks.length === 0 ? (
          <p className="text-[11px] text-secondary">No Compose stacks detected.</p>
        ) : (
          <div className="space-y-1.5">
            {stacks.slice(0, 3).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveNav('stacks')}
                className="w-full flex items-center justify-between text-xs px-2 py-1 rounded-md hover:bg-elevated/60 transition-colors text-left"
              >
                <span className="text-primary font-medium truncate pr-2">{s.name}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-mono text-secondary">
                    {s.runningCount}/{s.totalCount}
                  </span>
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
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export interface TopConsumersWidgetProps {
  images: ImageSummary[]
  latestStats: EngineStatsSnapshot | null
}

export const TopConsumersWidget: React.FC<TopConsumersWidgetProps> = ({
  images,
  latestStats
}) => {
  const { setActiveNav, openContainerDetail } = useAppStore()
  const hasLiveConsumers = (latestStats?.containers.length ?? 0) > 0
  const [consumerTab, setConsumerTab] = useState<'live' | 'images'>(
    hasLiveConsumers ? 'live' : 'images'
  )
  const [liveMetric, setLiveMetric] = useState<'cpu' | 'ram'>('ram')

  const activeTab = consumerTab === 'live' && !hasLiveConsumers ? 'images' : consumerTab

  const barData = useMemo(() => {
    if (activeTab === 'live' && latestStats) {
      const sorted = [...latestStats.containers].sort((a, b) =>
        liveMetric === 'cpu' ? b.cpuPercent - a.cpuPercent : b.memoryUsage - a.memoryUsage
      )
      return sorted.slice(0, 5).map((c) => ({
        id: c.id,
        shortName: c.name.length > 16 ? `${c.name.slice(0, 15)}…` : c.name,
        fullName: c.name,
        subtitle: c.image,
        value:
          liveMetric === 'cpu'
            ? c.cpuPercent
            : Number((c.memoryUsage / (1024 * 1024)).toFixed(1)),
        displayValue:
          liveMetric === 'cpu' ? `${c.cpuPercent.toFixed(1)}% CPU` : formatBytes(c.memoryUsage)
      }))
    }

    return [...images]
      .sort((a, b) => b.size - a.size)
      .slice(0, 5)
      .map((img) => {
        const tag = img.repoTags[0] ?? `<none> (${img.shortId})`
        const shortName = tag.length > 18 ? `${tag.slice(0, 17)}…` : tag
        return {
          id: img.id,
          shortName,
          fullName: tag,
          subtitle: img.inUse ? 'In use' : 'Unused',
          value: Number((img.size / (1024 * 1024)).toFixed(1)),
          displayValue: formatBytes(img.size)
        }
      })
  }, [activeTab, latestStats, liveMetric, images])

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-semibold text-primary truncate">
            {activeTab === 'live' ? 'Top Consumers' : 'Largest Images'}
          </h2>
        </div>

        <div className="flex items-center gap-1 bg-elevated/70 border border-border rounded-lg p-0.5 shrink-0">
          {hasLiveConsumers && (
            <button
              type="button"
              onClick={() => setConsumerTab('live')}
              className={`px-2 py-0.5 text-[11px] rounded-md transition-colors ${
                activeTab === 'live'
                  ? 'bg-accent text-on-accent font-semibold'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              Live
            </button>
          )}
          <button
            type="button"
            onClick={() => setConsumerTab('images')}
            className={`px-2 py-0.5 text-[11px] rounded-md transition-colors ${
              activeTab === 'images'
                ? 'bg-accent text-on-accent font-semibold'
                : 'text-secondary hover:text-primary'
            }`}
          >
            Images
          </button>
        </div>
      </div>

      {activeTab === 'live' && (
        <div className="flex items-center justify-end gap-1 mb-2">
          <button
            type="button"
            onClick={() => setLiveMetric('ram')}
            className={`px-2 py-0.5 text-[10px] rounded border transition-colors ${
              liveMetric === 'ram'
                ? 'bg-success-soft text-success border-success/30 font-medium'
                : 'border-border text-secondary hover:text-primary'
            }`}
          >
            RAM
          </button>
          <button
            type="button"
            onClick={() => setLiveMetric('cpu')}
            className={`px-2 py-0.5 text-[10px] rounded border transition-colors ${
              liveMetric === 'cpu'
                ? 'bg-accent-soft text-accent border-accent/30 font-medium'
                : 'border-border text-secondary hover:text-primary'
            }`}
          >
            CPU
          </button>
        </div>
      )}

      <div className="my-auto h-[180px] shrink-0 w-full min-w-0 overflow-hidden">
        {barData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-secondary">
            {activeTab === 'live' ? 'No running containers' : 'No images pulled yet'}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={180} minWidth={0}>
            <BarChart
              data={barData}
              layout="vertical"
              margin={{ top: 2, right: 12, left: 4, bottom: 2 }}
            >
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="shortName"
                width={108}
                tick={{ fontSize: 11, fill: 'var(--text-secondary)' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                cursor={{ fill: 'var(--bg-elevated)', opacity: 0.45 }}
                content={<HorizontalBarTooltip />}
              />
              <Bar
                dataKey="value"
                radius={[0, 4, 4, 0]}
                barSize={14}
                isAnimationActive={false}
                className="cursor-pointer"
                onClick={(entry) => {
                  if (activeTab === 'live' && entry?.id) {
                    openContainerDetail(String(entry.id), 'stats')
                  } else {
                    setActiveNav('images')
                  }
                }}
              >
                {barData.map((entry, idx) => (
                  <Cell
                    key={entry.id}
                    fill={
                      activeTab === 'live' && liveMetric === 'ram'
                        ? idx === 0
                          ? 'var(--success)'
                          : 'rgb(var(--success-rgb) / 0.72)'
                        : idx === 0
                          ? 'var(--accent)'
                          : 'rgb(var(--accent-rgb) / 0.72)'
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}

export const ResourceChartsRow: React.FC<ResourceChartsRowProps> = ({
  df,
  containers,
  stacks,
  images,
  latestStats
}) => (
  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
    <DiskBreakdownWidget df={df} images={images} />
    <ContainerHealthWidget containers={containers} stacks={stacks} />
    <TopConsumersWidget images={images} latestStats={latestStats} />
  </div>
)
