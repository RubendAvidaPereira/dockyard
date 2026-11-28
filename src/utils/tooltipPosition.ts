export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right'

export interface RectLike {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface SizeLike {
  width: number
  height: number
}

export interface ComputedTooltipPosition {
  top: number
  left: number
  placement: TooltipPlacement
  arrowOffset: number
}

export type ParsedTooltipContent =
  | { kind: 'kv'; rows: Array<{ key: string; value: string }> }
  | { kind: 'text'; lines: string[] }

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(Math.max(value, min), max)
}

export function computeTooltipPosition(
  anchor: RectLike,
  tooltip: SizeLike,
  viewport: SizeLike,
  preferredPlacement: TooltipPlacement = 'top',
  offset = 8,
  margin = 8
): ComputedTooltipPosition {
  let placement: TooltipPlacement = preferredPlacement

  const roomTop = anchor.top - margin
  const roomBottom = viewport.height - anchor.bottom - margin
  const roomLeft = anchor.left - margin
  const roomRight = viewport.width - anchor.right - margin

  if (placement === 'top' && anchor.top - offset - tooltip.height < margin && roomBottom > roomTop) {
    placement = 'bottom'
  } else if (
    placement === 'bottom' &&
    anchor.bottom + offset + tooltip.height > viewport.height - margin &&
    roomTop > roomBottom
  ) {
    placement = 'top'
  } else if (
    placement === 'right' &&
    anchor.right + offset + tooltip.width > viewport.width - margin &&
    roomLeft > roomRight
  ) {
    placement = 'left'
  } else if (
    placement === 'left' &&
    anchor.left - offset - tooltip.width < margin &&
    roomRight > roomLeft
  ) {
    placement = 'right'
  }

  const anchorCenterX = anchor.left + anchor.width / 2
  const anchorCenterY = anchor.top + anchor.height / 2

  let rawLeft = 0
  let rawTop = 0

  if (placement === 'top') {
    rawLeft = anchorCenterX - tooltip.width / 2
    rawTop = anchor.top - offset - tooltip.height
  } else if (placement === 'bottom') {
    rawLeft = anchorCenterX - tooltip.width / 2
    rawTop = anchor.bottom + offset
  } else if (placement === 'right') {
    rawLeft = anchor.right + offset
    rawTop = anchorCenterY - tooltip.height / 2
  } else {
    rawLeft = anchor.left - offset - tooltip.width
    rawTop = anchorCenterY - tooltip.height / 2
  }

  const left = clamp(rawLeft, margin, Math.max(margin, viewport.width - tooltip.width - margin))
  const top = clamp(rawTop, margin, Math.max(margin, viewport.height - tooltip.height - margin))

  const arrowOffset =
    placement === 'top' || placement === 'bottom'
      ? clamp(anchorCenterX - left, 10, Math.max(10, tooltip.width - 10))
      : clamp(anchorCenterY - top, 10, Math.max(10, tooltip.height - 10))

  return { top, left, placement, arrowOffset }
}

const KV_LINE_RE = /^([^:]{1,28}):\s+(.+)$/

export function parseTooltipContent(raw: string): ParsedTooltipContent {
  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  if (lines.length >= 2) {
    const rows: Array<{ key: string; value: string }> = []
    let allKv = true
    for (const line of lines) {
      const m = KV_LINE_RE.exec(line)
      if (!m) {
        allKv = false
        break
      }
      rows.push({ key: m[1].trim(), value: m[2].trim() })
    }
    if (allKv) {
      return { kind: 'kv', rows }
    }
  }

  return { kind: 'text', lines }
}
