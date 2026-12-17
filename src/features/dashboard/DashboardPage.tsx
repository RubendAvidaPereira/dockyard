import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpCircle,
  Check,
  Cpu,
  GripVertical,
  LayoutGrid,
  Maximize2,
  MemoryStick,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Space
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import {
  queryKeys,
  useContainers,
  useDiskUsage,
  useEngineStatus,
  useImages,
  useMcpStatus,
  useNetworks,
  usePlatformInfo,
  useSettings,
  useStacks,
  useSystemInfo,
  useVolumes,
  useWslDistros
} from '@/hooks/useDockerQueries'
import { useEngineStatsHistory } from '@/hooks/useEngineStatsHistory'
import { useEngineUpdater } from '@/hooks/useEngineUpdater'
import { formatBytes } from '@/utils/format'
import { Badge, Button, EmptyState, PulsingDot } from '@/components/ui'
import {
  LiveCpuWidget,
  LiveMemoryWidget
} from '@/features/dashboard/components/LiveTelemetryCharts'
import {
  ContainerHealthWidget,
  DiskBreakdownWidget,
  TopConsumersWidget
} from '@/features/dashboard/components/ResourceChartsRow'
import { ContainersActivityRow } from '@/features/dashboard/components/ContainersActivityRow'
import { KpiCardWidget } from '@/features/dashboard/components/KpiCardWidget'
import { DashboardWidgetFrame } from '@/features/dashboard/components/DashboardWidgetFrame'
import {
  ExposedPortsWidget,
  HostSwitcherWidget,
  NetworksOverviewWidget,
  QuickActionsWidget,
  RecentEventsWidget,
  StacksOverviewWidget
} from '@/features/dashboard/components/ExtraWidgets'
import {
  GRID_ROW_STEP_PX,
  getWidgetMeta,
  isDefaultDashboardLayout,
  isSpacerWidgetId,
  resizeWidget,
  resolveGridPlacement,
  resolveHeightOverlaps,
  sortWidgetsVisually,
  type DashboardWidgetConfig,
  type DashboardWidgetId,
  type DashboardWidgetSpan
} from '@/features/dashboard/dashboardLayout'
import {
  useFlipGridAnimation,
  useFreeformGridDrag,
  useFreeformWidgetResize
} from '@/features/dashboard/useGridDragReorder'

const SPAN_LABELS: Record<DashboardWidgetSpan, string> = {
  10: '1/6',
  12: '1/5',
  15: '1/4',
  20: '1/3',
  30: '1/2',
  40: '2/3',
  60: 'Full'
}

