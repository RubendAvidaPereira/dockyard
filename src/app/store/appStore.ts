import { create } from 'zustand'
import type {
  DockerConnectionConfig,
  DockerEventMessage,
  EngineUpdateAction,
  EngineUpdateCheckResult,
  EngineUpdateStage,
  SshTargetTestRequest,
  SshTargetTestResult,
  ThemeColor,
  ThemeMode,
  ThemeStyle,
  UpdateCheckResult,
  UpdateProgressEvent
} from '@/domain/types'
import {
  addSpacerWidget,
  createDefaultDashboardLayout,
  loadPersistedDashboardLayout,
  nudgeById,
  nudgeWidgetInGrid,
  removeSpacerWidget,
  reorderById,
  resizeWidget,
  resolveGridPlacement,
  savePersistedDashboardLayout,
  setWidgetHeight,
  setWidgetSpan,
  toggleKpiVisibility,
  toggleWidgetVisibility,
  type DashboardKpiConfig,
  type DashboardLayoutConfig,
  type DashboardWidgetId,
  type DashboardWidgetSpan,
  type KpiCardId
} from '@/features/dashboard/dashboardLayout'

export type EngineUpdateCheckStatus = 'idle' | 'checking' | 'available' | 'up-to-date' | 'error'

const MAX_ENGINE_UPDATE_OUTPUT_CHARS = 64 * 1024
export const COMMAND_RESULT_HOLD_MS = 1400
export const DEFAULT_TERMINAL_DRAWER_HEIGHT = 300
export const MIN_TERMINAL_DRAWER_HEIGHT = 140
export const TERMINAL_DRAWER_COLLAPSE_THRESHOLD = 90
export const TERMINAL_DRAWER_MIN_MAIN_HEIGHT = 100
export const TERMINAL_DRAWER_HEIGHT_STORAGE_KEY = 'dockyard.terminalDrawerHeight'

export function clampTerminalDrawerHeight(desiredHeight: number, containerHeight: number): number {
  const normalizedDesired = Number.isFinite(desiredHeight)
    ? desiredHeight
    : DEFAULT_TERMINAL_DRAWER_HEIGHT
  const maxHeight =
    containerHeight > 0
      ? Math.max(MIN_TERMINAL_DRAWER_HEIGHT, containerHeight - TERMINAL_DRAWER_MIN_MAIN_HEIGHT)
      : Math.max(MIN_TERMINAL_DRAWER_HEIGHT, normalizedDesired)
  return Math.round(Math.min(maxHeight, Math.max(MIN_TERMINAL_DRAWER_HEIGHT, normalizedDesired)))
}

function loadPersistedTerminalDrawerHeight(): number {
  try {
    const raw = typeof window !== 'undefined'
      ? window.localStorage?.getItem(TERMINAL_DRAWER_HEIGHT_STORAGE_KEY)
      : null
    if (!raw) return DEFAULT_TERMINAL_DRAWER_HEIGHT
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed < MIN_TERMINAL_DRAWER_HEIGHT) {
      return DEFAULT_TERMINAL_DRAWER_HEIGHT
    }
    return Math.round(parsed)
  } catch {
    return DEFAULT_TERMINAL_DRAWER_HEIGHT
  }
}

function savePersistedTerminalDrawerHeight(height: number): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem(TERMINAL_DRAWER_HEIGHT_STORAGE_KEY, String(Math.round(height)))
    }
  } catch {
    // Ignore storage errors outside browser context
  }
}

let commandResultTimer: ReturnType<typeof setTimeout> | null = null
const commandCancelHandlers = new Map<string, () => Promise<void> | void>()
let sshPassphraseTestResultHandler: ((res: SshTargetTestResult) => void) | null = null

export interface SshPassphrasePromptRequest {
  mode: 'connect' | 'test'
  targetId?: string
  targetLabel: string
  url: string
  keyPath?: string
  connectionConfig?: DockerConnectionConfig
  testRequest?: SshTargetTestRequest
  error?: string
}

export function consumeSshPassphraseTestResultHandler():
  | ((res: SshTargetTestResult) => void)
  | null {
  const fn = sshPassphraseTestResultHandler
  sshPassphraseTestResultHandler = null
  return fn
}

