import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computeMemoryAxisScale, formatMemoryAxisTick } from '../src/utils/memoryChart'
import {
  clearEngineStatsCache,
  ENGINE_STATS_RETENTION_MS,
  loadCachedEngineStats,
  pruneEngineStatsHistory,
  saveCachedEngineStats,
  type EngineTelemetryPoint
} from '../src/hooks/useEngineStatsHistory'

const MB = 1024 * 1024
const GB = 1024 * 1024 * 1024

describe('computeMemoryAxisScale', () => {
  it('scales Y-axis dynamically around low usage (876 MB) even when engine RAM is 15.2 GB', () => {
    const engineRam = Math.round(15.2 * GB)
    const scale = computeMemoryAxisScale(engineRam, [876 * MB])

    expect(scale.domain).toEqual([0, 1 * GB])
    expect(scale.ticks).toHaveLength(5)
    expect(scale.ticks.map(formatMemoryAxisTick)).toEqual([
      '0 B',
      '256 MB',
      '512 MB',
      '768 MB',
      '1.0 GB'
    ])
  })

  it('adds clean headroom above observed peaks for multi-sample usage', () => {
    const engineRam = Math.round(15.2 * GB)
    const scale = computeMemoryAxisScale(engineRam, [900 * MB])

    expect(scale.domain).toEqual([0, 1.25 * GB])
    expect(scale.ticks.map(formatMemoryAxisTick)).toEqual([
      '0 B',
      '320 MB',
      '640 MB',
      '960 MB',
      '1.3 GB'
    ])
  })

  it('caps dynamic ceiling at engine RAM when observed usage approaches total host memory', () => {
    const scale = computeMemoryAxisScale(16 * GB, [14.5 * GB])

    expect(scale.domain).toEqual([0, 16 * GB])
    expect(scale.ticks.map(formatMemoryAxisTick)).toEqual([
      '0 B',
      '4.0 GB',
      '8.0 GB',
      '12.0 GB',
      '16.0 GB'
    ])
  })

  it('expands ceiling above engine RAM when observed usage exceeds memTotalBytes', () => {
    const scale = computeMemoryAxisScale(8 * GB, [4 * GB, 10 * GB])

    expect(scale.domain).toEqual([0, 12 * GB])
    expect(scale.ticks[scale.ticks.length - 1]).toBe(12 * GB)
    expect(formatMemoryAxisTick(scale.ticks[scale.ticks.length - 1])).toBe('12.0 GB')
  })

  it('falls back to engine RAM when observed usage is zero, and 1 GB when engine RAM is unknown', () => {
    const withEngineRam = computeMemoryAxisScale(16 * GB, [0])
    expect(withEngineRam.domain).toEqual([0, 16 * GB])

    for (const badTotal of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const scale = computeMemoryAxisScale(badTotal, [0, -500, Number.NaN])
      expect(scale.domain).toEqual([0, 1 * GB])
      expect(scale.ticks).toHaveLength(5)
      expect(scale.ticks[0]).toBe(0)
      expect(scale.ticks[4]).toBe(1 * GB)
    }
  })
})

describe('engine stats 5-minute cache', () => {
  const storage = new Map<string, string>()

  const makePoint = (timestamp: number, cpuPercent = 10, memoryUsage = 512 * MB): EngineTelemetryPoint => ({
    timestamp,
    label: '12:00:00',
    cpuPercent,
    memoryUsage,
    memoryMb: Math.round(memoryUsage / MB),
    memoryHostPercent: 5,
    networkRx: 100,
    networkTx: 200,
    blockRead: 300,
    blockWrite: 400
  })

  beforeEach(() => {
    storage.clear()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v)
        },
        removeItem: (k: string) => {
          storage.delete(k)
        }
      }
    })
    clearEngineStatsCache()
  })

  afterEach(() => {
    clearEngineStatsCache()
    vi.unstubAllGlobals()
  })

  it('prunes points older than 5 minutes and persists remaining points across reloads', () => {
    const now = 1_700_000_000_000
    const expired = makePoint(now - ENGINE_STATS_RETENTION_MS - 1000, 5)
    const boundary = makePoint(now - ENGINE_STATS_RETENTION_MS, 12)
    const recent = makePoint(now - 30_000, 24)

    const pruned = pruneEngineStatsHistory([recent, expired, boundary, recent], now)
    expect(pruned.map((p) => p.timestamp)).toEqual([boundary.timestamp, recent.timestamp])

    const latestSnapshot = {
      timestamp: recent.timestamp,
      sampledContainers: 2,
      runningContainers: 2,
      totalCpuPercent: 24,
      totalMemoryUsage: 512 * MB,
      totalNetworkRx: 100,
      totalNetworkTx: 200,
      totalBlockRead: 300,
      totalBlockWrite: 400,
      containers: []
    }

    saveCachedEngineStats('host-a', [expired, boundary, recent], latestSnapshot, now)

    const loaded = loadCachedEngineStats('host-a', now + 10_000)
    expect(loaded.history.map((p) => p.timestamp)).toEqual([recent.timestamp])
    expect(loaded.latest?.totalCpuPercent).toBe(24)
  })
})

describe('formatMemoryAxisTick', () => {
  it('formats zero, negative, and non-finite values as 0 B', () => {
    expect(formatMemoryAxisTick(0)).toBe('0 B')
    expect(formatMemoryAxisTick(-1024)).toBe('0 B')
    expect(formatMemoryAxisTick(Number.NaN)).toBe('0 B')
    expect(formatMemoryAxisTick(Number.POSITIVE_INFINITY)).toBe('0 B')
  })

  it('formats positive byte values using human-readable units', () => {
    expect(formatMemoryAxisTick(512 * MB)).toBe('512 MB')
    expect(formatMemoryAxisTick(15.2 * GB)).toBe('15.2 GB')
  })
})
