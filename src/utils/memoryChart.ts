import { formatBytes } from './format'

export interface MemoryAxisScale {
  domain: [number, number]
  ticks: number[]
}

const DEFAULT_FALLBACK_BYTES = 1024 * 1024 * 1024 // 1 GB
const NICE_MULTIPLIERS = [1, 2, 2.5, 4, 5, 8, 10]
const TICK_RATIOS = [0, 0.25, 0.5, 0.75, 1]

function niceBinaryCeiling(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return DEFAULT_FALLBACK_BYTES
  }

  const unitExponent = Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024)))
  const unitBase = Math.pow(1024, unitExponent)
  const scaled = bytes / unitBase

  const niceMultiplier =
    NICE_MULTIPLIERS.find((multiplier) => scaled <= multiplier) ??
    Math.ceil(scaled / 10) * 10

  return niceMultiplier * unitBase
}

/**
 * Computes the Y-axis domain and 5 evenly spaced tick values (in bytes)
 * for the Live Memory Usage chart, anchored to the engine's total RAM
 * when available or a clean binary-unit ceiling above observed usage.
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
  if (total > 0) {
    maxBytes = Math.max(total, maxObserved)
  } else if (maxObserved > 0) {
    maxBytes = niceBinaryCeiling(maxObserved)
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
