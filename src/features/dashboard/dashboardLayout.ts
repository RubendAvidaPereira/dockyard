export type KpiCardId =
  | 'containers'
  | 'stacks'
  | 'images'
  | 'volumes'
  | 'networks'

export type KpiWidgetId = `kpi-${KpiCardId}`

export type BuiltinWidgetId =
  | KpiWidgetId
  | 'live-cpu'
  | 'live-memory'
  | 'disk-breakdown'
  | 'container-health'
  | 'top-consumers'
  | 'active-containers'
  | 'stacks-overview'
  | 'exposed-ports'
  | 'recent-events'
  | 'networks-overview'
  | 'quick-actions'
  | 'host-switcher'

export type SpacerWidgetId = `spacer-${number}`

export type DashboardWidgetId = BuiltinWidgetId | SpacerWidgetId

/**
 * 60-column 2D grid (LCM of 2, 3, 4, 5, 6):
 * 10 = 1/6, 12 = 1/5, 15 = 1/4, 20 = 1/3, 30 = 1/2, 40 = 2/3, 60 = Full.
 */
export type DashboardWidgetSpan = 10 | 12 | 15 | 20 | 30 | 40 | 60

export const GRID_COLUMNS = 60
export const GRID_ROW_STEP_PX = 28

export const ALL_WIDGET_SPANS: readonly DashboardWidgetSpan[] = [10, 12, 15, 20, 30, 40, 60] as const
export const KPI_WIDGET_SPANS: readonly DashboardWidgetSpan[] = [10, 12, 15, 20, 30] as const
export const CHART_WIDGET_SPANS: readonly DashboardWidgetSpan[] = [20, 30, 40, 60] as const
export const COMPACT_CHART_SPANS: readonly DashboardWidgetSpan[] = [20, 30, 40] as const
export const WIDE_WIDGET_SPANS: readonly DashboardWidgetSpan[] = [30, 40, 60] as const
export const COMPACT_WIDGET_SPANS: readonly DashboardWidgetSpan[] = [15, 20, 30, 40] as const

export interface DashboardWidgetConfig {
  id: DashboardWidgetId
  x: number
  y: number
  span: DashboardWidgetSpan
  h: number
  customH?: number
  visible: boolean
}

export interface DashboardKpiConfig {
  id: KpiCardId
  visible: boolean
}

export interface DashboardLayoutConfig {
  version: 3
  widgets: DashboardWidgetConfig[]
  kpis: DashboardKpiConfig[]
}

export interface DashboardWidgetMeta {
  id: DashboardWidgetId
  title: string
  description: string
  defaultSpan: DashboardWidgetSpan
  defaultH: number
  minH: number
  maxH: number
  defaultVisible: boolean
  allowedSpans: readonly DashboardWidgetSpan[]
}

export interface DashboardKpiMeta {
  id: KpiCardId
  label: string
}

export const DASHBOARD_LAYOUT_STORAGE_KEY = 'dockyard.dashboardLayout'

