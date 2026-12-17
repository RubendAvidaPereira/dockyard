import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/app/store/appStore'
import {
  addSpacerWidget,
  boxesOverlap,
  createDefaultDashboardLayout,
  DASHBOARD_LAYOUT_STORAGE_KEY,
  findFirstAvailableSlot,
  getWidgetMeta,
  isDefaultDashboardLayout,
  isSpacerWidgetId,
  loadPersistedDashboardLayout,
  nudgeById,
  removeSpacerWidget,
  reorderById,
  resizeWidget,
  resolveGridPlacement,
  resolveHeightOverlaps,
  sanitizeDashboardLayout,
  setWidgetSpan,
  snapXToGrid,
  snapYToGrid,
  toggleKpiVisibility,
  toggleWidgetVisibility,
  WIDGET_CATALOG
} from '@/features/dashboard/dashboardLayout'
import {
  findDropTargetAtPoint,
  isPointInsideRect,
  snapSpanToAllowed
} from '@/features/dashboard/useGridDragReorder'
import {
  computeGridRowSpan,
  DashboardWidgetFrame
} from '@/features/dashboard/components/DashboardWidgetFrame'
import { KpiCardWidget } from '@/features/dashboard/components/KpiCardWidget'
import { LiveCpuWidget, LiveMemoryWidget } from '@/features/dashboard/components/LiveTelemetryCharts'
import {
  ExposedPortsWidget,
  HostSwitcherWidget,
  NetworksOverviewWidget,
  QuickActionsWidget,
  RecentEventsWidget,
  StacksOverviewWidget
} from '@/features/dashboard/components/ExtraWidgets'
import { Dashboard } from '@/features/dashboard/DashboardPage'

