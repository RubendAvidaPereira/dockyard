import React, { useMemo } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import { Activity, ArrowDownUp, Cpu, HardDrive, MemoryStick, Pause, Play } from 'lucide-react'
import type { EngineStatsSnapshot } from '@/domain/types'
import type { EngineTelemetryPoint } from '@/hooks/useEngineStatsHistory'
import { formatBytes } from '@/utils/format'
import { computeMemoryAxisScale, formatMemoryAxisTick } from '@/utils/memoryChart'

export interface LiveCpuWidgetProps {
  history: EngineTelemetryPoint[]
  latest: EngineStatsSnapshot | null
  runningContainers: number
  isLoading: boolean
  paused: boolean
  onTogglePause: () => void
  chartHeight?: number
}

export interface LiveMemoryWidgetProps {
  history: EngineTelemetryPoint[]
  latest: EngineStatsSnapshot | null
  runningContainers: number
  memTotalBytes: number
  isLoading: boolean
  chartHeight?: number
}

interface LiveTelemetryChartsProps extends LiveCpuWidgetProps, LiveMemoryWidgetProps {}

interface CustomTooltipProps {
  active?: boolean
  payload?: Array<{ payload: EngineTelemetryPoint }>
  mode: 'cpu' | 'memory'
  memTotalBytes: number
}

const TelemetryTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  mode,
  memTotalBytes
}) => {
  if (!active || !payload || payload.length === 0) return null
  const point = payload[0].payload
  const hostMemoryPercent =
    memTotalBytes > 0
      ? Math.min(100, (point.memoryUsage / memTotalBytes) * 100)
      : point.memoryHostPercent
  return (
    <div
      className="bg-surface/95 backdrop-blur-md border border-border/90 rounded-xl px-3 py-2 text-xs"
      style={{ boxShadow: 'var(--tooltip-shadow)' }}
    >
      <div className="text-[11px] text-secondary font-mono mb-1">{point.label}</div>
      {mode === 'cpu' ? (
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-accent" />
          <span className="text-secondary">CPU:</span>
          <span className="font-mono font-semibold text-primary">
            {point.cpuPercent.toFixed(1)}%
          </span>
        </div>
      ) : (
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-success" />
            <span className="text-secondary">Memory:</span>
            <span className="font-mono font-semibold text-primary">
              {formatBytes(point.memoryUsage)}
            </span>
          </div>
          {memTotalBytes > 0 && (
            <div className="text-[11px] text-secondary pl-4">
              {hostMemoryPercent.toFixed(1)}% of {formatBytes(memTotalBytes)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export const LiveCpuWidget: React.FC<LiveCpuWidgetProps> = ({
  history,
  latest,
  runningContainers,
  isLoading,
  paused,
  onTogglePause,
  chartHeight = 208
}) => {
  const hasRunning = runningContainers > 0

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-accent-soft text-accent shrink-0">
            <Cpu className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm font-semibold text-primary truncate">Live CPU Utilization</h2>
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full border ${
                  paused
                    ? 'bg-warning-soft text-warning border-warning/25'
                    : hasRunning
                      ? 'bg-success-soft text-success border-success/25'
                      : 'bg-muted-soft text-muted border-border'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    paused
                      ? 'bg-warning'
                      : hasRunning
                        ? 'bg-success animate-pulse'
                        : 'bg-muted'
                  }`}
                />
                {paused ? 'Paused' : hasRunning ? 'Live' : 'Idle'}
              </span>
            </div>
            <p className="text-[11px] text-secondary truncate">
              {latest && hasRunning
                ? `Sampling ${latest.sampledContainers} of ${latest.runningContainers} running container${latest.runningContainers === 1 ? '' : 's'}`
                : 'Cluster CPU usage across running containers'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="text-right">
            <div className="text-[1rem] leading-6 font-semibold font-mono text-accent">
              {latest ? `${latest.totalCpuPercent.toFixed(1)}%` : '—'}
            </div>
          </div>
          <button
            type="button"
            onClick={onTogglePause}
            className="p-1.5 rounded-lg bg-elevated hover:bg-border/60 border border-border text-secondary hover:text-primary transition-colors"
            title={paused ? 'Resume live telemetry' : 'Pause live telemetry'}
            aria-label={paused ? 'Resume live telemetry' : 'Pause live telemetry'}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div
        className="shrink-0 min-w-0 w-full overflow-hidden"
        style={{ height: `${chartHeight}px` }}
      >
        {!hasRunning && history.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center rounded-lg border border-dashed border-border bg-elevated/20 px-4">
            <Activity className="w-5 h-5 text-muted mb-1.5" />
            <p className="text-xs text-secondary max-w-xs">
              No running containers — start a container or stack to stream live cluster telemetry.
            </p>
          </div>
        ) : isLoading && history.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-secondary">
            Collecting initial CPU telemetry...
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={chartHeight} minWidth={0}>
            <AreaChart data={history} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
              <defs>
                <linearGradient id="cpuGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--accent)" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: 'var(--text-secondary)' }}
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                tick={{ fontSize: 10, fill: 'var(--text-secondary)' }}
                tickLine={false}
                axisLine={false}
                domain={[0, 'auto']}
                tickFormatter={(v: number) => `${v}%`}
              />
              <Tooltip
                cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3' }}
                content={<TelemetryTooltip mode="cpu" memTotalBytes={0} />}
              />
              <Area
                type="monotone"
                dataKey="cpuPercent"
                name="CPU %"
                stroke="var(--accent)"
                fill="url(#cpuGradient)"
                strokeWidth={2}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="mt-auto pt-3">
        <div className="pt-2.5 border-t border-border flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-secondary">
          <span className="inline-flex items-center gap-1.5">
            <ArrowDownUp className="w-3.5 h-3.5 text-accent" />
            Network I/O (cumulative)
          </span>
          <span className="font-mono text-primary">
            Rx {latest ? formatBytes(latest.totalNetworkRx) : '—'} · Tx{' '}
            {latest ? formatBytes(latest.totalNetworkTx) : '—'}
          </span>
        </div>
      </div>
    </div>
  )
}

export const LiveMemoryWidget: React.FC<LiveMemoryWidgetProps> = ({
  history,
  latest,
  runningContainers,
  memTotalBytes,
  isLoading,
  chartHeight = 208
}) => {
  const hasRunning = runningContainers > 0
  const memPct =
    memTotalBytes > 0 && latest
      ? Math.min(100, (latest.totalMemoryUsage / memTotalBytes) * 100)
      : 0
  const memoryAxis = useMemo(
    () =>
      computeMemoryAxisScale(
        memTotalBytes,
        history.map((point) => point.memoryUsage)
      ),
    [memTotalBytes, history]
  )

  return (
    <div className="rounded-xl bg-surface border border-border p-4 flex flex-col min-w-0 h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-success-soft text-success shrink-0">
            <MemoryStick className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-primary truncate">Live Memory Usage</h2>
            <p className="text-[11px] text-secondary truncate">
              {memTotalBytes > 0
                ? `${memPct.toFixed(1)}% of ${formatBytes(memTotalBytes)} engine RAM`
                : 'Aggregate container memory consumption'}
            </p>
          </div>
        </div>

        <div className="text-right shrink-0">
          <div className="text-[1rem] leading-6 font-semibold font-mono text-success">
            {latest ? formatBytes(latest.totalMemoryUsage) : '—'}
          </div>
        </div>
      </div>

      <div
        className="shrink-0 min-w-0 w-full overflow-hidden"
        style={{ height: `${chartHeight}px` }}
      >
        {!hasRunning && history.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center rounded-lg border border-dashed border-border bg-elevated/20 px-4">
            <MemoryStick className="w-5 h-5 text-muted mb-1.5" />
            <p className="text-xs text-secondary max-w-xs">
              No running containers — memory footprint will appear here once containers are active.
            </p>
          </div>
        ) : isLoading && history.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-secondary">
            Collecting initial memory telemetry...
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={chartHeight} minWidth={0}>
            <AreaChart data={history} margin={{ top: 6, right: 8, left: -4, bottom: 0 }}>
              <defs>
                <linearGradient id="memGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--success)" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="var(--success)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: 'var(--text-secondary)' }}
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                width={56}
                tick={{ fontSize: 10, fill: 'var(--text-secondary)' }}
                tickLine={false}
                axisLine={false}
                domain={memoryAxis.domain}
                ticks={memoryAxis.ticks}
                tickFormatter={formatMemoryAxisTick}
              />
              <Tooltip
                cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3' }}
                content={<TelemetryTooltip mode="memory" memTotalBytes={memTotalBytes} />}
              />
              <Area
                type="monotone"
                dataKey="memoryUsage"
                name="Memory"
                stroke="var(--success)"
                fill="url(#memGradient)"
                strokeWidth={2}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="mt-auto pt-3">
        <div className="pt-2.5 border-t border-border flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-secondary">
          <span className="inline-flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-success" />
            Block I/O (cumulative)
          </span>
          <span className="font-mono text-primary">
            R {latest ? formatBytes(latest.totalBlockRead) : '—'} · W{' '}
            {latest ? formatBytes(latest.totalBlockWrite) : '—'}
          </span>
        </div>
      </div>
    </div>
  )
}

export const LiveTelemetryCharts: React.FC<LiveTelemetryChartsProps> = ({
  history,
  latest,
  runningContainers,
  memTotalBytes,
  isLoading,
  paused,
  onTogglePause
}) => (
  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
    <LiveCpuWidget
      history={history}
      latest={latest}
      runningContainers={runningContainers}
      isLoading={isLoading}
      paused={paused}
      onTogglePause={onTogglePause}
    />
    <LiveMemoryWidget
      history={history}
      latest={latest}
      runningContainers={runningContainers}
      memTotalBytes={memTotalBytes}
      isLoading={isLoading}
    />
  </div>
)