export const WIDGET_CATALOG: readonly DashboardWidgetMeta[] = [
  {
    id: 'kpi-containers',
    title: 'Containers Metric',
    description: 'Total, running, and stopped container counts',
    defaultSpan: 12,
    defaultH: 5,
    minH: 4,
    maxH: 8,
    defaultVisible: true,
    allowedSpans: KPI_WIDGET_SPANS
  },
  {
    id: 'kpi-stacks',
    title: 'Stacks Metric',
    description: 'Total, active, and auto-launch Compose stack counts',
    defaultSpan: 12,
    defaultH: 5,
    minH: 4,
    maxH: 8,
    defaultVisible: true,
    allowedSpans: KPI_WIDGET_SPANS
  },
  {
    id: 'kpi-images',
    title: 'Images Metric',
    description: 'Image count, total size, and unused images',
    defaultSpan: 12,
    defaultH: 5,
    minH: 4,
    maxH: 8,
    defaultVisible: true,
    allowedSpans: KPI_WIDGET_SPANS
  },
  {
    id: 'kpi-volumes',
    title: 'Volumes Metric',
    description: 'Volume count, disk usage, and unused volumes',
    defaultSpan: 12,
    defaultH: 5,
    minH: 4,
    maxH: 8,
    defaultVisible: true,
    allowedSpans: KPI_WIDGET_SPANS
  },
  {
    id: 'kpi-networks',
    title: 'Networks Metric',
    description: 'Network count and connected container endpoints',
    defaultSpan: 12,
    defaultH: 5,
    minH: 4,
    maxH: 8,
    defaultVisible: true,
    allowedSpans: KPI_WIDGET_SPANS
  },
  {
    id: 'live-cpu',
    title: 'Live CPU Utilization',
    description: 'Streaming cluster CPU usage and network I/O',
    defaultSpan: 30,
    defaultH: 13,
    minH: 11,
    maxH: 22,
    defaultVisible: true,
    allowedSpans: CHART_WIDGET_SPANS
  },
  {
    id: 'live-memory',
    title: 'Live Memory Usage',
    description: 'Streaming cluster memory consumption and block I/O',
    defaultSpan: 30,
    defaultH: 13,
    minH: 11,
    maxH: 22,
    defaultVisible: true,
    allowedSpans: CHART_WIDGET_SPANS
  },
  {
    id: 'disk-breakdown',
    title: 'Disk Breakdown',
    description: 'Storage distribution across images, containers, volumes, and cache',
    defaultSpan: 20,
    defaultH: 12,
    minH: 11,
    maxH: 18,
    defaultVisible: true,
    allowedSpans: COMPACT_CHART_SPANS
  },
  {
    id: 'container-health',
    title: 'Container & Stack Health',
    description: 'Container state distribution and Compose stack statuses',
    defaultSpan: 20,
    defaultH: 12,
    minH: 11,
    maxH: 18,
    defaultVisible: true,
    allowedSpans: COMPACT_CHART_SPANS
  },
  {
    id: 'top-consumers',
    title: 'Top Consumers & Images',
    description: 'Heaviest live containers by RAM/CPU and largest images',
    defaultSpan: 20,
    defaultH: 12,
    minH: 10,
    maxH: 18,
    defaultVisible: true,
    allowedSpans: COMPACT_CHART_SPANS
  },
  {
    id: 'active-containers',
    title: 'Active & Recent Containers',
    description: 'Quick container controls, status, logs, and terminal shortcuts',
    defaultSpan: 60,
    defaultH: 11,
    minH: 8,
    maxH: 24,
    defaultVisible: true,
    allowedSpans: WIDE_WIDGET_SPANS
  },
  {
    id: 'stacks-overview',
    title: 'Stacks Overview',
    description: 'Compose stacks status with quick start, stop, and restart actions',
    defaultSpan: 20,
    defaultH: 11,
    minH: 8,
    maxH: 22,
    defaultVisible: false,
    allowedSpans: CHART_WIDGET_SPANS
  },
  {
    id: 'exposed-ports',
    title: 'Exposed Ports',
    description: 'Published localhost ports mapped to containers',
    defaultSpan: 20,
    defaultH: 11,
    minH: 8,
    maxH: 22,
    defaultVisible: false,
    allowedSpans: CHART_WIDGET_SPANS
  },
  {
    id: 'recent-events',
    title: 'Recent Events',
    description: 'Live Docker engine event stream across containers and resources',
    defaultSpan: 20,
    defaultH: 11,
    minH: 8,
    maxH: 22,
    defaultVisible: false,
    allowedSpans: CHART_WIDGET_SPANS
  },
  {
    id: 'networks-overview',
    title: 'Networks Overview',
    description: 'Docker networks, drivers, subnets, and connected endpoints',
    defaultSpan: 20,
    defaultH: 11,
    minH: 8,
    maxH: 22,
    defaultVisible: false,
    allowedSpans: CHART_WIDGET_SPANS
  },
  {
    id: 'quick-actions',
    title: 'Quick Actions',
    description: 'One-click shortcuts to terminal, logs, stacks, hosts, and settings',
    defaultSpan: 20,
    defaultH: 10,
    minH: 8,
    maxH: 16,
    defaultVisible: false,
    allowedSpans: COMPACT_WIDGET_SPANS
  },
  {
    id: 'host-switcher',
    title: 'Host Switcher',
    description: 'Switch between your local computer, WSL2 distributions, and saved SSH hosts',
    defaultSpan: 20,
    defaultH: 11,
    minH: 7,
    maxH: 20,
    defaultVisible: false,
    allowedSpans: COMPACT_WIDGET_SPANS
  }
] as const

