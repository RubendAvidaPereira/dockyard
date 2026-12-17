import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  GRID_COLUMNS,
  GRID_ROW_STEP_PX,
  getWidgetMeta,
  snapXToGrid,
  snapYToGrid,
  type DashboardWidgetConfig,
  type DashboardWidgetId,
  type DashboardWidgetSpan,
  type GridBox
} from '@/features/dashboard/dashboardLayout'

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' && typeof document !== 'undefined' ? useLayoutEffect : useEffect

export interface GridDragState<TId extends string> {
  activeId: TId
  overId: TId | null
  pointerX: number
  pointerY: number
  label: string
}

export interface FreeformResizeState {
  activeId: DashboardWidgetId
  label: string
  span: DashboardWidgetSpan
  h: number
  pointerX: number
  pointerY: number
}
export interface FreeformDragState {
  activeId: DashboardWidgetId
  label: string
  targetX: number
  targetY: number
  span: DashboardWidgetSpan
  h: number
  pointerX: number
  pointerY: number
  grabOffsetX: number
  grabOffsetY: number
  cardWidth: number
  cardHeight: number
}

interface UseGridDragReorderOptions<TId extends string> {
  enabled?: boolean
  live?: boolean
  onReorder: (sourceId: TId, targetId: TId) => void
  onDragStart?: () => void
  onCancel?: () => void
}

const DRAG_THRESHOLD_PX = 6
const GAP_TOLERANCE_PX = 12

export interface RectBox {
  left: number
  right: number
  top: number
  bottom: number
}

export interface RectEntry<TId extends string> {
  id: TId
  rect: RectBox
}

