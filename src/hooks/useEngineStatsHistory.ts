import { useEffect, useRef, useState } from 'react'
import type { EngineStatsSnapshot } from '@/domain/types'

export interface EngineTelemetryPoint {
  timestamp: number
  label: string
  cpuPercent: number
  memoryUsage: number
  memoryMb: number
  memoryHostPercent: number
  networkRx: number
  networkTx: number
  blockRead: number
  blockWrite: number
}

const MAX_HISTORY_POINTS = 24

export function useEngineStatsHistory(
  enabled: boolean,
  memTotalBytes: number,
  pollDelayMs = 3000
): {
  history: EngineTelemetryPoint[]
  latest: EngineStatsSnapshot | null
  isLoading: boolean
  paused: boolean
  setPaused: React.Dispatch<React.SetStateAction<boolean>>
} {
  const [history, setHistory] = useState<EngineTelemetryPoint[]>([])
  const [latest, setLatest] = useState<EngineStatsSnapshot | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [paused, setPaused] = useState(false)
  const memTotalRef = useRef(memTotalBytes)
  memTotalRef.current = memTotalBytes

  useEffect(() => {
    if (!enabled) {
      setHistory([])
      setLatest(null)
      setIsLoading(false)
      return
    }
    if (paused) {
      return
    }

    let cancelled = false
    let timerId: ReturnType<typeof setTimeout> | null = null

    const poll = async (): Promise<void> => {
      if (cancelled) return
      setIsLoading((prev) => (latest === null ? true : prev))
      try {
        const snapshot = await window.harbor.getEngineStatsSnapshot()
        if (cancelled) return

        setLatest(snapshot)
        const label = new Date(snapshot.timestamp).toLocaleTimeString([], {
          hour12: false,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })
        const hostMem = memTotalRef.current
        const memoryHostPercent =
          hostMem > 0 ? Number(((snapshot.totalMemoryUsage / hostMem) * 100).toFixed(2)) : 0
        const memoryMb = Number((snapshot.totalMemoryUsage / (1024 * 1024)).toFixed(1))

        const point: EngineTelemetryPoint = {
          timestamp: snapshot.timestamp,
          label,
          cpuPercent: snapshot.totalCpuPercent,
          memoryUsage: snapshot.totalMemoryUsage,
          memoryMb,
          memoryHostPercent,
          networkRx: snapshot.totalNetworkRx,
          networkTx: snapshot.totalNetworkTx,
          blockRead: snapshot.totalBlockRead,
          blockWrite: snapshot.totalBlockWrite
        }

        setHistory((prev) => [...prev.slice(-(MAX_HISTORY_POINTS - 1)), point])
      } catch {
        // Ignore transient poll errors; next poll will retry
      } finally {
        if (!cancelled) {
          setIsLoading(false)
          timerId = setTimeout(poll, pollDelayMs)
        }
      }
    }

    void poll()

    return () => {
      cancelled = true
      if (timerId !== null) {
        clearTimeout(timerId)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, paused, pollDelayMs])

  return { history, latest, isLoading, paused, setPaused }
}