describe('dashboardLayout 2D freeform grid helpers', () => {
  it('creates a valid v3 default layout with 2D coordinates', () => {
    const layout = createDefaultDashboardLayout()
    expect(layout.version).toBe(3)
    expect(layout.widgets).toHaveLength(WIDGET_CATALOG.length)
    expect(layout.widgets.find((w) => w.id === 'kpi-containers')).toMatchObject({
      x: 0,
      y: 0,
      span: 12,
      h: 5,
      visible: true
    })
    expect(layout.widgets.find((w) => w.id === 'kpi-networks')).toMatchObject({
      x: 48,
      y: 0,
      span: 12,
      h: 5,
      visible: true
    })
    expect(layout.widgets.find((w) => w.id === 'live-memory')).toMatchObject({
      x: 30,
      y: 5,
      span: 30,
      visible: true
    })
    expect(layout.widgets.find((w) => w.id === 'disk-breakdown')).toMatchObject({ y: 18, h: 12 })
    expect(layout.widgets.find((w) => w.id === 'container-health')).toMatchObject({ y: 18, h: 12 })
    expect(layout.widgets.find((w) => w.id === 'top-consumers')).toMatchObject({ y: 18, h: 12 })
    expect(layout.widgets.find((w) => w.id === 'active-containers')).toMatchObject({ y: 30, h: 11 })
    expect(isDefaultDashboardLayout(layout)).toBe(true)
  })

  it('keeps widgets pinned where dropped and pushes only colliding widgets', () => {
    const layout = createDefaultDashboardLayout()
    // Move kpi-containers into open space at (x: 48, y: 46) below active-containers
    const placedInGap = resolveGridPlacement(layout.widgets, 'kpi-containers', 48, 46)
    expect(placedInGap.find((w) => w.id === 'kpi-containers')).toMatchObject({ x: 48, y: 46 })
    // Other KPIs and charts stay pinned at their exact coordinates
    expect(placedInGap.find((w) => w.id === 'kpi-stacks')).toMatchObject({ x: 12, y: 0 })
    expect(placedInGap.find((w) => w.id === 'live-cpu')).toMatchObject({ x: 0, y: 5 })

    // Stack kpi-stacks directly below kpi-containers at (x: 48, y: 51)
    const stackedVertically = resolveGridPlacement(placedInGap, 'kpi-stacks', 48, 51)
    expect(stackedVertically.find((w) => w.id === 'kpi-stacks')).toMatchObject({ x: 48, y: 51 })

    // Dropping a widget onto live-cpu pushes live-cpu down without moving live-memory
    const collided = resolveGridPlacement(layout.widgets, 'kpi-containers', 0, 5)
    expect(collided.find((w) => w.id === 'kpi-containers')).toMatchObject({ x: 0, y: 5 })
    expect(collided.find((w) => w.id === 'live-cpu')?.y).toBe(10)
    expect(collided.find((w) => w.id === 'live-memory')?.y).toBe(5)
  })

  it('snaps X and Y strictly to structured grid columns and aligned row bands', () => {
    expect(boxesOverlap({ x: 0, y: 0, span: 12, h: 5 }, { x: 12, y: 0, span: 12, h: 5 })).toBe(
      false
    )
    expect(boxesOverlap({ x: 0, y: 0, span: 15, h: 5 }, { x: 12, y: 0, span: 12, h: 5 })).toBe(
      true
    )

    // 1/3 (20) snaps strictly to [0, 20, 40]
    expect(snapXToGrid(17, 20)).toBe(20)
    expect(snapXToGrid(28, 20)).toBe(20)
    expect(snapXToGrid(33, 20)).toBe(40)
    expect(snapXToGrid(99, 20)).toBe(40)

    // 1/5 (12) snaps strictly to [0, 12, 24, 36, 48] or aligned widget edges
    expect(snapXToGrid(11.1, 12)).toBe(12)
    expect(snapXToGrid(14, 12)).toBe(12)
    expect(snapXToGrid(7.1, 12, [{ x: 8, y: 0, span: 12, h: 5 }])).toBe(8)

    // Y snaps cleanly to neighbor top/bottom edges or 5-row bands
    expect(snapYToGrid(6.2, [{ x: 0, y: 5, span: 30, h: 13 }])).toBe(5)
    expect(snapYToGrid(17.1, [{ x: 0, y: 5, span: 30, h: 13 }])).toBe(18)
    expect(snapYToGrid(27.2)).toBe(25)
  })

  it('resolves Customize-mode vertical height overlaps and finds available slots', () => {
    const layout = createDefaultDashboardLayout()
    const overrides = new Map([['kpi-containers' as const, 8]])
    const expanded = resolveHeightOverlaps(layout.widgets, overrides)
    // live-cpu (x: 0..30) was at y: 5, overlaps expanded kpi-containers (y: 0..8) -> pushed to 8
    expect(expanded.find((w) => w.id === 'live-cpu')?.y).toBe(8)
    // live-memory (x: 30..60) does not overlap kpi-containers -> stays at y: 5
    expect(expanded.find((w) => w.id === 'live-memory')?.y).toBe(5)

    // With kpi-containers removed from y:0..5 x:0..12, slot finder finds (0, 0) for span 12
    const hidden = toggleWidgetVisibility(layout, 'kpi-containers')
    expect(findFirstAvailableSlot(hidden.widgets, 12, 5)).toEqual({ x: 0, y: 0 })
  })

  it('migrates v1 grouped kpi-summary layouts and preserves v3 coordinates', () => {
    expect(isDefaultDashboardLayout(sanitizeDashboardLayout(null))).toBe(true)
    expect(isDefaultDashboardLayout(sanitizeDashboardLayout('corrupt'))).toBe(true)

    const migrated = sanitizeDashboardLayout({
      version: 1,
      widgets: [
        { id: 'live-cpu', span: 4, visible: false },
        { id: 'kpi-summary', span: 12, visible: true },
        { id: 'unknown-widget', span: 6, visible: true },
        { id: 'active-containers', span: 4, visible: true }, // below min -> falls back to 60
        { id: 'spacer-1', span: 3, visible: false }
      ],
      kpis: [
        { id: 'networks', visible: true },
        { id: 'containers', visible: false },
        { id: 'stacks', visible: true },
        { id: 'images', visible: true },
        { id: 'volumes', visible: true }
      ]
    })

    expect(migrated.version).toBe(3)
    expect(migrated.widgets.find((w) => w.id === 'live-cpu')).toMatchObject({
      span: 20,
      visible: false
    })
    expect(migrated.widgets.find((w) => w.id === 'kpi-networks')?.visible).toBe(true)
    expect(migrated.widgets.find((w) => w.id === 'kpi-containers')?.visible).toBe(false)
    expect(migrated.widgets.find((w) => w.id === 'active-containers')?.span).toBe(60)
    expect(migrated.widgets.find((w) => w.id === 'spacer-1')).toMatchObject({
      span: 15,
      visible: true
    })

    const v3 = sanitizeDashboardLayout({
      version: 3,
      widgets: [{ id: 'kpi-containers', x: 36, y: 25, span: 15, h: 6, visible: true }]
    })
    expect(v3.widgets.find((w) => w.id === 'kpi-containers')).toMatchObject({
      x: 36,
      y: 25,
      span: 15,
      h: 6,
      visible: true
    })
  })

  it('reorders, nudges, enforces per-widget min widths, and manages spacers', () => {
    const base = createDefaultDashboardLayout().widgets
    expect(reorderById(base, 'kpi-containers', 'live-memory')[6].id).toBe('kpi-containers')
    expect(nudgeById(base, 'kpi-containers', 1, true)[1].id).toBe('kpi-containers')

    let layout = createDefaultDashboardLayout()
    layout = setWidgetSpan(layout, 'active-containers', 15) // ignored (min 30)
    expect(layout.widgets.find((w) => w.id === 'active-containers')?.span).toBe(60)
    layout = setWidgetSpan(layout, 'active-containers', 30)
    expect(layout.widgets.find((w) => w.id === 'active-containers')?.span).toBe(30)

    layout = addSpacerWidget(layout, 20)
    const spacer = layout.widgets.find((w) => isSpacerWidgetId(w.id))!
    expect(spacer.span).toBe(20)
    layout = removeSpacerWidget(layout, spacer.id)
    expect(layout.widgets.some((w) => w.id === spacer.id)).toBe(false)

    layout = toggleKpiVisibility(layout, 'volumes')
    expect(layout.kpis.find((k) => k.id === 'volumes')?.visible).toBe(false)
  })
})

