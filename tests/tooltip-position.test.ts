import { describe, expect, it } from 'vitest'
import { computeTooltipPosition, parseTooltipContent } from '../src/utils/tooltipPosition'

describe('computeTooltipPosition', () => {
  const viewport = { width: 1280, height: 720 }
  const tooltip = { width: 140, height: 32 }

  it('places centered above anchor by default when room is available', () => {
    const pos = computeTooltipPosition(
      { left: 500, top: 200, right: 600, bottom: 232, width: 100, height: 32 },
      tooltip,
      viewport
    )
    expect(pos.placement).toBe('top')
    expect(pos.left).toBe(480)
    expect(pos.top).toBe(160)
    expect(pos.arrowOffset).toBe(70)
  })

  it('flips from top to bottom near top edge', () => {
    const pos = computeTooltipPosition(
      { left: 500, top: 8, right: 600, bottom: 36, width: 100, height: 28 },
      tooltip,
      viewport,
      'top'
    )
    expect(pos.placement).toBe('bottom')
    expect(pos.top).toBe(44)
  })

  it('places to the right for collapsed sidebar targets', () => {
    const pos = computeTooltipPosition(
      { left: 8, top: 100, right: 48, bottom: 136, width: 40, height: 36 },
      tooltip,
      viewport,
      'right'
    )
    expect(pos.placement).toBe('right')
    expect(pos.left).toBe(56)
    expect(pos.top).toBe(102)
    expect(pos.arrowOffset).toBe(16)
  })

  it('clamps horizontally near right edge and adjusts arrow offset', () => {
    const pos = computeTooltipPosition(
      { left: 1240, top: 200, right: 1272, bottom: 232, width: 32, height: 32 },
      tooltip,
      viewport,
      'top'
    )
    expect(pos.left).toBe(1280 - 140 - 8)
    expect(pos.arrowOffset).toBe(1256 - pos.left)
  })
})

describe('parseTooltipContent', () => {
  it('parses single-line and plain multi-line tooltips as text', () => {
    expect(parseTooltipContent('Open Command Palette (Ctrl+K)')).toEqual({
      kind: 'text',
      lines: ['Open Command Palette (Ctrl+K)']
    })
    expect(parseTooltipContent('First line\nSecond line')).toEqual({
      kind: 'text',
      lines: ['First line', 'Second line']
    })
  })

  it('parses StatusFooter-style key-value lines as kv rows', () => {
    const parsed = parseTooltipContent(
      'Endpoint: //./pipe/docker_engine\nOS: Ubuntu 24.04 (x86_64)\nDriver: overlay2'
    )
    expect(parsed).toEqual({
      kind: 'kv',
      rows: [
        { key: 'Endpoint', value: '//./pipe/docker_engine' },
        { key: 'OS', value: 'Ubuntu 24.04 (x86_64)' },
        { key: 'Driver', value: 'overlay2' }
      ]
    })
  })
})
