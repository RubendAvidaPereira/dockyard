import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EyeOff, GripHorizontal, GripVertical, Space, Trash2 } from 'lucide-react'
import {
  GRID_ROW_STEP_PX,
  computeGridRowUnits,
  getWidgetMeta,
  isKpiWidgetId,
  isSpacerWidgetId,
  type DashboardWidgetConfig,
  type DashboardWidgetId,
  type DashboardWidgetSpan
} from '@/features/dashboard/dashboardLayout'

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' && typeof document !== 'undefined' ? useLayoutEffect : useEffect

const WIDGET_SPAN_CLASS: Record<DashboardWidgetSpan, string> = {
  10: 'dockyard-span-10',
  12: 'dockyard-span-12',
  15: 'dockyard-span-15',
  20: 'dockyard-span-20',
  30: 'dockyard-span-30',
  40: 'dockyard-span-40',
  60: 'dockyard-span-60'
}

const SPAN_LABELS: Record<DashboardWidgetSpan, string> = {
  10: '1/6',
  12: '1/5',
  15: '1/4',
  20: '1/3',
  30: '1/2',
  40: '2/3',
  60: 'Full'
}

export function computeGridRowSpan(contentHeightPx: number): number {
  return computeGridRowUnits(contentHeightPx)
}

interface DashboardWidgetFrameProps {
  widget: DashboardWidgetConfig
  index: number
  customizeMode: boolean
  isDragSource: boolean
  isResizeSource: boolean
  isJustAdded?: boolean
  alignedRowSpan?: number
  registerRef: (node: HTMLElement | null) => void
  onStartDrag: (
    id: DashboardWidgetId,
    label: string,
    e: React.PointerEvent<HTMLElement>,
    allowInteractiveCheck?: boolean
  ) => void
  onStartResize: (id: DashboardWidgetId, e: React.PointerEvent<HTMLElement>) => void
  onClickCapture: (e: React.MouseEvent<HTMLElement>) => void
  onHide: (id: DashboardWidgetId) => void
  onRemoveSpacer: (id: DashboardWidgetId) => void
  onReportHeight: (id: DashboardWidgetId, rowUnits: number) => void
  children: React.ReactNode
}