describe('findDropTargetAtPoint', () => {
  const rects = [
    { id: 'a', rect: { left: 0, right: 100, top: 0, bottom: 100 } },
    { id: 'b', rect: { left: 116, right: 216, top: 0, bottom: 100 } }
  ]

  it('returns the widget containing the pointer, handles small grid gaps, and returns null outside', () => {
    expect(isPointInsideRect(rects[0].rect, 50, 50)).toBe(true)
    expect(isPointInsideRect(rects[0].rect, 150, 50)).toBe(false)
    expect(findDropTargetAtPoint(rects, 50, 50)).toBe('a')
    expect(findDropTargetAtPoint(rects, 150, 50)).toBe('b')
    expect(findDropTargetAtPoint(rects, 104, 50)).toBe('a')
    expect(findDropTargetAtPoint(rects, 400, 400)).toBeNull()
  })
})

describe('appStore dashboard layout persistence', () => {
  const storage = new Map<string, string>()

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
    useAppStore.getState().resetDashboardLayout()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('persists 2D widget placement, corner resizing, spacers, and resets cleanly', () => {
    useAppStore.getState().setDashboardWidgetSpan('live-cpu', 60)
    useAppStore.getState().resizeDashboardWidget('live-memory', 40, 20)
    useAppStore.getState().placeDashboardWidget('kpi-containers', 45, 70)
    useAppStore.getState().toggleDashboardWidgetVisibility('disk-breakdown')
    useAppStore.getState().addDashboardSpacer(15)

    const persistedRaw = storage.get(DASHBOARD_LAYOUT_STORAGE_KEY)
    expect(persistedRaw).toBeTruthy()

    const reloaded = loadPersistedDashboardLayout()
    expect(reloaded.widgets.find((w) => w.id === 'kpi-containers')).toMatchObject({
      x: 45,
      y: 70
    })
    expect(reloaded.widgets.find((w) => w.id === 'live-cpu')?.span).toBe(60)
    expect(reloaded.widgets.find((w) => w.id === 'live-memory')).toMatchObject({
      span: 40,
      customH: 20,
      h: 20
    })
    expect(reloaded.widgets.find((w) => w.id === 'disk-breakdown')?.visible).toBe(false)
    expect(reloaded.widgets.some((w) => w.id === 'spacer-1' && w.span === 15)).toBe(true)

    expect(snapSpanToAllowed(26, 20, [20, 30, 40, 60])).toBe(30)
    expect(snapSpanToAllowed(50, 30, [20, 30, 40, 60])).toBe(30) // clamped to x + span <= 60
    const resized = resizeWidget(reloaded, 'kpi-containers', 10, 2) // minH 4 and span 10 enforced
    expect(resized.widgets.find((w) => w.id === 'kpi-containers')).toMatchObject({
      span: 10,
      customH: 4
    })

    // maxH and width caps are enforced on resize, snapSpanToAllowed, and sanitize
    expect(snapSpanToAllowed(60, 12, getWidgetMeta('kpi-stacks').allowedSpans)).toBe(30)
    expect(snapSpanToAllowed(60, 0, getWidgetMeta('disk-breakdown').allowedSpans)).toBe(40)

    const cappedKpi = resizeWidget(resized, 'kpi-stacks', 30, 40)
    const cappedKpiWidget = cappedKpi.widgets.find((w) => w.id === 'kpi-stacks')
    expect(cappedKpiWidget?.span).toBe(Math.max(...getWidgetMeta('kpi-stacks').allowedSpans))
    expect(cappedKpiWidget?.span).toBe(30)
    expect(cappedKpiWidget?.customH).toBe(getWidgetMeta('kpi-stacks').maxH)
    expect(cappedKpiWidget?.customH).toBe(8)

    const sanitizedOverflow = sanitizeDashboardLayout({
      version: 3,
      widgets: [{ id: 'disk-breakdown', x: 0, y: 0, span: 60, h: 40, customH: 40, visible: true }]
    })
    const disk = sanitizedOverflow.widgets.find((w) => w.id === 'disk-breakdown')
    expect(disk?.span).toBe(getWidgetMeta('disk-breakdown').defaultSpan)
    expect(disk?.customH).toBe(getWidgetMeta('disk-breakdown').maxH)
    expect(disk?.customH).toBe(18)

    useAppStore.getState().resetDashboardLayout()
    expect(isDefaultDashboardLayout(useAppStore.getState().dashboardLayout)).toBe(true)
  })
})