export const Dashboard: React.FC = () => {
  const queryClient = useQueryClient()
  const {
    setActiveNav,
    recentEvents,
    dashboardLayout,
    placeDashboardWidget,
    setDashboardWidgetHeight,
    resizeDashboardWidget,
    toggleDashboardWidgetVisibility,
    addDashboardSpacer,
    removeDashboardSpacer,
    resetDashboardLayout
  } = useAppStore()
  const [customizeMode, setCustomizeMode] = useState(false)
  const [previewTarget, setPreviewTarget] = useState<{
    id: DashboardWidgetId
    x: number
    y: number
  } | null>(null)
  const [previewResize, setPreviewResize] = useState<{
    id: DashboardWidgetId
    span: DashboardWidgetSpan
    h: number
  } | null>(null)
  const [customizeHeights, setCustomizeHeights] = useState<Map<DashboardWidgetId, number>>(
    () => new Map()
  )
  const [pendingScrollId, setPendingScrollId] = useState<DashboardWidgetId | null>(null)
  const [justAddedId, setJustAddedId] = useState<DashboardWidgetId | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const snapshotRectsRef = useRef<(() => void) | null>(null)

  const { data: engineStatus } = useEngineStatus()
  const connected = engineStatus?.connected ?? false
  const { data: platform } = usePlatformInfo()
  const isLinux = platform?.os === 'linux'
  const supportsWsl = platform?.supportsWsl ?? !isLinux
  const { data: settings } = useSettings()
  const hostSwitcherEnabled =
    customizeMode ||
    dashboardLayout.widgets.some((w) => w.id === 'host-switcher' && w.visible)
  const { data: wslDistros = [] } = useWslDistros(supportsWsl && hostSwitcherEnabled)

  const { data: info, isFetching: infoFetching } = useSystemInfo(connected)
  const { data: df } = useDiskUsage(connected)
  const { data: containers = [] } = useContainers(connected)
  const { data: stacks = [] } = useStacks(connected)
  const { data: images = [] } = useImages(connected)
  const { data: volumes = [] } = useVolumes(connected)
  const { data: networks = [] } = useNetworks(connected)
  const { data: mcpStatus } = useMcpStatus()
  const {
    isBusy: engineUpdateBusy,
    shouldShowBadge: engineUpdateBadge,
    targetVersion: engineTargetVersion,
    setModalOpen: setEngineUpdateModalOpen
  } = useEngineUpdater()

  const runningContainers = containers.filter((c) => c.state === 'running')

  const { history, latest, isLoading, paused, setPaused } = useEngineStatsHistory(
    connected,
    info?.memTotal ?? 0,
    3000,
    engineStatus?.targetLabel ?? 'default'
  )

  const handleReportHeight = useCallback(
    (id: DashboardWidgetId, rowUnits: number) => {
      if (customizeMode) {
        setCustomizeHeights((prev) => {
          if (prev.get(id) === rowUnits) return prev
          const next = new Map(prev)
          next.set(id, rowUnits)
          return next
        })
      } else {
        setDashboardWidgetHeight(id, rowUnits)
      }
    },
    [customizeMode, setDashboardWidgetHeight]
  )

  const displayBaseWidgets = useMemo(() => {
    if (!customizeMode) return dashboardLayout.widgets
    return resolveHeightOverlaps(dashboardLayout.widgets, customizeHeights)
  }, [customizeMode, dashboardLayout.widgets, customizeHeights])

  const effectiveWidgets = useMemo(() => {
    if (previewResize) {
      return resizeWidget(
        {
          version: 3,
          widgets: displayBaseWidgets,
          kpis: dashboardLayout.kpis
        },
        previewResize.id,
        previewResize.span,
        previewResize.h
      ).widgets
    }
    if (previewTarget) {
      const heights = customizeMode ? customizeHeights : undefined
      return resolveGridPlacement(
        displayBaseWidgets,
        previewTarget.id,
        previewTarget.x,
        previewTarget.y,
        heights
      )
    }
    return displayBaseWidgets
  }, [
    displayBaseWidgets,
    dashboardLayout.kpis,
    previewResize,
    previewTarget,
    customizeMode,
    customizeHeights
  ])

  const handleCommitMove = useCallback(
    (id: DashboardWidgetId, targetX: number, targetY: number) => {
      setPreviewTarget(null)
      if (!customizeMode) {
        placeDashboardWidget(id, targetX, targetY)
        return
      }
      const mover = dashboardLayout.widgets.find((w) => w.id === id)
      const moverSpan = mover?.span ?? 20
      let committedY = targetY
      for (const upperDisplay of displayBaseWidgets) {
        if (!upperDisplay.visible || upperDisplay.id === id) continue
        const upperCustomH = customizeHeights.get(upperDisplay.id) ?? upperDisplay.h
        const overlapsX =
          targetX < upperDisplay.x + upperDisplay.span && targetX + moverSpan > upperDisplay.x
        if (overlapsX && targetY === upperDisplay.y + upperCustomH) {
          const upperSaved = dashboardLayout.widgets.find((w) => w.id === upperDisplay.id)
          if (upperSaved) {
            committedY = upperSaved.y + upperSaved.h
          }
          break
        }
      }
      placeDashboardWidget(id, targetX, committedY)
    },
    [customizeMode, dashboardLayout.widgets, displayBaseWidgets, customizeHeights, placeDashboardWidget]
  )

  const handleCommitResize = useCallback(
    (id: DashboardWidgetId, span: DashboardWidgetSpan, h: number) => {
      setPreviewResize(null)
      resizeDashboardWidget(id, span, h)
    },
    [resizeDashboardWidget]
  )

  const { dragState, registerItemRef, startDrag, handleClickCapture, itemRefs } =
    useFreeformGridDrag({
      gridRef,
      widgets: displayBaseWidgets,
      heightOverrides: customizeMode ? customizeHeights : undefined,
      onDragStart: () => {
        snapshotRectsRef.current?.()
      },
      onPreviewMove: (id, x, y) => {
        setPreviewTarget({ id, x, y })
      },
      onCommitMove: handleCommitMove,
      onCancel: () => {
        setPreviewTarget(null)
      }
    })

  const { resizeState, startResize } = useFreeformWidgetResize({
    gridRef,
    itemRefs,
    widgets: displayBaseWidgets,
    onResizeStart: () => {
      snapshotRectsRef.current?.()
    },
    onPreviewResize: (id, span, h) => {
      setPreviewResize({ id, span, h })
    },
    onCommitResize: handleCommitResize,
    onCancel: () => {
      setPreviewResize(null)
    }
  })

  const visibleWidgets = useMemo(
    () => sortWidgetsVisually(effectiveWidgets.filter((w) => w.visible)),
    [effectiveWidgets]
  )
  const alignedRowSpans = useMemo(() => {
    const groups = new Map<string, DashboardWidgetConfig[]>()
    for (const w of visibleWidgets) {
      if (w.customH !== undefined) continue
      const meta = getWidgetMeta(w.id)
      const key = `${w.y}:${meta.defaultH}`
      const list = groups.get(key)
      if (list) {
        list.push(w)
      } else {
        groups.set(key, [w])
      }
    }
    const result = new Map<DashboardWidgetId, number>()
    for (const group of groups.values()) {
      if (group.length < 2) continue
      const sharedH = Math.max(
        ...group.map((w) => Math.max(w.h, getWidgetMeta(w.id).defaultH))
      )
      for (const w of group) {
        result.set(w.id, sharedH)
      }
    }
    return result
  }, [visibleWidgets])
  const hiddenWidgets = dashboardLayout.widgets.filter((w) => !w.visible)
  const isDefaultLayout = isDefaultDashboardLayout(dashboardLayout)

  const layoutOrderKey = visibleWidgets
    .map((w) => `${w.id}:${w.x}:${w.y}:${w.span}:${w.customH ?? w.h}`)
    .join('|')
  snapshotRectsRef.current = useFlipGridAnimation(itemRefs, layoutOrderKey)

  const maxBottomRows = useMemo(() => {
    const heights = customizeMode ? customizeHeights : undefined
    return visibleWidgets.reduce(
      (max, w) => Math.max(max, w.y + Math.max(w.customH ?? 0, heights?.get(w.id) ?? w.h)),
      12
    )
  }, [visibleWidgets, customizeMode, customizeHeights])

  const showDropSpace = customizeMode || dragState !== null || resizeState !== null

  const handleRefresh = (): void => {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo }),
      queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage }),
      queryClient.invalidateQueries({ queryKey: queryKeys.containers }),
      queryClient.invalidateQueries({ queryKey: queryKeys.stacks }),
      queryClient.invalidateQueries({ queryKey: queryKeys.images }),
      queryClient.invalidateQueries({ queryKey: queryKeys.volumes }),
      queryClient.invalidateQueries({ queryKey: queryKeys.networks })
    ])
  }

  const handleAddHiddenWidget = (id: DashboardWidgetId): void => {
    toggleDashboardWidgetVisibility(id)
    setPendingScrollId(id)
  }

  const handleAddSpacer = (): void => {
    const beforeIds = new Set(dashboardLayout.widgets.map((w) => w.id))
    addDashboardSpacer(15)
    const added = useAppStore
      .getState()
      .dashboardLayout.widgets.find((w) => !beforeIds.has(w.id))
    if (added) {
      setPendingScrollId(added.id)
    }
  }

  useEffect(() => {
    if (!pendingScrollId) return
    const el = itemRefs.current.get(pendingScrollId)
    if (!el) return

    const targetId = pendingScrollId
    setPendingScrollId(null)
    setJustAddedId(targetId)

    const raf = requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
    })
    const clearTimer = window.setTimeout(() => {
      setJustAddedId((curr) => (curr === targetId ? null : curr))
    }, 1600)

    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(clearTimer)
    }
  }, [pendingScrollId, visibleWidgets, itemRefs])

  const renderWidgetContent = (widget: DashboardWidgetConfig): React.ReactNode => {
    const adaptiveChartHeight = widget.customH
      ? Math.max(150, (widget.customH - 5) * GRID_ROW_STEP_PX)
      : 208
    const adaptiveMaxItems = widget.customH
      ? Math.max(3, Math.floor((widget.customH - 3) / 2))
      : undefined

    switch (widget.id) {
      case 'kpi-containers':
      case 'kpi-stacks':
      case 'kpi-images':
      case 'kpi-volumes':
      case 'kpi-networks': {
        const kpiId = widget.id.slice('kpi-'.length) as
          | 'containers'
          | 'stacks'
          | 'images'
          | 'volumes'
          | 'networks'
        return (
          <KpiCardWidget
            kpiId={kpiId}
            customizeMode={customizeMode}
            compact={widget.customH !== undefined && widget.customH <= 4}
            containers={containers}
            stacks={stacks}
            images={images}
            volumes={volumes}
            networks={networks}
            df={df}
            onNavigate={setActiveNav}
          />
        )
      }
      case 'live-cpu':
        return (
          <LiveCpuWidget
            history={history}
            latest={latest}
            runningContainers={runningContainers.length}
            isLoading={isLoading}
            paused={paused}
            onTogglePause={() => setPaused((p) => !p)}
            chartHeight={adaptiveChartHeight}
          />
        )
      case 'live-memory':
        return (
          <LiveMemoryWidget
            history={history}
            latest={latest}
            runningContainers={runningContainers.length}
            memTotalBytes={info?.memTotal ?? 0}
            isLoading={isLoading}
            chartHeight={adaptiveChartHeight}
          />
        )
      case 'disk-breakdown':
        return <DiskBreakdownWidget df={df} images={images} />
      case 'container-health':
        return <ContainerHealthWidget containers={containers} stacks={stacks} />
      case 'top-consumers':
        return <TopConsumersWidget images={images} latestStats={latest} />
      case 'active-containers':
        return (
          <ContainersActivityRow
            containers={containers}
            latestStats={latest}
            span={widget.span}
            maxItems={adaptiveMaxItems}
          />
        )
      case 'stacks-overview':
        return <StacksOverviewWidget stacks={stacks} maxItems={adaptiveMaxItems} />
      case 'exposed-ports':
        return <ExposedPortsWidget containers={containers} maxItems={adaptiveMaxItems} />
      case 'recent-events':
        return (
          <RecentEventsWidget
            events={recentEvents}
            containers={containers}
            maxItems={adaptiveMaxItems}
          />
        )
      case 'networks-overview':
        return <NetworksOverviewWidget networks={networks} maxItems={adaptiveMaxItems} />
      case 'quick-actions':
        return <QuickActionsWidget span={widget.span} />
      case 'host-switcher':
        return (
          <HostSwitcherWidget
            engineStatus={engineStatus}
            sshTargets={settings?.sshTargets ?? []}
            wslDistros={wslDistros}
            supportsWsl={supportsWsl}
            isLinux={isLinux}
          />
        )
      default:
        return isSpacerWidgetId(widget.id) ? null : null
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-5 dockyard-page-container">
      {/* Hero Engine Header */}
      <div className="rounded-2xl bg-surface border border-border p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <h1 className="text-lg font-semibold text-primary">
              {info?.name ?? 'Docker Engine'}
            </h1>
            <Badge variant="success">
              <span className="w-1.5 h-1.5 rounded-full bg-success" />
              {engineStatus?.targetLabel}
            </Badge>
            {mcpStatus?.running && <Badge variant="accent">MCP :{mcpStatus.port}</Badge>}
            {(engineUpdateBusy || engineUpdateBadge) && (
              <button
                type="button"
                onClick={() => setEngineUpdateModalOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-accent-soft text-accent border border-accent/35 hover:bg-accent/20 transition-colors"
                title={
                  engineUpdateBusy
                    ? 'Docker Engine update in progress'
                    : `Docker Engine v${engineTargetVersion} available`
                }
              >
                {engineUpdateBusy ? (
                  <>
                    <PulsingDot size="xs" />
                    <span>Updating Engine...</span>
                  </>
                ) : (
                  <>
                    <ArrowUpCircle className="w-3 h-3" />
                    <span>Engine v{engineTargetVersion} available</span>
                  </>
                )}
              </button>
            )}
          </div>
          <p className="text-xs text-secondary">
            Docker v{info?.serverVersion ?? '—'} · API {info?.apiVersion ?? '—'} ·{' '}
            {info?.os ?? '—'} ({info?.architecture ?? '—'}) · Driver {info?.driver ?? '—'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-secondary min-w-0">
          <div className="h-8 flex items-center gap-1.5 px-2.5 sm:px-3 rounded-lg bg-elevated/60 border border-border">
            <Cpu className="w-3.5 h-3.5 text-accent shrink-0" />
            <span>{info?.cpus ?? 0} CPUs</span>
          </div>
          <div className="h-8 flex items-center gap-1.5 px-2.5 sm:px-3 rounded-lg bg-elevated/60 border border-border">
            <MemoryStick className="w-3.5 h-3.5 text-accent shrink-0" />
            <span>{formatBytes(info?.memTotal ?? 0)} RAM</span>
          </div>
          <Button
            size="sm"
            variant={customizeMode ? 'primary' : 'secondary'}
            className="h-8 !py-0"
            onClick={() => setCustomizeMode((v) => !v)}
            title={customizeMode ? 'Finish customizing dashboard' : 'Customize dashboard layout'}
          >
            {customizeMode ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Done</span>
              </>
            ) : (
              <>
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Customize</span>
              </>
            )}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="h-8 w-8 !p-0"
            onClick={handleRefresh}
            title="Refresh telemetry"
          >
            {infoFetching ? <PulsingDot size="sm" /> : <RefreshCw className="w-3.5 h-3.5" />}
          </Button>
        </div>
      </div>

      {/* Customize Toolbar */}
      {customizeMode && (
        <div className="rounded-xl bg-surface border border-accent/40 p-3.5 space-y-3 min-w-0">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 min-w-0">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
              <div className="p-1.5 rounded-lg bg-accent-soft text-accent shrink-0">
                <LayoutGrid className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-primary">Customize Dashboard</div>
                <p className="text-[11px] text-secondary">
                  Drag cards anywhere to move them, or drag bottom-right corners to resize width
                  and height.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Button
                size="sm"
                variant="secondary"
                onClick={handleAddSpacer}
                title="Add an optional spacer block"
              >
                <Space className="w-3.5 h-3.5" />
                <span>Add Spacer</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={isDefaultLayout}
                onClick={resetDashboardLayout}
                title="Restore default widget positions, sizes, and visibility"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Default</span>
              </Button>
              <Button size="sm" variant="primary" onClick={() => setCustomizeMode(false)}>
                <Check className="w-3.5 h-3.5" />
                <span>Done</span>
              </Button>
            </div>
          </div>

          {hiddenWidgets.length > 0 && (
            <div className="pt-2.5 border-t border-border space-y-1.5">
              <div className="text-[11px] font-medium text-secondary">
                Add widgets ({hiddenWidgets.length} available):
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {hiddenWidgets.map((w) => {
                  const meta = getWidgetMeta(w.id)
                  return (
                    <button
                      key={w.id}
                      type="button"
                      title={meta.description}
                      onClick={() => handleAddHiddenWidget(w.id)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-elevated hover:bg-accent-soft border border-border hover:border-accent/40 text-primary hover:text-accent transition-colors"
                    >
                      <Plus className="w-3 h-3 text-accent" />
                      <span>{meta.title}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Freeform 2D Grid */}
      {visibleWidgets.length === 0 ? (
        <EmptyState
          icon={<LayoutGrid className="w-6 h-6" />}
          title="No dashboard widgets visible"
          description="You have hidden all widgets from your dashboard. Restore individual widgets above or reset to the default layout."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {!customizeMode && (
                <Button size="sm" variant="secondary" onClick={() => setCustomizeMode(true)}>
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Customize
                </Button>
              )}
              <Button size="sm" variant="primary" onClick={resetDashboardLayout}>
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Default Layout
              </Button>
            </div>
          }
        />
      ) : (
        <div
          className={`relative -mx-2 ${showDropSpace ? 'dockyard-dashboard-grid-active' : ''}`}
          style={
            showDropSpace
              ? ({
                  '--grid-min-h': `${(maxBottomRows + 8) * GRID_ROW_STEP_PX}px`
                } as React.CSSProperties)
              : undefined
          }
        >
          <div
            ref={gridRef}
            className="relative grid grid-cols-1 dockyard-dashboard-grid items-start"
          >
            {visibleWidgets.map((widget, idx) => (
              <DashboardWidgetFrame
                key={widget.id}
                widget={widget}
                index={idx}
                customizeMode={customizeMode}
                isDragSource={dragState?.activeId === widget.id}
                isResizeSource={resizeState?.activeId === widget.id}
                isJustAdded={justAddedId === widget.id}
                alignedRowSpan={alignedRowSpans.get(widget.id)}
                registerRef={registerItemRef(widget.id)}
                onStartDrag={startDrag}
                onStartResize={startResize}
                onClickCapture={handleClickCapture}
                onHide={toggleDashboardWidgetVisibility}
                onRemoveSpacer={removeDashboardSpacer}
                onReportHeight={handleReportHeight}
              >
                {renderWidgetContent(widget)}
              </DashboardWidgetFrame>
            ))}
          </div>
        </div>
      )}

      {dragState && (
        <div
          className="fixed z-50 pointer-events-none rounded-xl bg-surface/90 backdrop-blur-md border-2 border-accent shadow-2xl px-3.5 py-2.5 flex items-center gap-2 text-xs font-semibold text-primary"
          style={{
            left: dragState.pointerX - Math.min(dragState.grabOffsetX, 120),
            top: dragState.pointerY - Math.min(dragState.grabOffsetY, 24)
          }}
        >
          <GripVertical className="w-4 h-4 text-accent" />
          <span>{dragState.label}</span>
        </div>
      )}

      {resizeState && (
        <div
          className="fixed z-50 pointer-events-none rounded-lg bg-surface/95 backdrop-blur-md border border-accent shadow-xl px-2.5 py-1.5 flex items-center gap-1.5 text-[11px] font-medium text-primary"
          style={{
            left: resizeState.pointerX + 12,
            top: resizeState.pointerY + 12
          }}
        >
          <Maximize2 className="w-3 h-3 text-accent" />
          <span>
            {SPAN_LABELS[resizeState.span]} · {resizeState.h * GRID_ROW_STEP_PX}px
          </span>
        </div>
      )}
    </div>
  )
}
