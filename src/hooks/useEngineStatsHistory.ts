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

export const ENGINE_STATS_RETENTION_MS = 5 * 60 * 1000
export const ENGINE_STATS_CACHE_STORAGE_KEY = 'dockyard.engineStatsHistory.v1'
const MAX_HISTORY_POINTS = 300

interface CachedStatsEntry {
  history: EngineTelemetryPoint[]
  latest: EngineStatsSnapshot | null
  updatedAt: number
}

const memoryCache = new Map<string, CachedStatsEntry>()

function readStorageEntries(): Record<string, CachedStatsEntry> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {}
    const raw = window.localStorage.getItem(ENGINE_STATS_CACHE_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as Record<string, CachedStatsEntry>
  } catch {
    return {}
  }
}

function writeStorageEntries(entries: Record<string, CachedStatsEntry>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    window.localStorage.setItem(ENGINE_STATS_CACHE_STORAGE_KEY, JSON.stringify(entries))
  } catch {
    // Ignore storage quota or SSR errors
  }
}

/**
 * Retains only telemetry points within the trailing 5-minute window, sorted chronologically
 * and deduplicated by timestamp.
 */
export function pruneEngineStatsHistory(
  points: readonly EngineTelemetryPoint[],
  now = Date.now(),
  retentionMs = ENGINE_STATS_RETENTION_MS
): EngineTelemetryPoint[] {
  const cutoff = now - retentionMs
  const byTimestamp = new Map<number, EngineTelemetryPoint>()
  for (const point of points) {
    if (
      point &&
      typeof point.timestamp === 'number' &&
      Number.isFinite(point.timestamp) &&
      point.timestamp >= cutoff &&
      point.timestamp <= now + 60_000
    ) {
      byTimestamp.set(point.timestamp, point)
    }
  }
  const sorted = Array.from(byTimestamp.values()).sort((a, b) => a.timestamp - b.timestamp)
  return sorted.length > MAX_HISTORY_POINTS
    ? sorted.slice(sorted.length - MAX_HISTORY_POINTS)
    : sorted
}

export function loadCachedEngineStats(
  cacheKey = 'default',
  now = Date.now()
): { history: EngineTelemetryPoint[]; latest: EngineStatsSnapshot | null } {
  const fromMemory = memoryCache.get(cacheKey)
  if (fromMemory) {
    const pruned = pruneEngineStatsHistory(fromMemory.history, now)
    const latest =
      fromMemory.latest && fromMemory.latest.timestamp >= now - ENGINE_STATS_RETENTION_MS
        ? fromMemory.latest
        : null
    return { history: pruned, latest }
  }

  const stored = readStorageEntries()[cacheKey]
  if (!stored || !Array.isArray(stored.history)) {
    return { history: [], latest: null }
  }

  const pruned = pruneEngineStatsHistory(stored.history, now)
  const latest =
    stored.latest &&
    typeof stored.latest.timestamp === 'number' &&
    stored.latest.timestamp >= now - ENGINE_STATS_RETENTION_MS
      ? stored.latest
      : null

  memoryCache.set(cacheKey, {
    history: pruned,
    latest,
    updatedAt: now
  })
  return { history: pruned, latest }
}

export function saveCachedEngineStats(
  cacheKey: string,
  history: EngineTelemetryPoint[],
  latest: EngineStatsSnapshot | null,
  now = Date.now()
): void {
  const pruned = pruneEngineStatsHistory(history, now)
  const entry: CachedStatsEntry = {
    history: pruned,
    latest,
    updatedAt: now
  }
  memoryCache.set(cacheKey, entry)

  const allEntries = readStorageEntries()
  allEntries[cacheKey] = entry
  for (const [key, item] of Object.entries(allEntries)) {
    if (!item || typeof item.updatedAt !== 'number' || item.updatedAt < now - ENGINE_STATS_RETENTION_MS) {
      delete allEntries[key]
    }
  }
  writeStorageEntries(allEntries)
}

export function clearEngineStatsCache(cacheKey?: string): void {
  if (cacheKey) {
    memoryCache.delete(cacheKey)
    const allEntries = readStorageEntries()
    delete allEntries[cacheKey]
    writeStorageEntries(allEntries)
    return
  }
  memoryCache.clear()
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(ENGINE_STATS_CACHE_STORAGE_KEY)
    }
  } catch {
    // Ignore storage errors outside browser context
  }
}

export function useEngineStatsHistory(
  enabled: boolean,
  memTotalBytes: number,
  pollDelayMs = 3000,
  cacheKey = 'default'
): {
  history: EngineTelemetryPoint[]
  latest: EngineStatsSnapshot | null
  isLoading: boolean
  paused: boolean
  setPaused: React.Dispatch<React.SetStateAction<boolean>>
} {
  const initialCache = loadCachedEngineStats(cacheKey)
  const [history, setHistory] = useState<EngineTelemetryPoint[]>(initialCache.history)
  const [latest, setLatest] = useState<EngineStatsSnapshot | null>(initialCache.latest)
  const [isLoading, setIsLoading] = useState(false)
  const [paused, setPaused] = useState(false)
  const memTotalRef = useRef(memTotalBytes)
  memTotalRef.current = memTotalBytes

  useEffect(() => {
    const cached = loadCachedEngineStats(cacheKey)
    setHistory(cached.history)
    setLatest(cached.latest)
  }, [cacheKey])

  useEffect(() => {
    if (!enabled) {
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
      setIsLoading((prev) => (latest === null && history.length === 0 ? true : prev))
      try {
        const snapshot = await window.harbor.getEngineStatsSnapshot()
        if (cancelled) return

        const now = Math.max(Date.now(), snapshot.timestamp)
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

        setHistory((prev) => {
          const next = pruneEngineStatsHistory([...prev, point], now)
          saveCachedEngineStats(cacheKey, next, snapshot, now)
          return next
        })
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
  }, [enabled, paused, pollDelayMs, cacheKey])

  return { history, latest, isLoading, paused, setPaused }
}