export function isPointInsideRect(rect: RectBox, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

export function findDropTargetAtPoint<TId extends string>(
  entries: readonly RectEntry<TId>[],
  x: number,
  y: number
): TId | null {
  for (const entry of entries) {
    if (isPointInsideRect(entry.rect, x, y)) {
      return entry.id
    }
  }

  let closestId: TId | null = null
  let closestDist = GAP_TOLERANCE_PX
  for (const entry of entries) {
    const { left, right, top, bottom } = entry.rect
    const dx = x < left ? left - x : x > right ? x - right : 0
    const dy = y < top ? top - y : y > bottom ? y - bottom : 0
    const dist = Math.hypot(dx, dy)
    if (dist <= closestDist) {
      closestDist = dist
      closestId = entry.id
    }
  }
  return closestId
}

function isInteractiveDescendant(target: EventTarget | null, boundary: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const interactive = target.closest('button, a, input, select, textarea, [data-no-drag]')
  if (!interactive) return false
  if (interactive.hasAttribute('data-allow-drag')) return false
  if (boundary instanceof Element && interactive === boundary) return false
  return true
}

export function useGridDragReorder<TId extends string>({
  enabled = true,
  live = true,
  onReorder,
  onDragStart,
  onCancel
}: UseGridDragReorderOptions<TId>) {
  const itemRefs = useRef<Map<TId, HTMLElement>>(new Map())
  const cleanupRef = useRef<(() => void) | null>(null)
  const suppressNextClickRef = useRef(false)
  const onReorderRef = useRef(onReorder)
  const onDragStartRef = useRef(onDragStart)
  const onCancelRef = useRef(onCancel)
  onReorderRef.current = onReorder
  onDragStartRef.current = onDragStart
  onCancelRef.current = onCancel

  const [dragState, setDragState] = useState<GridDragState<TId> | null>(null)

  useEffect(() => {
    return () => {
      cleanupRef.current?.()
      cleanupRef.current = null
    }
  }, [])

  const registerItemRef = useCallback((id: TId) => {
    return (node: HTMLElement | null) => {
      if (node) {
        itemRefs.current.set(id, node)
      } else {
        itemRefs.current.delete(id)
      }
    }
  }, [])

  const startDrag = useCallback(
    (id: TId, label: string, e: React.PointerEvent<HTMLElement>, allowInteractiveCheck = false) => {
      if (!enabled) return
      if (e.button !== 0) return
      if (allowInteractiveCheck && isInteractiveDescendant(e.target, e.currentTarget)) {
        return
      }

      cleanupRef.current?.()

      const startX = e.clientX
      const startY = e.clientY
      let started = false
      let currentOverId: TId | null = id
      let cooldownTargetId: TId | null = null
      let awaitingPaint = false
      let rafId: number | null = null

      const measureRects = (): RectEntry<TId>[] => {
        const entries: RectEntry<TId>[] = []
        for (const [entryId, el] of itemRefs.current.entries()) {
          const r = el.getBoundingClientRect()
          entries.push({
            id: entryId,
            rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
          })
        }
        return entries
      }

      const cleanup = (): void => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerCancel)
        window.removeEventListener('keydown', onKeyDown)
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId)
          rafId = null
        }
        document.body.classList.remove('select-none', 'cursor-grabbing')
        cleanupRef.current = null
      }

      const onPointerMove = (ev: PointerEvent): void => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
            return
          }
          started = true
          onDragStartRef.current?.()
          document.body.classList.add('select-none', 'cursor-grabbing')
        }

        const mainEl = document.querySelector('main.dockyard-main-canvas')
        if (mainEl) {
          const mainRect = mainEl.getBoundingClientRect()
          if (ev.clientY < mainRect.top + 48) {
            mainEl.scrollTop -= 12
          } else if (ev.clientY > mainRect.bottom - 48) {
            mainEl.scrollTop += 12
          }
        }

        if (live) {
          if (!awaitingPaint) {
            const rects = measureRects()
            const hitId = findDropTargetAtPoint(rects, ev.clientX, ev.clientY)

            if (cooldownTargetId !== null) {
              const cooldownEntry = rects.find((r) => r.id === cooldownTargetId)
              if (
                !cooldownEntry ||
                !isPointInsideRect(cooldownEntry.rect, ev.clientX, ev.clientY) ||
                (hitId !== null && hitId !== cooldownTargetId && hitId !== id)
              ) {
                cooldownTargetId = null
              }
            }

            if (hitId !== null && hitId !== id && hitId !== cooldownTargetId) {
              onReorderRef.current(id, hitId)
              cooldownTargetId = hitId
              awaitingPaint = true
              if (typeof requestAnimationFrame === 'function') {
                rafId = requestAnimationFrame(() => {
                  awaitingPaint = false
                  rafId = null
                })
              } else {
                awaitingPaint = false
              }
            }
            currentOverId = hitId
          }
        } else {
          const rects = measureRects()
          currentOverId = findDropTargetAtPoint(rects, ev.clientX, ev.clientY)
        }

        setDragState({
          activeId: id,
          overId: currentOverId,
          pointerX: ev.clientX,
          pointerY: ev.clientY,
          label
        })
      }

      const onPointerUp = (): void => {
        cleanup()
        if (started) {
          suppressNextClickRef.current = true
          setTimeout(() => {
            suppressNextClickRef.current = false
          }, 80)
        }
        if (!live && started && currentOverId && currentOverId !== id) {
          onReorderRef.current(id, currentOverId)
        }
        setDragState(null)
      }

      const cancelActiveDrag = (): void => {
        cleanup()
        if (started) {
          onCancelRef.current?.()
        }
        setDragState(null)
      }

      const onPointerCancel = (): void => {
        cancelActiveDrag()
      }

      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.key === 'Escape') {
          ev.preventDefault()
          cancelActiveDrag()
        }
      }

      cleanupRef.current = cleanup
      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerCancel)
      window.addEventListener('keydown', onKeyDown)
    },
    [enabled, live]
  )

  const handleClickCapture = useCallback((e: React.MouseEvent<HTMLElement>): void => {
    if (suppressNextClickRef.current) {
      e.preventDefault()
      e.stopPropagation()
      suppressNextClickRef.current = false
    }
  }, [])

  return {
    dragState,
    registerItemRef,
    startDrag,
    handleClickCapture,
    itemRefs
  }
}

interface UseFreeformGridDragOptions {
  gridRef: React.RefObject<HTMLElement | null>
  widgets: readonly DashboardWidgetConfig[]
  heightOverrides?: ReadonlyMap<DashboardWidgetId, number>
  onDragStart?: (id: DashboardWidgetId) => void
  onPreviewMove: (id: DashboardWidgetId, x: number, y: number) => void
  onCommitMove: (id: DashboardWidgetId, x: number, y: number) => void
  onCancel?: () => void
}