export const DashboardWidgetFrame: React.FC<DashboardWidgetFrameProps> = ({
  widget,
  index,
  customizeMode,
  isDragSource,
  isResizeSource,
  isJustAdded = false,
  alignedRowSpan,
  registerRef,
  onStartDrag,
  onStartResize,
  onClickCapture,
  onHide,
  onRemoveSpacer,
  onReportHeight,
  children
}) => {
  const meta = getWidgetMeta(widget.id)
  const isSpacer = isSpacerWidgetId(widget.id)
  const isKpi = isKpiWidgetId(widget.id)
  const spanClass = WIDGET_SPAN_CLASS[widget.span]

  const measureRef = useRef<HTMLDivElement>(null)
  const [measuredH, setMeasuredH] = useState<number>(widget.customH ?? widget.h)
  const onReportHeightRef = useRef(onReportHeight)
  onReportHeightRef.current = onReportHeight

  useIsomorphicLayoutEffect(() => {
    const el = measureRef.current
    if (!el) return

    const updateSpan = (): void => {
      const next = computeGridRowUnits(el.offsetHeight + 16)
      setMeasuredH((prev) => (prev === next ? prev : next))
      onReportHeightRef.current(widget.id, next)
    }

    updateSpan()

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateSpan)
    observer.observe(el)
    return () => observer.disconnect()
  }, [customizeMode, widget.span, widget.customH, widget.id])

  const effectiveMinRows = widget.customH ?? alignedRowSpan
  const effectiveRowSpan = Math.max(effectiveMinRows ?? 0, widget.h, measuredH)
  const gridStyle = {
    '--widget-col-start': String(widget.x + 1),
    '--widget-row-start': String(widget.y + 1),
    '--widget-row-span': String(effectiveRowSpan)
  } as React.CSSProperties

  const customMinHeightStyle: React.CSSProperties | undefined = effectiveMinRows
    ? { minHeight: `${Math.max(80, effectiveMinRows * GRID_ROW_STEP_PX - 16)}px` }
    : undefined

  if (isSpacer && !customizeMode) {
    return (
      <div
        ref={registerRef}
        data-widget-id={widget.id}
        aria-hidden="true"
        style={gridStyle}
        className={`hidden lg:block dockyard-dashboard-item min-w-0 p-2 ${spanClass}`}
      />
    )
  }

  const handleFramePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (customizeMode || isKpi) {
      onStartDrag(widget.id, meta.title, e, true)
      return
    }
    if (!isSpacer) {
      const rect = e.currentTarget.getBoundingClientRect()
      if (e.clientY - rect.top <= 62) {
        onStartDrag(widget.id, meta.title, e, true)
      }
    }
  }

  const wiggleClass =
    customizeMode && !isDragSource && !isResizeSource
      ? index % 2 === 0
        ? 'dockyard-ios-wiggle'
        : 'dockyard-ios-wiggle-alt'
      : ''

  return (
    <div
      ref={registerRef}
      data-widget-id={widget.id}
      onPointerDown={handleFramePointerDown}
      onClickCapture={onClickCapture}
      style={gridStyle}
      className={`group relative dockyard-dashboard-item min-w-0 p-2 ${spanClass}`}
    >
      <div
        ref={measureRef}
        style={customMinHeightStyle}
        className={`relative min-w-0 flex flex-col rounded-xl transition-colors ${wiggleClass} ${
          customizeMode ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        {customizeMode && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-20 rounded-xl border border-dashed transition-colors ${
              isDragSource || isResizeSource || isJustAdded
                ? 'border-2 border-accent bg-accent-soft/20 ring-2 ring-accent/35'
                : 'border-accent/70 bg-accent-soft/5'
            }`}
          />
        )}

        {!customizeMode && (
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation()
              onStartDrag(widget.id, meta.title, e, false)
            }}
            title={`Drag to move ${meta.title}`}
            aria-label={`Drag to move ${meta.title}`}
            className="absolute -top-2.5 left-1/2 -translate-x-1/2 z-20 inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-surface/95 border border-border text-secondary hover:text-accent hover:border-accent/60 shadow-sm opacity-0 group-hover:opacity-90 hover:!opacity-100 focus:opacity-100 transition-opacity cursor-grab active:cursor-grabbing"
          >
            <GripHorizontal className="w-3.5 h-3.5" />
          </button>
        )}

        {isDragSource && (
          <div className="pointer-events-none absolute top-2 right-2 z-30 px-2 py-0.5 rounded-md bg-accent text-on-accent text-[10px] font-semibold shadow-sm">
            Drop Slot
          </div>
        )}

        {customizeMode && (
          <>
            <div className="pointer-events-none absolute -top-2.5 left-2.5 z-30 max-w-[calc(100%-44px)] inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface/95 border border-accent/60 shadow-sm text-[10px] font-semibold text-primary">
              <GripVertical className="w-3 h-3 text-accent shrink-0" />
              <span className="truncate">{meta.title}</span>
            </div>

            <div className="absolute -top-2.5 right-2 z-30" data-no-drag>
              {isSpacer ? (
                <button
                  type="button"
                  onClick={() => onRemoveSpacer(widget.id)}
                  className="p-1 rounded-full bg-surface border border-border text-secondary hover:text-danger hover:border-danger/50 shadow-sm transition-colors"
                  title="Remove spacer"
                  aria-label="Remove spacer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onHide(widget.id)}
                  className="p-1 rounded-full bg-surface border border-border text-secondary hover:text-danger hover:border-danger/50 shadow-sm transition-colors"
                  title={`Hide ${meta.title}`}
                  aria-label={`Hide ${meta.title}`}
                >
                  <EyeOff className="w-3 h-3" />
                </button>
              )}
            </div>
          </>
        )}

        <div
          className={`flex-1 min-w-0 flex flex-col [&>*]:flex-1 ${
            isDragSource ? 'opacity-20 pointer-events-none' : ''
          }`}
        >
          {isSpacer ? (
            <div className="flex-1 min-h-[96px] rounded-xl border border-dashed border-border/80 bg-elevated/20 flex flex-col items-center justify-center text-center px-3 py-4">
              <Space className="w-4 h-4 text-muted mb-1" />
              <div className="text-xs font-medium text-secondary">
                Empty Spacer · {SPAN_LABELS[widget.span]}
              </div>
              <div className="text-[11px] text-muted mt-0.5">
                Drag corner to resize
              </div>
            </div>
          ) : (
            children
          )}
        </div>

        {customizeMode && (
          <button
            type="button"
            data-no-drag="true"
            onPointerDown={(e) => onStartResize(widget.id, e)}
            title={`Drag corner to resize ${meta.title}`}
            aria-label={`Resize ${meta.title}`}
            className="hidden lg:flex absolute bottom-1 right-1 z-30 w-5 h-5 items-end justify-end p-1 rounded-md text-secondary hover:text-accent cursor-nwse-resize transition-colors"
          >
            <svg
              viewBox="0 0 12 12"
              className="w-3 h-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            >
              <path d="M10.5 3.5L3.5 10.5" />
              <path d="M10.5 7.5L7.5 10.5" />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}