export const KPI_CATALOG: readonly DashboardKpiMeta[] = [
  { id: 'containers', label: 'Containers' },
  { id: 'stacks', label: 'Stacks' },
  { id: 'images', label: 'Images' },
  { id: 'volumes', label: 'Volumes' },
  { id: 'networks', label: 'Networks' }
] as const

const DEFAULT_COORDS: Record<BuiltinWidgetId, { x: number; y: number }> = {
  'kpi-containers': { x: 0, y: 0 },
  'kpi-stacks': { x: 12, y: 0 },
  'kpi-images': { x: 24, y: 0 },
  'kpi-volumes': { x: 36, y: 0 },
  'kpi-networks': { x: 48, y: 0 },
  'live-cpu': { x: 0, y: 5 },
  'live-memory': { x: 30, y: 5 },
  'disk-breakdown': { x: 0, y: 18 },
  'container-health': { x: 20, y: 18 },
  'top-consumers': { x: 40, y: 18 },
  'active-containers': { x: 0, y: 30 },
  'stacks-overview': { x: 0, y: 41 },
  'exposed-ports': { x: 20, y: 41 },
  'recent-events': { x: 40, y: 41 },
  'networks-overview': { x: 0, y: 52 },
  'quick-actions': { x: 20, y: 52 },
  'host-switcher': { x: 40, y: 52 }
}

const WIDGET_META_MAP = new Map<DashboardWidgetId, DashboardWidgetMeta>(
  WIDGET_CATALOG.map((meta) => [meta.id, meta])
)

const KPI_META_MAP = new Map<KpiCardId, DashboardKpiMeta>(
  KPI_CATALOG.map((meta) => [meta.id, meta])
)

export function isSpacerWidgetId(id: string): id is SpacerWidgetId {
  return /^spacer-\d+$/.test(id)
}

export function isKpiWidgetId(id: string): id is KpiWidgetId {
  return (
    id === 'kpi-containers' ||
    id === 'kpi-stacks' ||
    id === 'kpi-images' ||
    id === 'kpi-volumes' ||
    id === 'kpi-networks'
  )
}

export function getWidgetMeta(id: DashboardWidgetId): DashboardWidgetMeta {
  if (isSpacerWidgetId(id)) {
    return {
      id,
      title: 'Empty Spacer',
      description: 'Blank grid space for custom row alignment',
      defaultSpan: 15,
      defaultH: 5,
      minH: 3,
      maxH: 24,
      defaultVisible: false,
      allowedSpans: ALL_WIDGET_SPANS
    }
  }
  return WIDGET_META_MAP.get(id)!
}

export function getKpiMeta(id: KpiCardId): DashboardKpiMeta {
  return KPI_META_MAP.get(id)!
}

export function computeGridRowUnits(heightPx: number): number {
  if (!Number.isFinite(heightPx) || heightPx <= 0) return 5
  return Math.max(2, Math.ceil(heightPx / GRID_ROW_STEP_PX))
}

export function createDefaultDashboardLayout(): DashboardLayoutConfig {
  return {
    version: 3,
    widgets: WIDGET_CATALOG.map((w) => {
      const coords = DEFAULT_COORDS[w.id as BuiltinWidgetId]
      return {
        id: w.id,
        x: coords.x,
        y: coords.y,
        span: w.defaultSpan,
        h: w.defaultH,
        visible: w.defaultVisible
      }
    }),
    kpis: KPI_CATALOG.map((k) => ({
      id: k.id,
      visible: true
    }))
  }
}

export interface GridBox {
  x: number
  y: number
  span: number
  h: number
}

