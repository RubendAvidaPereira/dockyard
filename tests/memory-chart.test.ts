import { describe, expect, it } from 'vitest'
import { computeMemoryAxisScale, formatMemoryAxisTick } from '../src/utils/memoryChart'

const MB = 1024 * 1024
const GB = 1024 * 1024 * 1024

describe('computeMemoryAxisScale', () => {
  it('anchors the Y-axis ceiling to 15.2 GB engine RAM when usage is 900 MB', () => {
    const engineRam = Math.round(15.2 * GB)
    const scale = computeMemoryAxisScale(engineRam, [900 * MB])

    expect(scale.domain).toEqual([0, engineRam])
    expect(scale.ticks).toHaveLength(5)
    expect(scale.ticks[scale.ticks.length - 1]).toBe(scale.domain[1])
    expect(scale.ticks.map(formatMemoryAxisTick)).toEqual([
      '0 B',
      '3.8 GB',
      '7.6 GB',
      '11.4 GB',
      '15.2 GB'
    ])
  })

  it('produces clean quarter-step ticks for 16 GB engine RAM', () => {
    const scale = computeMemoryAxisScale(16 * GB, [2 * GB])

    expect(scale.domain).toEqual([0, 16 * GB])
    expect(scale.ticks.map(formatMemoryAxisTick)).toEqual([
      '0 B',
      '4.0 GB',
      '8.0 GB',
      '12.0 GB',
      '16.0 GB'
    ])
  })

  it('expands ceiling to observed max when usage exceeds memTotalBytes', () => {
    const scale = computeMemoryAxisScale(8 * GB, [4 * GB, 10 * GB])

    expect(scale.domain).toEqual([0, 10 * GB])
    expect(scale.ticks[scale.ticks.length - 1]).toBe(10 * GB)
    expect(formatMemoryAxisTick(scale.ticks[scale.ticks.length - 1])).toBe('10.0 GB')
  })

  it('computes a clean binary ceiling with 5 evenly spaced ticks when engine RAM is unknown', () => {
    const scale = computeMemoryAxisScale(0, [900 * MB, 1.2 * GB])

    expect(scale.domain).toEqual([0, 2 * GB])
    expect(scale.ticks).toEqual([0, 0.5 * GB, 1 * GB, 1.5 * GB, 2 * GB])
    expect(scale.ticks.map(formatMemoryAxisTick)).toEqual([
      '0 B',
      '512 MB',
      '1.0 GB',
      '1.5 GB',
      '2.0 GB'
    ])
  })

  it('returns a safe non-degenerate fallback scale for zero and non-finite inputs', () => {
    for (const badTotal of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const scale = computeMemoryAxisScale(badTotal, [0, -500, Number.NaN])
      expect(scale.domain).toEqual([0, 1 * GB])
      expect(scale.ticks).toHaveLength(5)
      expect(scale.ticks[0]).toBe(0)
      expect(scale.ticks[4]).toBe(1 * GB)
    }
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