export function useFreeformGridDrag({
  gridRef,
  widgets,
  heightOverrides,
  onDragStart,
  onPreviewMove,
  onCommitMove,
  onCancel
}: UseFreeformGridDragOptions) {
  const itemRefs = useRef<Map<DashboardWidgetId, HTMLElement>>(new Map())
  const cleanupRef = useRef<(() => void) | null>(null)
  const suppressNextClickRef = useRef(false)

  const widgetsRef = useRef(widgets)
  const heightOverridesRef = useRef(heightOverrides)
  const onDragStartRef = useRef(onDragStart)
  const onPreviewMoveRef = useRef(onPreviewMove)
  const onCommitMoveRef = useRef(onCommitMove)
  const onCancelRef = useRef(onCancel)

  widgetsRef.current = widgets
  heightOverridesRef.current = heightOverrides
  onDragStartRef.current = onDragStart
  onPreviewMoveRef.current = onPreviewMove
  onCommitMoveRef.current = onCommitMove
  onCancelRef.current = onCancel

  const [dragState, setDragState] = useState<FreeformDragState | null>(null)

  useEffect(() => {
    return () => {
      cleanupRef.current?.()
      cleanupRef.current = null
    }
  }, [])

  const registerItemRef = useCallback((id: DashboardWidgetId) => {
    return (node: HTMLElement | null) => {
      if (node) {
        itemRefs.current.set(id, node)
      } else {
        itemRefs.current.delete(id)
      }
    }
  }, [])

  const startDrag = useCallback(
    (
      id: DashboardWidgetId,
      label: string,
      e: React.PointerEvent<HTMLElement>,
      allowInteractiveCheck = false
    ) => {
      if (e.button !== 0) return
      if (allowInteractiveCheck && isInteractiveDescendant(e.target, e.currentTarget)) {
        return
      }

      const widget = widgetsRef.current.find((w) => w.id === id)
      const cardEl = itemRefs.current.get(id)
      const gridEl = gridRef.current
      if (!widget || !cardEl || !gridEl) return

      cleanupRef.current?.()

      const cardRect = cardEl.getBoundingClientRect()
      const grabOffsetX = e.clientX - cardRect.left
      const grabOffsetY = e.clientY - cardRect.top
      const cardWidth = cardRect.width
      const cardHeight = cardRect.height

      const startX = e.clientX
      const startY = e.clientY
      let started = false

      const heights = heightOverridesRef.current
      const widgetH = heights?.get(widget.id) ?? widget.h
      const otherBoxes: GridBox[] = widgetsRef.current
        .filter((w) => w.visible && w.id !== widget.id)
        .map((w) => ({
          x: w.x,
          y: w.y,
          span: w.span,
          h: heights?.get(w.id) ?? w.h
        }))

      let lastTargetX = widget.x
      let lastTargetY = widget.y

      const cleanup = (): void => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerCancel)
        window.removeEventListener('keydown', onKeyDown)
        document.body.classList.remove('select-none', 'cursor-grabbing')
        cleanupRef.current = null
      }

      const onPointerMove = (ev: PointerEvent): void => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
            return
          }
          started = true
          onDragStartRef.current?.(id)
          document.body.classList.add('select-none', 'cursor-grabbing')
        }

        const mainEl = document.querySelector('main.dockyard-main-canvas')
        if (mainEl) {
          const mainRect = mainEl.getBoundingClientRect()
          if (ev.clientY < mainRect.top + 56) {
            mainEl.scrollTop -= 14
          } else if (ev.clientY > mainRect.bottom - 56) {
            mainEl.scrollTop += 14
          }
        }

        const currentGridEl = gridRef.current
        if (!currentGridEl) return
        const gridRect = currentGridEl.getBoundingClientRect()
        const colWidth = Math.max(1, gridRect.width / GRID_COLUMNS)

        const relLeft = ev.clientX - grabOffsetX - gridRect.left
        const relTop = ev.clientY - grabOffsetY - gridRect.top

        const nextX = snapXToGrid(relLeft / colWidth, widget.span, otherBoxes)
        const nextY = snapYToGrid(relTop / GRID_ROW_STEP_PX, otherBoxes)

        if (nextX !== lastTargetX || nextY !== lastTargetY) {
          lastTargetX = nextX
          lastTargetY = nextY
          onPreviewMoveRef.current(id, nextX, nextY)
        }

        setDragState({
          activeId: id,
          label,
          targetX: nextX,
          targetY: nextY,
          span: widget.span,
          h: widgetH,
          pointerX: ev.clientX,
          pointerY: ev.clientY,
          grabOffsetX,
          grabOffsetY,
          cardWidth,
          cardHeight
        })
      }

      const onPointerUp = (): void => {
        cleanup()
        if (started) {
          suppressNextClickRef.current = true
          setTimeout(() => {
            suppressNextClickRef.current = false
          }, 80)
          onCommitMoveRef.current(id, lastTargetX, lastTargetY)
        }
        setDragState(null)
      }

      const cancelActiveDrag = (): void => {
        cleanup()
        if (started) {
          onCancelRef.current?.()
        }
        setDragState(null)
      }

      const onPointerCancel = (): void => {
        cancelActiveDrag()
      }

      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.key === 'Escape') {
          ev.preventDefault()
          cancelActiveDrag()
        }
      }

      cleanupRef.current = cleanup
      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerCancel)
      window.addEventListener('keydown', onKeyDown)
    },
    [gridRef]
  )

  const handleClickCapture = useCallback((e: React.MouseEvent<HTMLElement>): void => {
    if (suppressNextClickRef.current) {
      e.preventDefault()
      e.stopPropagation()
      suppressNextClickRef.current = false
    }
  }, [])

  return {
    dragState,
    registerItemRef,
    startDrag,
    handleClickCapture,
    itemRefs
  }
}