export function boxesOverlap(a: GridBox, b: GridBox): boolean {
  return a.x < b.x + b.span && a.x + a.span > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

export function clampGridX(x: number, span: number): number {
  const maxX = Math.max(0, GRID_COLUMNS - span)
  return Math.max(0, Math.min(maxX, Math.round(x)))
}

const PRIMARY_X_STOPS: Record<DashboardWidgetSpan, readonly number[]> = {
  10: [0, 10, 20, 30, 40, 50],
  12: [0, 12, 24, 36, 48],
  15: [0, 15, 30, 45],
  20: [0, 20, 40],
  30: [0, 30],
  40: [0, 20],
  60: [0]
}

export function getGridXStops(
  span: DashboardWidgetSpan,
  otherBoxes: readonly GridBox[] = []
): number[] {
  const maxX = Math.max(0, GRID_COLUMNS - span)
  const stops = new Set<number>(PRIMARY_X_STOPS[span] ?? [0, maxX])
  for (const box of otherBoxes) {
    if (box.x >= 0 && box.x <= maxX) stops.add(box.x)
    const rightEdge = box.x + box.span
    if (rightEdge >= 0 && rightEdge <= maxX) stops.add(rightEdge)
  }
  return [...stops].sort((a, b) => a - b)
}

export function snapXToGrid(
  rawX: number,
  span: DashboardWidgetSpan,
  otherBoxes: readonly GridBox[] = []
): number {
  const maxX = Math.max(0, GRID_COLUMNS - span)
  const clamped = Math.max(0, Math.min(maxX, rawX))
  const stops = getGridXStops(span, otherBoxes)

  let best = stops[0] ?? 0
  let bestDist = Infinity
  for (const stop of stops) {
    const d = Math.abs(clamped - stop)
    if (d < bestDist) {
      bestDist = d
      best = stop
    }
  }
  return best
}

export function snapYToGrid(rawY: number, otherBoxes: readonly GridBox[] = []): number {
  const clamped = Math.max(0, rawY)
  const stops = new Set<number>([0])
  for (const box of otherBoxes) {
    stops.add(Math.max(0, box.y))
    stops.add(Math.max(0, box.y + box.h))
  }

  let bestAlign: number | null = null
  let bestDist = 2.2
  for (const stop of stops) {
    const d = Math.abs(clamped - stop)
    if (d <= bestDist) {
      bestDist = d
      bestAlign = stop
    }
  }
  if (bestAlign !== null) {
    return bestAlign
  }

  // Fallback to structured 5-row (140px) grid bands
  return Math.max(0, Math.round(clamped / 5) * 5)
}

export function sortWidgetsVisually(
  widgets: readonly DashboardWidgetConfig[]
): DashboardWidgetConfig[] {
  return [...widgets].sort((a, b) => a.y - b.y || a.x - b.x)
}

/**
 * Places `activeId` at (targetX, targetY) and pushes only colliding visible widgets
 * downward. Non-colliding widgets stay pinned at their exact (x, y) coordinates.
 */
export function resolveGridPlacement(
  widgets: readonly DashboardWidgetConfig[],
  activeId: DashboardWidgetId,
  targetX: number,
  targetY: number,
  heightOverrides?: ReadonlyMap<DashboardWidgetId, number>
): DashboardWidgetConfig[] {
  const next = widgets.map((w) => ({ ...w }))
  const active = next.find((w) => w.id === activeId)
  if (!active) return next

  const getH = (w: DashboardWidgetConfig): number => heightOverrides?.get(w.id) ?? w.h

  active.x = clampGridX(targetX, active.span)
  active.y = Math.max(0, Math.round(targetY))

  const queue: DashboardWidgetConfig[] = [active]
  const iterations = new Map<DashboardWidgetId, number>()

  while (queue.length > 0) {
    const mover = queue.shift()!
    const moverBox: GridBox = {
      x: mover.x,
      y: mover.y,
      span: mover.span,
      h: getH(mover)
    }

    const colliding = next
      .filter(
        (other) =>
          other.visible &&
          other.id !== mover.id &&
          boxesOverlap(moverBox, {
            x: other.x,
            y: other.y,
            span: other.span,
            h: getH(other)
          })
      )
      .sort((a, b) => a.y - b.y || a.x - b.x)

    for (const other of colliding) {
      const count = iterations.get(other.id) ?? 0
      if (count > 32) continue
      iterations.set(other.id, count + 1)

      const requiredY = mover.y + moverBox.h
      if (other.y < requiredY) {
        other.y = requiredY
        queue.push(other)
      }
    }
  }

  return next
}

/**
 * Resolves vertical overlaps across all visible widgets (e.g., when Customize headers
 * expand card heights) without modifying non-overlapping positions.
 */
export function resolveHeightOverlaps(
  widgets: readonly DashboardWidgetConfig[],
  heightOverrides?: ReadonlyMap<DashboardWidgetId, number>
): DashboardWidgetConfig[] {
  const next = widgets.map((w) => ({ ...w }))
  const getH = (w: DashboardWidgetConfig): number => heightOverrides?.get(w.id) ?? w.h

  let pass = 0
  let changed = true
  while (changed && pass < 32) {
    changed = false
    pass += 1

    const visibleSorted = next
      .filter((w) => w.visible)
      .sort((a, b) => a.y - b.y || a.x - b.x)

    for (let i = 0; i < visibleSorted.length; i += 1) {
      const upper = visibleSorted[i]
      const upperBottom = upper.y + getH(upper)
      for (let j = i + 1; j < visibleSorted.length; j += 1) {
        const lower = visibleSorted[j]
        if (
          boxesOverlap(
            { x: upper.x, y: upper.y, span: upper.span, h: getH(upper) },
            { x: lower.x, y: lower.y, span: lower.span, h: getH(lower) }
          )
        ) {
          if (lower.y < upperBottom) {
            lower.y = upperBottom
            changed = true
          }
        }
      }
    }
  }

  return next
}

export function findFirstAvailableSlot(
  widgets: readonly DashboardWidgetConfig[],
  span: DashboardWidgetSpan,
  h: number,
  excludeId?: DashboardWidgetId
): { x: number; y: number } {
  const visible = widgets.filter((w) => w.visible && w.id !== excludeId)
  if (visible.length === 0) return { x: 0, y: 0 }

  const maxBottom = visible.reduce((max, w) => Math.max(max, w.y + w.h), 0)

  for (let y = 0; y <= maxBottom; y += 1) {
    for (let x = 0; x <= GRID_COLUMNS - span; x += 3) {
      const candidate: GridBox = { x, y, span, h }
      const overlaps = visible.some((other) =>
        boxesOverlap(candidate, { x: other.x, y: other.y, span: other.span, h: other.h })
      )
      if (!overlaps) {
        return { x, y }
      }
    }
  }

  return { x: 0, y: maxBottom }
}

function packSequentialTo2D(
  items: Array<{ id: DashboardWidgetId; span: DashboardWidgetSpan; h: number; visible: boolean }>
): DashboardWidgetConfig[] {
  let cursorX = 0
  let cursorY = 0
  let rowMaxH = 0
  const result: DashboardWidgetConfig[] = []

  for (const item of items) {
    if (!item.visible) {
      result.push({ ...item, x: 0, y: cursorY })
      continue
    }
    if (cursorX + item.span > GRID_COLUMNS) {
      cursorY += rowMaxH
      cursorX = 0
      rowMaxH = 0
    }
    result.push({
      id: item.id,
      x: cursorX,
      y: cursorY,
      span: item.span,
      h: item.h,
      visible: item.visible
    })
    cursorX += item.span
    rowMaxH = Math.max(rowMaxH, item.h)
  }

  return result
}

function migrateLegacySpan(rawSpan: unknown): number | undefined {
  if (typeof rawSpan !== 'number') return undefined
  switch (rawSpan) {
    case 3:
      return 15
    case 4:
      return 20
    case 6:
      return 30
    case 8:
      return 40
    case 12:
      return 60
    default:
      return rawSpan
  }
}

export function sanitizeDashboardLayout(raw: unknown): DashboardLayoutConfig {
  const defaults = createDefaultDashboardLayout()
  if (!raw || typeof raw !== 'object') {
    return defaults
  }

  const record = raw as Record<string, unknown>
  const version = record.version

  const seenKpis = new Set<KpiCardId>()
  const kpis: DashboardKpiConfig[] = []
  if (Array.isArray(record.kpis)) {
    for (const entry of record.kpis) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      const id = item.id as KpiCardId
      if (!KPI_META_MAP.has(id) || seenKpis.has(id)) continue
      seenKpis.add(id)
      const visible = typeof item.visible === 'boolean' ? item.visible : true
      kpis.push({ id, visible })
    }
  }
  for (const fallback of defaults.kpis) {
    if (!seenKpis.has(fallback.id)) {
      kpis.push({ ...fallback })
    }
  }

  if (version === 3 && Array.isArray(record.widgets)) {
    const seen = new Set<DashboardWidgetId>()
    const widgets: DashboardWidgetConfig[] = []
    for (const entry of record.widgets) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      const id = item.id as DashboardWidgetId
      if (typeof id !== 'string') continue
      const meta = isSpacerWidgetId(id) ? getWidgetMeta(id) : WIDGET_META_MAP.get(id)
      if (!meta || seen.has(id)) continue
      seen.add(id)

      const span =
        typeof item.span === 'number' &&
        meta.allowedSpans.includes(item.span as DashboardWidgetSpan)
          ? (item.span as DashboardWidgetSpan)
          : meta.defaultSpan
      const h =
        typeof item.h === 'number' && Number.isFinite(item.h) && item.h >= 2
          ? Math.round(item.h)
          : meta.defaultH
      const customH =
        typeof item.customH === 'number' && Number.isFinite(item.customH)
          ? Math.max(meta.minH, Math.min(meta.maxH, Math.round(item.customH)))
          : undefined
      const x =
        typeof item.x === 'number' && Number.isFinite(item.x)
          ? clampGridX(item.x, span)
          : 0
      const y =
        typeof item.y === 'number' && Number.isFinite(item.y) && item.y >= 0
          ? Math.round(item.y)
          : 0
      const visible = isSpacerWidgetId(id)
        ? true
        : typeof item.visible === 'boolean'
          ? item.visible
          : true
      widgets.push({
        id,
        x,
        y,
        span,
        h: customH ? Math.max(h, customH) : h,
        ...(customH !== undefined ? { customH } : {}),
        visible
      })
    }

    for (const fallback of defaults.widgets) {
      if (!seen.has(fallback.id)) {
        const slot = findFirstAvailableSlot(widgets, fallback.span, fallback.h)
        widgets.push({
          ...fallback,
          x: fallback.visible ? slot.x : 0,
          y: fallback.visible ? slot.y : 0
        })
      }
    }

    return { version: 3, widgets: resolveHeightOverlaps(widgets), kpis }
  }

  // Migrate v1 / v2 sequential layouts into 2D coordinates
  const seenLegacy = new Set<DashboardWidgetId>()
  const legacyItems: Array<{
    id: DashboardWidgetId
    span: DashboardWidgetSpan
    h: number
    visible: boolean
  }> = []

  if (Array.isArray(record.widgets)) {
    for (const entry of record.widgets) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      const rawId = item.id
      if (typeof rawId !== 'string') continue

      if (rawId === 'kpi-summary') {
        const groupVisible = typeof item.visible === 'boolean' ? item.visible : true
        for (const kpi of kpis) {
          const kpiWidgetId = `kpi-${kpi.id}` as KpiWidgetId
          if (seenLegacy.has(kpiWidgetId)) continue
          seenLegacy.add(kpiWidgetId)
          const kpiMeta = getWidgetMeta(kpiWidgetId)
          legacyItems.push({
            id: kpiWidgetId,
            span: 12,
            h: kpiMeta.defaultH,
            visible: groupVisible && kpi.visible
          })
        }
        continue
      }

      const id = rawId as DashboardWidgetId
      const meta = isSpacerWidgetId(id) ? getWidgetMeta(id) : WIDGET_META_MAP.get(id)
      if (!meta || seenLegacy.has(id)) continue
      seenLegacy.add(id)

      const candidateSpan = version !== 2 ? migrateLegacySpan(item.span) : item.span
      const span =
        typeof candidateSpan === 'number' &&
        meta.allowedSpans.includes(candidateSpan as DashboardWidgetSpan)
          ? (candidateSpan as DashboardWidgetSpan)
          : meta.defaultSpan
      const visible = isSpacerWidgetId(id)
        ? true
        : typeof item.visible === 'boolean'
          ? item.visible
          : true
      legacyItems.push({ id, span, h: meta.defaultH, visible })
    }
  }

  for (const fallback of defaults.widgets) {
    if (!seenLegacy.has(fallback.id)) {
      legacyItems.push({
        id: fallback.id,
        span: fallback.span,
        h: fallback.h,
        visible: fallback.visible
      })
    }
  }

  return {
    version: 3,
    widgets: packSequentialTo2D(legacyItems),
    kpis
  }
}