export interface CommandActivity {
  id: string
  label: string
  startedAt: number
  progress?: number
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  cancelling?: boolean
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'installing'
  | 'error'

export type NavSection =
  | 'dashboard'
  | 'hosts'
  | 'containers'
  | 'stacks'
  | 'logs'
  | 'activity'
  | 'images'
  | 'volumes'
  | 'networks'
  | 'terminal'
  | 'settings'

export interface LogsTarget {
  containerIds?: string[]
  stack?: string
  query?: string
  mode?: 'live' | 'search'
}

export type ContainerDetailTab = 'logs' | 'files' | 'terminal' | 'stats' | 'inspect'
export type VolumeDetailTab = 'data' | 'containers' | 'terminal' | 'inspect'

export interface ToastItem {
  id: string
  title: string
  description?: string
  variant: 'info' | 'success' | 'warning' | 'danger'
}

interface AppState {
  activeNav: NavSection
  selectedContainerId: string | null
  containerDetailTab: ContainerDetailTab
  containerInitialPath: string | null
  containerTerminalWorkdir: string | null
  selectedVolumeName: string | null
  volumeDetailTab: VolumeDetailTab
  volumeTerminalSubpath: string | null
  sidebarCollapsed: boolean
  theme: ThemeMode
  resolvedTheme: 'dark' | 'light'
  themeStyle: ThemeStyle
  themeColor: ThemeColor
  commandPaletteOpen: boolean
  toasts: ToastItem[]
  recentEvents: DockerEventMessage[]
  logsTarget: LogsTarget | null
  settingsSectionTarget: string | null
  pendingHostTerminalProfileId: string | null
  pendingHostTerminalCommand: string | null
  activeHostTerminalCount: number
  terminalDrawerOpen: boolean
  terminalDrawerHeight: number
  terminalDrawerMaximized: boolean
  updateStatus: UpdateStatus
  updateInfo: UpdateCheckResult | null
  updateProgress: UpdateProgressEvent | null
  updateError: string | null
  updateModalOpen: boolean
  lastUpdateCheckedAt: number | null
  engineUpdateStatus: EngineUpdateCheckStatus
  engineUpdateInfo: EngineUpdateCheckResult | null
  engineUpdateStage: EngineUpdateStage
  engineUpdateAction: EngineUpdateAction
  engineUpdateOutput: string
  engineUpdateError: string | null
  engineUpdateModalOpen: boolean
  lastEngineUpdateCheckedAt: number | null
  activeCommands: CommandActivity[]
  lastCommandResult: CommandActivity | null
  dashboardLayout: DashboardLayoutConfig
  sshPassphrasePrompt: SshPassphrasePromptRequest | null