interface UseFreeformWidgetResizeOptions {
  gridRef: React.RefObject<HTMLElement | null>
  itemRefs: React.RefObject<Map<DashboardWidgetId, HTMLElement>>
  widgets: readonly DashboardWidgetConfig[]
  onResizeStart?: (id: DashboardWidgetId) => void
  onPreviewResize: (id: DashboardWidgetId, span: DashboardWidgetSpan, h: number) => void
  onCommitResize: (id: DashboardWidgetId, span: DashboardWidgetSpan, h: number) => void
  onCancel?: () => void
}

export function snapSpanToAllowed(
  rawSpan: number,
  x: number,
  allowedSpans: readonly DashboardWidgetSpan[]
): DashboardWidgetSpan {
  const maxFit = GRID_COLUMNS - x
  const fitting = allowedSpans.filter((s) => s <= maxFit)
  const pool = fitting.length > 0 ? fitting : allowedSpans

  let best = pool[0]
  let bestDist = Infinity
  for (const candidate of pool) {
    const d = Math.abs(rawSpan - candidate)
    if (d < bestDist) {
      bestDist = d
      best = candidate
    }
  }
  return best
}

export function useFreeformWidgetResize({
  gridRef,
  itemRefs,
  widgets,
  onResizeStart,
  onPreviewResize,
  onCommitResize,
  onCancel
}: UseFreeformWidgetResizeOptions) {
  const cleanupRef = useRef<(() => void) | null>(null)
  const widgetsRef = useRef(widgets)
  const onResizeStartRef = useRef(onResizeStart)
  const onPreviewResizeRef = useRef(onPreviewResize)
  const onCommitResizeRef = useRef(onCommitResize)
  const onCancelRef = useRef(onCancel)

  widgetsRef.current = widgets
  onResizeStartRef.current = onResizeStart
  onPreviewResizeRef.current = onPreviewResize
  onCommitResizeRef.current = onCommitResize
  onCancelRef.current = onCancel

  const [resizeState, setResizeState] = useState<FreeformResizeState | null>(null)

  useEffect(() => {
    return () => {
      cleanupRef.current?.()
      cleanupRef.current = null
    }
  }, [])

  const startResize = useCallback(
    (id: DashboardWidgetId, e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()

      const widget = widgetsRef.current.find((w) => w.id === id)
      const cardEl = itemRefs.current?.get(id)
      const gridEl = gridRef.current
      if (!widget || !cardEl || !gridEl) return

      cleanupRef.current?.()

      const meta = getWidgetMeta(id)
      const cardRect = cardEl.getBoundingClientRect()
      const startX = e.clientX
      const startY = e.clientY
      let started = false
      let lastSpan: DashboardWidgetSpan = widget.span
      let lastH: number = widget.customH ?? widget.h

      const cleanup = (): void => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerCancel)
        window.removeEventListener('keydown', onKeyDown)
        document.body.classList.remove('select-none', 'cursor-nwse-resize')
        cleanupRef.current = null
      }

      const onPointerMove = (ev: PointerEvent): void => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return
          started = true
          onResizeStartRef.current?.(id)
          document.body.classList.add('select-none', 'cursor-nwse-resize')
        }

        const currentGridEl = gridRef.current
        if (!currentGridEl) return
        const gridRect = currentGridEl.getBoundingClientRect()
        const colWidth = Math.max(1, gridRect.width / GRID_COLUMNS)

        const desiredWidthPx = Math.max(60, ev.clientX - cardRect.left)
        const desiredHeightPx = Math.max(60, ev.clientY - cardRect.top)

        const nextSpan = snapSpanToAllowed(desiredWidthPx / colWidth, widget.x, meta.allowedSpans)
        const nextH = Math.max(
          meta.minH,
          Math.min(meta.maxH, Math.round(desiredHeightPx / GRID_ROW_STEP_PX))
        )

        if (nextSpan !== lastSpan || nextH !== lastH) {
          lastSpan = nextSpan
          lastH = nextH
          onPreviewResizeRef.current(id, nextSpan, nextH)
        }

        setResizeState({
          activeId: id,
          label: meta.title,
          span: nextSpan,
          h: nextH,
          pointerX: ev.clientX,
          pointerY: ev.clientY
        })
      }

      const onPointerUp = (): void => {
        cleanup()
        if (started) {
          onCommitResizeRef.current(id, lastSpan, lastH)
        }
        setResizeState(null)
      }

      const cancelActiveResize = (): void => {
        cleanup()
        if (started) {
          onCancelRef.current?.()
        }
        setResizeState(null)
      }

      const onPointerCancel = (): void => {
        cancelActiveResize()
      }

      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.key === 'Escape') {
          ev.preventDefault()
          cancelActiveResize()
        }
      }

      cleanupRef.current = cleanup
      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerCancel)
      window.addEventListener('keydown', onKeyDown)
    },
    [gridRef, itemRefs]
  )

  return {
    resizeState,
    startResize
  }
}