export function loadPersistedDashboardLayout(): DashboardLayoutConfig {
  try {
    const raw =
      typeof window !== 'undefined'
        ? window.localStorage?.getItem(DASHBOARD_LAYOUT_STORAGE_KEY)
        : null
    if (!raw) return createDefaultDashboardLayout()
    return sanitizeDashboardLayout(JSON.parse(raw))
  } catch {
    return createDefaultDashboardLayout()
  }
}

export function savePersistedDashboardLayout(layout: DashboardLayoutConfig): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem(DASHBOARD_LAYOUT_STORAGE_KEY, JSON.stringify(layout))
    }
  } catch {
    // Ignore storage errors outside browser context
  }
}

export function reorderById<T extends { id: string }>(
  items: readonly T[],
  sourceId: T['id'],
  targetId: T['id']
): T[] {
  if (sourceId === targetId) return [...items]
  const fromIndex = items.findIndex((item) => item.id === sourceId)
  const toIndex = items.findIndex((item) => item.id === targetId)
  if (fromIndex === -1 || toIndex === -1) return [...items]

  const next = [...items]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}

export function nudgeById<T extends { id: string }>(
  items: readonly T[],
  id: T['id'],
  direction: -1 | 1,
  onlyVisible = false
): T[] {
  const index = items.findIndex((item) => item.id === id)
  if (index === -1) return [...items]

  let targetIndex = index + direction
  if (onlyVisible) {
    while (
      targetIndex >= 0 &&
      targetIndex < items.length &&
      (items[targetIndex] as { visible?: boolean }).visible === false
    ) {
      targetIndex += direction
    }
  }

  if (targetIndex < 0 || targetIndex >= items.length) {
    return [...items]
  }

  const next = [...items]
  const [moved] = next.splice(index, 1)
  next.splice(targetIndex, 0, moved)
  return next
}

