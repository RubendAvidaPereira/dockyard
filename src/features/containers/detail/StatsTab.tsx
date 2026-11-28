import React, { useEffect, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import { Activity } from 'lucide-react'
import type { ContainerStatsPoint } from '@/domain/types'
import { formatBytes } from '@/utils/format'
import { EmptyState } from '@/components/ui'

interface StatsTabProps {
  containerId: string
  isRunning: boolean
}

interface StatsTooltipProps {
  active?: boolean
  payload?: Array<{ payload: ContainerStatsPoint & { label: string } }>
  mode: 'cpu' | 'memory'
}

const StatsChartTooltip: React.FC<StatsTooltipProps> = ({ active, payload, mode }) => {
  if (!active || !payload || payload.length === 0) return null
  const point = payload[0].payload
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
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-success" />
          <span className="text-secondary">Memory:</span>
          <span className="font-mono font-semibold text-primary">
            {point.memoryPercent.toFixed(1)}%
          </span>
        </div>
      )}
    </div>
  )
}

export const StatsTab: React.FC<StatsTabProps> = ({ containerId, isRunning }) => {
  const [history, setHistory] = useState<Array<ContainerStatsPoint & { label: string }>>([])

  useEffect(() => {
    if (!isRunning) {
      setHistory([])
      return
    }

    let activeStreamId: string | null = null
    let cancelled = false

    const unsub = window.harbor.onStatsData(({ streamId, stats }) => {
      if (streamId !== activeStreamId) return
      const label = new Date(stats.timestamp).toLocaleTimeString([], {
        hour12: false,
        minute: '2-digit',
        second: '2-digit'
      })
      setHistory((prev) => [...prev.slice(-29), { ...stats, label }])
    })

    window.harbor.startStats(containerId).then((id) => {
      if (cancelled) {
        window.harbor.stopStats(id)
      } else {
        activeStreamId = id
      }
    })

    return () => {
      cancelled = true
      unsub()
      if (activeStreamId) {
        window.harbor.stopStats(activeStreamId)
      }
    }
  }, [containerId, isRunning])

  if (!isRunning) {
    return (
      <div className="p-6">
        <EmptyState
          icon={<Activity className="w-6 h-6" />}
          title="No live stats available"
          description="Start the container to stream real-time CPU, memory, network, and disk I/O metrics."
        />
      </div>
    )
  }

  const latest = history[history.length - 1]

  return (
    <div className="p-6 space-y-5 overflow-y-auto h-full">
      {/* Metric Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-surface border border-border p-4">
          <div className="text-xs text-secondary">CPU Usage</div>
          <div className="text-xl font-semibold text-accent mt-1">
            {latest ? `${latest.cpuPercent.toFixed(1)}%` : '—'}
          </div>
        </div>
        <div className="rounded-xl bg-surface border border-border p-4">
          <div className="text-xs text-secondary">Memory</div>
          <div className="text-xl font-semibold text-success mt-1">
            {latest ? formatBytes(latest.memoryUsage) : '—'}
          </div>
          <div className="text-[11px] text-secondary mt-0.5">
            {latest ? `${latest.memoryPercent.toFixed(1)}% of ${formatBytes(latest.memoryLimit)}` : ''}
          </div>
        </div>
        <div className="rounded-xl bg-surface border border-border p-4">
          <div className="text-xs text-secondary">Network I/O</div>
          <div className="text-sm font-mono font-semibold text-primary mt-1">
            Rx {latest ? formatBytes(latest.networkRx) : '—'}
          </div>
          <div className="text-xs font-mono text-secondary">
            Tx {latest ? formatBytes(latest.networkTx) : '—'}
          </div>
        </div>
        <div className="rounded-xl bg-surface border border-border p-4">
          <div className="text-xs text-secondary">Block I/O</div>
          <div className="text-sm font-mono font-semibold text-primary mt-1">
            R {latest ? formatBytes(latest.blockRead) : '—'}
          </div>
          <div className="text-xs font-mono text-secondary">
            W {latest ? formatBytes(latest.blockWrite) : '—'}
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-surface border border-border p-4">
          <h3 className="text-xs font-semibold text-primary mb-3">CPU Utilization (%)</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={history}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} domain={[0, 'auto']} />
                <Tooltip
                  cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3' }}
                  content={<StatsChartTooltip mode="cpu" />}
                />
                <Area
                  type="monotone"
                  dataKey="cpuPercent"
                  name="CPU %"
                  stroke="var(--accent)"
                  fill="var(--accent-soft)"
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-surface border border-border p-4">
          <h3 className="text-xs font-semibold text-primary mb-3">Memory Utilization (%)</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={history}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} domain={[0, 100]} />
                <Tooltip
                  cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3' }}
                  content={<StatsChartTooltip mode="cpu" />}
                />
                <Area
                  type="monotone"
                  dataKey="memoryPercent"
                  name="Memory %"
                  stroke="var(--success)"
                  fill="var(--success-soft)"
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  )
}