/**
 * Smooth FLIP animation whenever items move across the 2D grid.
 */
export function useFlipGridAnimation<TId extends string>(
  itemRefs: React.RefObject<Map<TId, HTMLElement>>,
  layoutKey: string
): () => void {
  const prevRectsRef = useRef<Map<TId, RectBox>>(new Map())

  const snapshotRects = useCallback((): void => {
    const map = itemRefs.current
    if (!map) return
    for (const [id, el] of map.entries()) {
      const r = el.getBoundingClientRect()
      prevRectsRef.current.set(id, {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom
      })
    }
  }, [itemRefs])

  useIsomorphicLayoutEffect(() => {
    const map = itemRefs.current
    if (!map) return

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const toAnimate: HTMLElement[] = []

    for (const [id, el] of map.entries()) {
      const oldRect = prevRectsRef.current.get(id)

      let midFlightX = 0
      let midFlightY = 0
      if (oldRect && typeof DOMMatrix !== 'undefined') {
        const computedTransform = window.getComputedStyle(el).transform
        if (computedTransform && computedTransform !== 'none') {
          try {
            const matrix = new DOMMatrix(computedTransform)
            midFlightX = matrix.m41
            midFlightY = matrix.m42
          } catch {
            // Ignore unparseable transform
          }
        }
      }

      el.style.transition = 'none'
      el.style.transform = ''

      const newRect = el.getBoundingClientRect()
      prevRectsRef.current.set(id, {
        left: newRect.left,
        right: newRect.right,
        top: newRect.top,
        bottom: newRect.bottom
      })

      if (!oldRect || prefersReducedMotion) continue

      const dx = oldRect.left + midFlightX - newRect.left
      const dy = oldRect.top + midFlightY - newRect.top
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
        el.style.willChange = 'transform'
        toAnimate.push(el)
      }
    }

    if (toAnimate.length === 0) return

    void toAnimate[0].offsetHeight

    let cleanupTimer: ReturnType<typeof setTimeout> | null = null
    const raf = requestAnimationFrame(() => {
      for (const el of toAnimate) {
        el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
        el.style.transform = 'translate3d(0, 0, 0)'
      }
      cleanupTimer = setTimeout(() => {
        for (const el of toAnimate) {
          el.style.transition = ''
          el.style.transform = ''
          el.style.willChange = ''
        }
      }, 240)
    })

    return () => {
      cancelAnimationFrame(raf)
      if (cleanupTimer) clearTimeout(cleanupTimer)
    }
  }, [itemRefs, layoutKey])

  return snapshotRects
}