/**
 * Nudges a widget left/right or earlier/later in 2D space while preserving freeform placement.
 */
export function nudgeWidgetInGrid(
  layout: DashboardLayoutConfig,
  id: DashboardWidgetId,
  direction: -1 | 1
): DashboardLayoutConfig {
  const target = layout.widgets.find((w) => w.id === id)
  if (!target) return layout

  const otherBoxes: GridBox[] = layout.widgets
    .filter((w) => w.visible && w.id !== id)
    .map((w) => ({ x: w.x, y: w.y, span: w.span, h: w.h }))
  const stops = getGridXStops(target.span, otherBoxes)
  const nextStop =
    direction > 0
      ? stops.find((s) => s > target.x)
      : [...stops].reverse().find((s) => s < target.x)

  if (nextStop !== undefined) {
    return {
      ...layout,
      widgets: resolveGridPlacement(layout.widgets, id, nextStop, target.y)
    }
  }

  const nextY = Math.max(0, target.y + direction * 5)
  const wrappedX = direction > 0 ? (stops[0] ?? 0) : (stops[stops.length - 1] ?? 0)
  return {
    ...layout,
    widgets: resolveGridPlacement(layout.widgets, id, wrappedX, nextY)
  }
}

export function setWidgetSpan(
  layout: DashboardLayoutConfig,
  id: DashboardWidgetId,
  span: DashboardWidgetSpan
): DashboardLayoutConfig {
  const meta = isSpacerWidgetId(id) ? getWidgetMeta(id) : WIDGET_META_MAP.get(id)
  if (!meta || !meta.allowedSpans.includes(span)) {
    return layout
  }
  const current = layout.widgets.find((w) => w.id === id)
  if (!current) return layout

  const clampedX = clampGridX(current.x, span)
  const updated = layout.widgets.map((w) =>
    w.id === id ? { ...w, span, x: clampedX } : w
  )
  return {
    ...layout,
    widgets: resolveGridPlacement(updated, id, clampedX, current.y)
  }
}

