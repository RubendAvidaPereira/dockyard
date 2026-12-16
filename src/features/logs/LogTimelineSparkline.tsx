import React, { useMemo } from 'react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import type { LogEntry } from '@/domain/types'

interface LogTimelineSparklineProps {
  entries: LogEntry[]
  onSelectEntryIndex: (index: number) => void
}

interface BucketPoint {
  label: string
  normal: number
  warn: number
  error: number
  firstIndex: number
}

const BUCKET_COUNT = 40

interface SparklineTooltipProps {
  active?: boolean
  payload?: Array<{ payload: BucketPoint }>
}

const SparklineTooltip: React.FC<SparklineTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null
  const b = payload[0].payload
  return (
    <div
      className="bg-surface/95 backdrop-blur-md border border-border/90 rounded-xl px-3 py-2 text-xs"
      style={{ boxShadow: 'var(--tooltip-shadow)' }}
    >
      <div className="text-[11px] text-secondary font-mono mb-1">{b.label}</div>
      <div className="space-y-0.5">
        {b.normal > 0 && (
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-secondary">
              <span className="w-2 h-2 rounded-full bg-accent" />
              Normal
            </span>
            <span className="font-mono font-semibold text-primary">{b.normal}</span>
          </div>
        )}
        {b.warn > 0 && (
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-secondary">
              <span className="w-2 h-2 rounded-full bg-warning" />
              Warn
            </span>
            <span className="font-mono font-semibold text-primary">{b.warn}</span>
          </div>
        )}
        {b.error > 0 && (
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-secondary">
              <span className="w-2 h-2 rounded-full bg-danger" />
              Error
            </span>
            <span className="font-mono font-semibold text-primary">{b.error}</span>
          </div>
        )}
      </div>
    </div>
  )
}

export const LogTimelineSparkline: React.FC<LogTimelineSparklineProps> = ({
  entries,
  onSelectEntryIndex
}) => {
  const buckets = useMemo<BucketPoint[]>(() => {
    const timed = entries
      .map((e, idx) => ({ entry: e, idx }))
      .filter((item) => typeof item.entry.timestampMs === 'number')

    if (timed.length < 2) return []

    const minTs = timed[0].entry.timestampMs!
    const maxTs = timed[timed.length - 1].entry.timestampMs!
    const span = Math.max(1000, maxTs - minTs)
    const step = span / BUCKET_COUNT

    const pts: BucketPoint[] = Array.from({ length: BUCKET_COUNT }, (_, i) => {
      const bucketTs = minTs + i * step
      const d = new Date(bucketTs)
      return {
        label: d.toLocaleTimeString([], { hour12: false }),
        normal: 0,
        warn: 0,
        error: 0,
        firstIndex: -1
      }
    })

    for (const { entry, idx } of timed) {
      const rawIdx = Math.floor((entry.timestampMs! - minTs) / step)
      const bIdx = Math.min(BUCKET_COUNT - 1, Math.max(0, rawIdx))
      const bucket = pts[bIdx]
      if (bucket.firstIndex === -1) bucket.firstIndex = idx
      if (entry.level === 'error' || entry.stream === 'stderr') {
        bucket.error += 1
      } else if (entry.level === 'warn') {
        bucket.warn += 1
      } else {
        bucket.normal += 1
      }
    }

    return pts
  }, [entries])

  if (buckets.length === 0) return null

  return (
    <div className="h-14 px-4 py-1 bg-surface/40 border-b border-border shrink-0 flex items-center gap-3">
      <span className="text-[10px] font-mono uppercase tracking-wider text-secondary shrink-0">
        Timeline
      </span>
      <div className="flex-1 h-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={buckets}
            margin={{ top: 2, right: 2, bottom: 0, left: 2 }}
            onClick={(state) => {
              const idx = state?.activeTooltipIndex
              if (typeof idx === 'number' && buckets[idx] && buckets[idx].firstIndex >= 0) {
                onSelectEntryIndex(buckets[idx].firstIndex)
              }
            }}
          >
            <XAxis dataKey="label" hide />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.06)' }}
              content={<SparklineTooltip />}
            />
            <Bar dataKey="normal" stackId="a" fill="rgb(var(--accent-rgb))" radius={[0, 0, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="warn" stackId="a" fill="rgb(var(--warning-rgb))" radius={[0, 0, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="error" stackId="a" fill="rgb(var(--danger-rgb))" radius={[2, 2, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