describe('Dashboard 2D rendering, iOS wiggle, and inner search bar removal', () => {
  beforeEach(() => {
    useAppStore.getState().resetDashboardLayout()
  })

  it('renders DashboardWidgetFrame with corner resize handle, iOS wiggle, and no arrows/size pills', () => {
    const html = renderToStaticMarkup(
      React.createElement(DashboardWidgetFrame, {
        widget: { id: 'live-cpu', x: 30, y: 5, span: 30, h: 13, customH: 18, visible: true },
        index: 0,
        customizeMode: true,
        isDragSource: false,
        isResizeSource: false,
        isJustAdded: true,
        registerRef: () => {},
        onStartDrag: () => {},
        onStartResize: () => {},
        onClickCapture: () => {},
        onHide: () => {},
        onRemoveSpacer: () => {},
        onReportHeight: () => {},
        children: React.createElement('div', null, 'Widget body')
      })
    )

    expect(html).toContain('dockyard-span-30')
    expect(html).toContain('dockyard-dashboard-item')
    expect(html).toContain('--widget-col-start:31')
    expect(html).toContain('--widget-row-start:6')
    expect(html).toContain('--widget-row-span:18')
    expect(html).toContain('dockyard-ios-wiggle')
    expect(html).toContain('Live CPU Utilization')
    expect(html).toContain('Hide Live CPU Utilization')
    expect(html).toContain('Resize Live CPU Utilization')
    expect(html).toContain('absolute -top-2.5 left-2.5')
    expect(html).toContain('pointer-events-none absolute inset-0')
    expect(html).not.toContain('Nudge ')
    expect(html).not.toContain('Set width to')

    expect(computeGridRowSpan(140)).toBe(5)
    expect(computeGridRowSpan(356)).toBe(13)
    expect(computeGridRowSpan(0)).toBe(5)
  })

  it('renders standalone KpiCardWidget with drag-safe button in normal mode', () => {
    const html = renderToStaticMarkup(
      React.createElement(KpiCardWidget, {
        kpiId: 'containers',
        customizeMode: false,
        containers: [],
        stacks: [],
        images: [],
        volumes: [],
        networks: [],
        onNavigate: () => {}
      })
    )

    expect(html).toContain('Containers')
    expect(html).toContain('data-allow-drag="true"')
    expect(html).toContain('min-h-[120px]')

    const stacksHtml = renderToStaticMarkup(
      React.createElement(KpiCardWidget, {
        kpiId: 'stacks',
        customizeMode: false,
        containers: [],
        stacks: [],
        images: [],
        volumes: [],
        networks: [],
        onNavigate: () => {}
      })
    )
    expect(stacksHtml).toContain('min-h-[120px]')
    expect(stacksHtml).toContain('h-1.5')

    const compactKpiHtml = renderToStaticMarkup(
      React.createElement(KpiCardWidget, {
        kpiId: 'containers',
        customizeMode: false,
        compact: true,
        containers: [],
        stacks: [],
        images: [],
        volumes: [],
        networks: [],
        onNavigate: () => {}
      })
    )
    expect(compactKpiHtml).toContain('min-h-[92px]')
  })

  it('renders Dashboard without inner search bar and with 2D grid', () => {
    const client = new QueryClient()
    const html = renderToStaticMarkup(
      React.createElement(QueryClientProvider, {
        client,
        children: React.createElement(Dashboard)
      })
    )

    expect(html).not.toContain('Open Command Palette')
    expect(html).not.toContain('Ctrl+K')
    expect(html).toContain('Customize')
    expect(html).toContain('dockyard-page-container')
    expect(html).toContain('dockyard-dashboard-grid')
    expect(html).toContain('items-start')
    expect(html).not.toContain('items-stretch')
    expect(html).toContain('data-widget-id="kpi-containers"')
    expect(html).toContain('data-widget-id="kpi-networks"')
    expect(html).toContain('dockyard-span-12')
    expect(html).toContain('min-height:320px')
  })

  it('renders the 5 new widgets and keeps 1/3 charts fixed height', () => {
    const client = new QueryClient()
    const extraHtml = renderToStaticMarkup(
      React.createElement(QueryClientProvider, {
        client,
        children: React.createElement(
          React.Fragment,
          null,
          React.createElement(StacksOverviewWidget, {
            stacks: [
              {
                id: 'web-stack',
                name: 'web-stack',
                managed: true,
                sourceType: 'inline',
                autoStart: true,
                status: 'running',
                services: [],
                runningCount: 2,
                totalCount: 2
              }
            ]
          }),
          React.createElement(ExposedPortsWidget, {
            containers: [
              {
                id: 'c1',
                shortId: 'c1',
                name: 'api',
                image: 'node:20',
                imageId: 'img1',
                command: 'node',
                created: 1700000000,
                state: 'running',
                status: 'Up',
                ports: [{ privatePort: 3000, publicPort: 8080, type: 'tcp' }],
                labels: {},
                networks: ['bridge'],
                mountsCount: 0
              }
            ]
          }),
          React.createElement(RecentEventsWidget, {
            events: [{ type: 'container', action: 'start', id: 'c1', time: 1700000000 }],
            containers: []
          }),
          React.createElement(NetworksOverviewWidget, {
            networks: [
              {
                id: 'n1',
                shortId: 'n1',
                name: 'app_net',
                driver: 'bridge',
                scope: 'local',
                internal: false,
                subnet: '172.18.0.0/16',
                containers: [{ id: 'c1', name: 'api' }]
              }
            ]
          }),
          React.createElement(QuickActionsWidget, { span: 15 }),
          React.createElement(HostSwitcherWidget, {
            engineStatus: {
              connected: true,
              mode: 'ssh',
              resolvedTarget: 'ssh',
              endpoint: 'ssh://root@10.0.0.5',
              targetLabel: 'Prod Host',
              sshTargetId: 'prod-1'
            },
            sshTargets: [
              {
                id: 'prod-1',
                name: 'Prod Host',
                url: 'ssh://root@10.0.0.5'
              }
            ],
            wslDistros: [{ name: 'Ubuntu', state: 'Running', hasDockerSocket: true }],
            supportsWsl: true,
            isLinux: false
          })
        )
      })
    )

    expect(extraHtml).toContain('web-stack')
    expect(extraHtml).toContain(':8080 → 3000/tcp')
    expect(extraHtml).toContain('Recent Events')
    expect(extraHtml).toContain('app_net')
    expect(extraHtml).toContain('Host Terminal')
    expect(extraHtml).toContain('Host Switcher')
    expect(extraHtml).toContain('Local Computer (Auto)')
    expect(extraHtml).toContain('Ubuntu')
    expect(extraHtml).toContain('Prod Host')
    expect(extraHtml).toContain('ssh://root@10.0.0.5')

    const oneThirdChartHtml = renderToStaticMarkup(
      React.createElement(DashboardWidgetFrame, {
        widget: { id: 'live-cpu', x: 0, y: 0, span: 20, h: 13, visible: true },
        index: 1,
        customizeMode: false,
        isDragSource: false,
        isResizeSource: false,
        isJustAdded: true,
        registerRef: () => {},
        onStartDrag: () => {},
        onStartResize: () => {},
        onClickCapture: () => {},
        onHide: () => {},
        onRemoveSpacer: () => {},
        onReportHeight: () => {},
        children: React.createElement(
          React.Fragment,
          null,
          React.createElement(LiveCpuWidget, {
            history: [],
            latest: null,
            runningContainers: 0,
            isLoading: false,
            paused: false,
            onTogglePause: () => {}
          }),
          React.createElement(LiveMemoryWidget, {
            history: [],
            latest: null,
            runningContainers: 0,
            memTotalBytes: 0,
            isLoading: false
          })
        )
      })
    )

    expect(oneThirdChartHtml).toContain('dockyard-span-20')
    expect(oneThirdChartHtml).toContain('shrink-0 min-w-0 w-full overflow-hidden')
    expect(oneThirdChartHtml).toContain('style="height:208px"')
    expect(oneThirdChartHtml).not.toContain('h-52 flex-1')
  })
})