export function setWidgetHeight(
  layout: DashboardLayoutConfig,
  id: DashboardWidgetId,
  h: number
): DashboardLayoutConfig {
  const normalized = Math.max(2, Math.round(h))
  const current = layout.widgets.find((w) => w.id === id)
  if (!current) return layout
  const targetH = current.customH ? Math.max(current.customH, normalized) : normalized
  if (current.h === targetH) return layout
  const updated = layout.widgets.map((w) =>
    w.id === id ? { ...w, h: targetH } : w
  )
  return {
    ...layout,
    widgets: resolveHeightOverlaps(updated)
  }
}

export function resizeWidget(
  layout: DashboardLayoutConfig,
  id: DashboardWidgetId,
  span: DashboardWidgetSpan,
  customH: number
): DashboardLayoutConfig {
  const meta = getWidgetMeta(id)
  if (!meta.allowedSpans.includes(span)) return layout

  const current = layout.widgets.find((w) => w.id === id)
  if (!current) return layout

  const clampedH = Math.max(meta.minH, Math.min(meta.maxH, Math.round(customH)))
  const clampedX = clampGridX(current.x, span)
  const updated = layout.widgets.map((w) =>
    w.id === id ? { ...w, span, x: clampedX, h: clampedH, customH: clampedH } : w
  )
  return {
    ...layout,
    widgets: resolveGridPlacement(updated, id, clampedX, current.y)
  }
}