  setActiveNav: (nav: NavSection) => void
  openSettingsSection: (sectionId: string) => void
  clearSettingsSectionTarget: () => void
  openHostTerminal: (profileId?: string, command?: string) => void
  clearPendingHostTerminalProfile: () => void
  clearPendingHostTerminalCommand: () => void
  setActiveHostTerminalCount: (count: number) => void
  setTerminalDrawerOpen: (open: boolean) => void
  toggleTerminalDrawer: () => void
  setTerminalDrawerHeight: (height: number) => void
  setTerminalDrawerMaximized: (maximized: boolean) => void
  toggleTerminalDrawerMaximized: () => void
  openLogs: (target?: LogsTarget) => void
  clearLogsTarget: () => void
  openContainerDetail: (id: string, tab?: ContainerDetailTab) => void
  openContainerFiles: (id: string, path?: string) => void
  openContainerTerminal: (id: string, workdir?: string) => void
  closeContainerDetail: () => void
  setContainerDetailTab: (tab: ContainerDetailTab) => void
  openVolumeDetail: (name: string, tab?: VolumeDetailTab, subpath?: string) => void
  closeVolumeDetail: () => void
  setVolumeDetailTab: (tab: VolumeDetailTab) => void
  setVolumeTerminalSubpath: (subpath: string | null) => void
  toggleSidebar: () => void
  setTheme: (theme: ThemeMode) => void
  setResolvedTheme: (resolved: 'dark' | 'light') => void
  setThemeStyle: (themeStyle: ThemeStyle) => void
  setThemeColor: (themeColor: ThemeColor) => void
  setCommandPaletteOpen: (open: boolean) => void
  addToast: (toast: Omit<ToastItem, 'id'>) => void
  removeToast: (id: string) => void
  pushDockerEvent: (event: DockerEventMessage) => void
  clearDockerEvents: () => void
  setUpdateState: (patch: {
    updateStatus?: UpdateStatus
    updateInfo?: UpdateCheckResult | null
    updateProgress?: UpdateProgressEvent | null
    updateError?: string | null
    lastUpdateCheckedAt?: number | null
  }) => void
  setUpdateModalOpen: (open: boolean) => void
  setEngineUpdateState: (patch: {
    engineUpdateStatus?: EngineUpdateCheckStatus
    engineUpdateInfo?: EngineUpdateCheckResult | null
    engineUpdateStage?: EngineUpdateStage
    engineUpdateAction?: EngineUpdateAction
    engineUpdateOutput?: string
    engineUpdateError?: string | null
    lastEngineUpdateCheckedAt?: number | null
  }) => void
  appendEngineUpdateOutput: (chunk: string) => void
  resetEngineUpdateForTarget: () => void
  setEngineUpdateModalOpen: (open: boolean) => void
  startCommand: (label: string, id?: string) => string
  registerCommandCancel: (id: string, handler: () => Promise<void> | void) => void
  unregisterCommandCancel: (id: string) => void
  cancelCommand: (id: string) => Promise<void>
  cancelAllCommands: () => Promise<void>
  updateCommandProgress: (id: string, patch: { progress?: number; label?: string }) => void
  finishCommand: (id: string, opts?: { ok?: boolean; cancelled?: boolean; label?: string }) => void
  resetCommandActivity: () => void
  reorderDashboardWidgets: (sourceId: DashboardWidgetId, targetId: DashboardWidgetId) => void
  placeDashboardWidget: (
    id: DashboardWidgetId,
    x: number,
    y: number,
    heightOverrides?: ReadonlyMap<DashboardWidgetId, number>
  ) => void
  moveDashboardWidgetStep: (id: DashboardWidgetId, direction: -1 | 1) => void
  setDashboardWidgetSpan: (id: DashboardWidgetId, span: DashboardWidgetSpan) => void
  setDashboardWidgetHeight: (id: DashboardWidgetId, h: number) => void
  resizeDashboardWidget: (
    id: DashboardWidgetId,
    span: DashboardWidgetSpan,
    customH: number
  ) => void
  toggleDashboardWidgetVisibility: (id: DashboardWidgetId) => void
  reorderDashboardKpis: (sourceId: KpiCardId, targetId: KpiCardId) => void
  moveDashboardKpiStep: (id: KpiCardId, direction: -1 | 1) => void
  toggleDashboardKpiVisibility: (id: KpiCardId) => void
  setDashboardKpis: (kpis: DashboardKpiConfig[]) => void
  addDashboardSpacer: (span?: DashboardWidgetSpan) => void
  removeDashboardSpacer: (id: DashboardWidgetId) => void
  setDashboardLayout: (layout: DashboardLayoutConfig) => void
  resetDashboardLayout: () => void
  openSshPassphrasePrompt: (
    req: SshPassphrasePromptRequest,
    onTestResult?: (res: SshTargetTestResult) => void
  ) => void
  closeSshPassphrasePrompt: () => void
}

export const useAppStore = create<AppState>((set) => ({
  activeNav: 'dashboard',
  selectedContainerId: null,
  containerDetailTab: 'logs',
  containerInitialPath: null,
  containerTerminalWorkdir: null,
  selectedVolumeName: null,
  volumeDetailTab: 'data',
  volumeTerminalSubpath: null,
  sidebarCollapsed: false,
  theme: 'dark',
  resolvedTheme: 'dark',
  themeStyle: 'aesthetic',
  themeColor: 'pastel-blue',
  commandPaletteOpen: false,
  toasts: [],
  recentEvents: [],
  logsTarget: null,
  settingsSectionTarget: null,
  pendingHostTerminalProfileId: null,
  pendingHostTerminalCommand: null,
  activeHostTerminalCount: 0,
  terminalDrawerOpen: false,
  terminalDrawerHeight: loadPersistedTerminalDrawerHeight(),
  terminalDrawerMaximized: false,
  updateStatus: 'idle',
  updateInfo: null,
  updateProgress: null,
  updateError: null,
  updateModalOpen: false,
  lastUpdateCheckedAt: null,
  engineUpdateStatus: 'idle',
  engineUpdateInfo: null,
  engineUpdateStage: 'idle',
  engineUpdateAction: 'upgrade',
  engineUpdateOutput: '',
  engineUpdateError: null,
  engineUpdateModalOpen: false,
  lastEngineUpdateCheckedAt: null,
  activeCommands: [],
  lastCommandResult: null,
  dashboardLayout: loadPersistedDashboardLayout(),
  sshPassphrasePrompt: null,

  setActiveNav: (activeNav) =>
    set({
      activeNav,
      selectedContainerId: null,
      selectedVolumeName: null,
      settingsSectionTarget: null
    }),
  openSettingsSection: (sectionId) =>
    set({
      activeNav: 'settings',
      selectedContainerId: null,
      selectedVolumeName: null,
      settingsSectionTarget: sectionId
    }),
  clearSettingsSectionTarget: () => set({ settingsSectionTarget: null }),
  openHostTerminal: (profileId, command) =>
    set({
      terminalDrawerOpen: true,
      pendingHostTerminalProfileId: profileId ?? null,
      pendingHostTerminalCommand: command ?? null
    }),
  clearPendingHostTerminalProfile: () => set({ pendingHostTerminalProfileId: null }),
  clearPendingHostTerminalCommand: () => set({ pendingHostTerminalCommand: null }),
  setActiveHostTerminalCount: (activeHostTerminalCount) => set({ activeHostTerminalCount }),
  setTerminalDrawerOpen: (terminalDrawerOpen) => set({ terminalDrawerOpen }),
  toggleTerminalDrawer: () => set((s) => ({ terminalDrawerOpen: !s.terminalDrawerOpen })),
  setTerminalDrawerHeight: (height) => {
    const clamped = Math.max(MIN_TERMINAL_DRAWER_HEIGHT, Math.round(height))
    savePersistedTerminalDrawerHeight(clamped)
    set({ terminalDrawerHeight: clamped })
  },
  setTerminalDrawerMaximized: (terminalDrawerMaximized) => set({ terminalDrawerMaximized }),
  toggleTerminalDrawerMaximized: () =>
    set((s) => ({ terminalDrawerMaximized: !s.terminalDrawerMaximized })),
  openLogs: (target) =>
    set({
      activeNav: 'logs',
      selectedContainerId: null,
      selectedVolumeName: null,
      logsTarget: target ?? null
    }),
  clearLogsTarget: () => set({ logsTarget: null }),
  openContainerDetail: (id, tab = 'logs') =>
    set({
      activeNav: 'containers',
      selectedContainerId: id,
      selectedVolumeName: null,
      containerDetailTab: tab,
      containerInitialPath: null,
      containerTerminalWorkdir: null
    }),
  openContainerFiles: (id, path = '/') =>
    set({
      activeNav: 'containers',
      selectedContainerId: id,
      selectedVolumeName: null,
      containerDetailTab: 'files',
      containerInitialPath: path
    }),
  openContainerTerminal: (id, workdir) =>
    set({
      activeNav: 'containers',
      selectedContainerId: id,
      selectedVolumeName: null,
      containerDetailTab: 'terminal',
      containerTerminalWorkdir: workdir ?? null
    }),
  closeContainerDetail: () =>
    set({
      selectedContainerId: null,
      containerInitialPath: null,
      containerTerminalWorkdir: null
    }),
  setContainerDetailTab: (containerDetailTab) => set({ containerDetailTab }),
  openVolumeDetail: (name, tab = 'data', subpath) =>
    set({
      activeNav: 'volumes',
      selectedVolumeName: name,
      selectedContainerId: null,
      volumeDetailTab: tab,
      volumeTerminalSubpath: subpath ?? null
    }),
  closeVolumeDetail: () =>
    set({
      selectedVolumeName: null,
      volumeTerminalSubpath: null
    }),
  setVolumeDetailTab: (volumeDetailTab) => set({ volumeDetailTab }),
  setVolumeTerminalSubpath: (volumeTerminalSubpath) => set({ volumeTerminalSubpath }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setTheme: (theme) => set({ theme }),
  setResolvedTheme: (resolvedTheme) => set({ resolvedTheme }),
  setThemeStyle: (themeStyle) => set({ themeStyle }),
  setThemeColor: (themeColor) => set({ themeColor }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    set((s) => ({ toasts: [...s.toasts, { ...toast, id }] }))
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
    }, 4500)
  },
  removeToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  pushDockerEvent: (event) =>
    set((s) => ({
      recentEvents: [event, ...s.recentEvents].slice(0, 200)
    })),
  clearDockerEvents: () => set({ recentEvents: [] }),
  setUpdateState: (patch) => set((s) => ({ ...s, ...patch })),
  setUpdateModalOpen: (updateModalOpen) => set({ updateModalOpen }),
  setEngineUpdateState: (patch) => set((s) => ({ ...s, ...patch })),
  appendEngineUpdateOutput: (chunk) =>
    set((s) => {
      const combined = s.engineUpdateOutput + chunk
      const trimmed =
        combined.length > MAX_ENGINE_UPDATE_OUTPUT_CHARS
          ? combined.slice(combined.length - MAX_ENGINE_UPDATE_OUTPUT_CHARS)
          : combined
      return { engineUpdateOutput: trimmed }
    }),
  resetEngineUpdateForTarget: () =>
    set({
      engineUpdateStatus: 'idle',
      engineUpdateInfo: null,
      engineUpdateStage: 'idle',
      engineUpdateAction: 'upgrade',
      engineUpdateOutput: '',
      engineUpdateError: null,
      lastEngineUpdateCheckedAt: null
    }),
  setEngineUpdateModalOpen: (engineUpdateModalOpen) => set({ engineUpdateModalOpen }),
  startCommand: (label, id) => {
    if (commandResultTimer) {
      clearTimeout(commandResultTimer)
      commandResultTimer = null
    }
    const cmdId = id ?? `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const entry: CommandActivity = {
      id: cmdId,
      label,
      startedAt: Date.now(),
      status: 'running'
    }
    set((s) => ({
      activeCommands: [...s.activeCommands.filter((c) => c.id !== cmdId), entry],
      lastCommandResult: null
    }))
    return cmdId
  },
  registerCommandCancel: (id, handler) => {
    commandCancelHandlers.set(id, handler)
  },
  unregisterCommandCancel: (id) => {
    commandCancelHandlers.delete(id)
  },
  cancelCommand: async (id) => {
    set((s) => ({
      activeCommands: s.activeCommands.map((c) =>
        c.id === id ? { ...c, cancelling: true } : c
      )
    }))
    const handler = commandCancelHandlers.get(id)
    if (handler) {
      await handler()
    } else {
      useAppStore.getState().finishCommand(id, {
        cancelled: true,
        label: 'Task cancelled'
      })
    }
  },
  cancelAllCommands: async () => {
    const ids = useAppStore.getState().activeCommands.map((c) => c.id)
    await Promise.all(ids.map((id) => useAppStore.getState().cancelCommand(id)))
  },
  updateCommandProgress: (id, patch) =>
    set((s) => ({
      activeCommands: s.activeCommands.map((c) => {
        if (c.id !== id) return c
        return {
          ...c,
          label: patch.label ?? c.label,
          progress:
            patch.progress !== undefined
              ? Math.min(100, Math.max(0, patch.progress))
              : c.progress
        }
      })
    })),
  finishCommand: (id, opts) => {
    commandCancelHandlers.delete(id)
    let resolvedEntry: CommandActivity | null = null
    let remainingCount = 0

    set((s) => {
      const target = s.activeCommands.find((c) => c.id === id)
      const nextActive = s.activeCommands.filter((c) => c.id !== id)
      remainingCount = nextActive.length

      if (!target) {
        return { activeCommands: nextActive }
      }

      const status: CommandActivity['status'] = opts?.cancelled
        ? 'cancelled'
        : opts?.ok === false
          ? 'failed'
          : 'completed'

      resolvedEntry = {
        ...target,
        label: opts?.label ?? target.label,
        progress: 100,
        cancelling: false,
        status
      }

      return {
        activeCommands: nextActive,
        lastCommandResult: nextActive.length === 0 ? resolvedEntry : null
      }
    })

    if (resolvedEntry && remainingCount === 0) {
      if (commandResultTimer) {
        clearTimeout(commandResultTimer)
      }
      commandResultTimer = setTimeout(() => {
        commandResultTimer = null
        set((s) => (s.activeCommands.length === 0 ? { lastCommandResult: null } : {}))
      }, COMMAND_RESULT_HOLD_MS)
    }
  },
  resetCommandActivity: () => {
    commandCancelHandlers.clear()
    if (commandResultTimer) {
      clearTimeout(commandResultTimer)
      commandResultTimer = null
    }
    set({ activeCommands: [], lastCommandResult: null })
  },
  reorderDashboardWidgets: (sourceId, targetId) =>
    set((s) => {
      const next: DashboardLayoutConfig = {
        ...s.dashboardLayout,
        widgets: reorderById(s.dashboardLayout.widgets, sourceId, targetId)
      }
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  placeDashboardWidget: (id, x, y, heightOverrides) =>
    set((s) => {
      const next: DashboardLayoutConfig = {
        ...s.dashboardLayout,
        widgets: resolveGridPlacement(s.dashboardLayout.widgets, id, x, y, heightOverrides)
      }
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  moveDashboardWidgetStep: (id, direction) =>
    set((s) => {
      const next = nudgeWidgetInGrid(s.dashboardLayout, id, direction)
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  setDashboardWidgetSpan: (id, span) =>
    set((s) => {
      const next = setWidgetSpan(s.dashboardLayout, id, span)
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  setDashboardWidgetHeight: (id, h) =>
    set((s) => {
      const next = setWidgetHeight(s.dashboardLayout, id, h)
      if (next === s.dashboardLayout) return {}
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  resizeDashboardWidget: (id, span, customH) =>
    set((s) => {
      const next = resizeWidget(s.dashboardLayout, id, span, customH)
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  toggleDashboardWidgetVisibility: (id) =>
    set((s) => {
      const next = toggleWidgetVisibility(s.dashboardLayout, id)
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  reorderDashboardKpis: (sourceId, targetId) =>
    set((s) => {
      const next: DashboardLayoutConfig = {
        ...s.dashboardLayout,
        kpis: reorderById(s.dashboardLayout.kpis, sourceId, targetId)
      }
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  moveDashboardKpiStep: (id, direction) =>
    set((s) => {
      const next: DashboardLayoutConfig = {
        ...s.dashboardLayout,
        kpis: nudgeById(s.dashboardLayout.kpis, id, direction, false)
      }
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  toggleDashboardKpiVisibility: (id) =>
    set((s) => {
      const next = toggleKpiVisibility(s.dashboardLayout, id)
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  setDashboardKpis: (kpis) =>
    set((s) => {
      const next: DashboardLayoutConfig = {
        ...s.dashboardLayout,
        kpis: kpis.map((k) => ({ ...k }))
      }
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  addDashboardSpacer: (span = 15) =>
    set((s) => {
      const next = addSpacerWidget(s.dashboardLayout, span)
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  removeDashboardSpacer: (id) =>
    set((s) => {
      const next = removeSpacerWidget(s.dashboardLayout, id)
      savePersistedDashboardLayout(next)
      return { dashboardLayout: next }
    }),
  setDashboardLayout: (layout) => {
    savePersistedDashboardLayout(layout)
    set({ dashboardLayout: layout })
  },
  resetDashboardLayout: () => {
    const next = createDefaultDashboardLayout()
    savePersistedDashboardLayout(next)
    set({ dashboardLayout: next })
  },
  openSshPassphrasePrompt: (req, onTestResult) => {
    set((s) => {
      const current = s.sshPassphrasePrompt
      if (
        current &&
        current.mode === req.mode &&
        (current.targetId ?? '') === (req.targetId ?? '') &&
        current.url === req.url &&
        (current.keyPath ?? '') === (req.keyPath ?? '') &&
        !req.error
      ) {
        return s
      }
      sshPassphraseTestResultHandler = onTestResult ?? null
      return { sshPassphrasePrompt: req }
    })
  },
  closeSshPassphrasePrompt: () => {
    sshPassphraseTestResultHandler = null
    set({ sshPassphrasePrompt: null })
  }
}))
