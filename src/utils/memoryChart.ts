import { formatBytes } from './format'

export interface MemoryAxisScale {
  domain: [number, number]
  ticks: number[]
}

const DEFAULT_FALLBACK_BYTES = 1024 * 1024 * 1024 // 1 GB
const USAGE_HEADROOM_FACTOR = 1.15
const NICE_MULTIPLIERS = [
  1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128, 160, 192,
  256, 320, 384, 512, 640, 768, 1024
]
const TICK_RATIOS = [0, 0.25, 0.5, 0.75, 1]

function niceBinaryCeiling(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return DEFAULT_FALLBACK_BYTES
  }

  const unitExponent = Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024)))
  const unitBase = Math.pow(1024, unitExponent)
  const scaled = bytes / unitBase

  const niceMultiplier = NICE_MULTIPLIERS.find((multiplier) => scaled <= multiplier) ?? 1024

  return niceMultiplier * unitBase
}

/**
 * Computes a dynamic Y-axis domain and 5 evenly spaced tick values (in bytes)
 * for the Live Memory Usage chart based on observed container memory usage
 * with headroom, capped at engine RAM unless observed usage exceeds it.
 */
export function computeMemoryAxisScale(
  memTotalBytes: number,
  observedUsagesBytes: number[] = []
): MemoryAxisScale {
  const total =
    Number.isFinite(memTotalBytes) && memTotalBytes > 0 ? memTotalBytes : 0

  let maxObserved = 0
  for (const usage of observedUsagesBytes) {
    if (Number.isFinite(usage) && usage > maxObserved) {
      maxObserved = usage
    }
  }

  let maxBytes: number
  if (maxObserved > 0) {
    const paddedCeiling = niceBinaryCeiling(maxObserved * USAGE_HEADROOM_FACTOR)
    if (total > 0 && maxObserved <= total) {
      maxBytes = Math.min(total, paddedCeiling)
    } else {
      maxBytes = paddedCeiling
    }
  } else if (total > 0) {
    maxBytes = total
  } else {
    maxBytes = DEFAULT_FALLBACK_BYTES
  }

  const roundedMax = Math.round(maxBytes)

  return {
    domain: [0, roundedMax],
    ticks: TICK_RATIOS.map((ratio) => Math.round(roundedMax * ratio))
  }
}

/**
 * Formats a memory Y-axis tick value in bytes into a human-readable unit string.
 */
export function formatMemoryAxisTick(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  return formatBytes(bytes)
}