export function addSpacerWidget(
  layout: DashboardLayoutConfig,
  span: DashboardWidgetSpan = 15
): DashboardLayoutConfig {
  let maxIndex = 0
  for (const w of layout.widgets) {
    if (isSpacerWidgetId(w.id)) {
      const n = Number(w.id.slice('spacer-'.length))
      if (Number.isFinite(n) && n > maxIndex) maxIndex = n
    }
  }
  const nextId: SpacerWidgetId = `spacer-${maxIndex + 1}`
  const slot = findFirstAvailableSlot(layout.widgets, span, 5)
  return {
    ...layout,
    widgets: [...layout.widgets, { id: nextId, x: slot.x, y: slot.y, span, h: 5, visible: true }]
  }
}

export function removeSpacerWidget(
  layout: DashboardLayoutConfig,
  id: DashboardWidgetId
): DashboardLayoutConfig {
  if (!isSpacerWidgetId(id)) return layout
  return {
    ...layout,
    widgets: layout.widgets.filter((w) => w.id !== id)
  }
}

export function toggleWidgetVisibility(
  layout: DashboardLayoutConfig,
  id: DashboardWidgetId
): DashboardLayoutConfig {
  const target = layout.widgets.find((w) => w.id === id)
  if (!target) return layout

  if (target.visible) {
    return {
      ...layout,
      widgets: layout.widgets.map((w) => (w.id === id ? { ...w, visible: false } : w))
    }
  }

  // When showing a hidden widget, verify if its saved slot is free; otherwise find next open slot
  const others = layout.widgets.filter((w) => w.visible && w.id !== id)
  const savedBox: GridBox = { x: target.x, y: target.y, span: target.span, h: target.h }
  const collides = others.some((o) =>
    boxesOverlap(savedBox, { x: o.x, y: o.y, span: o.span, h: o.h })
  )
  const slot = collides
    ? findFirstAvailableSlot(layout.widgets, target.span, target.h, id)
    : { x: target.x, y: target.y }

  return {
    ...layout,
    widgets: layout.widgets.map((w) =>
      w.id === id ? { ...w, x: slot.x, y: slot.y, visible: true } : w
    )
  }
}

export function toggleKpiVisibility(
  layout: DashboardLayoutConfig,
  id: KpiCardId
): DashboardLayoutConfig {
  return {
    ...layout,
    kpis: layout.kpis.map((k) => (k.id === id ? { ...k, visible: !k.visible } : k))
  }
}

export function isDefaultDashboardLayout(layout: DashboardLayoutConfig): boolean {
  const defaults = createDefaultDashboardLayout()
  if (layout.widgets.length !== defaults.widgets.length) return false

  for (let i = 0; i < defaults.widgets.length; i += 1) {
    const def = defaults.widgets[i]
    const cur = layout.widgets.find((w) => w.id === def.id)
    if (!cur) return false
    if (cur.span !== def.span || cur.visible !== def.visible || cur.customH !== undefined) {
      return false
    }
    if (def.visible && (cur.x !== def.x || cur.y !== def.y)) return false
  }

  return true
}
