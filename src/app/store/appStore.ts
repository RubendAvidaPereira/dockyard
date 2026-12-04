import { create } from 'zustand'
import type {
  DockerEventMessage,
  EngineUpdateAction,
  EngineUpdateCheckResult,
  EngineUpdateStage,
  ThemeMode,
  UpdateCheckResult,
  UpdateProgressEvent
} from '@/domain/types'

export type EngineUpdateCheckStatus = 'idle' | 'checking' | 'available' | 'up-to-date' | 'error'

const MAX_ENGINE_UPDATE_OUTPUT_CHARS = 64 * 1024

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
  commandPaletteOpen: boolean
  toasts: ToastItem[]
  recentEvents: DockerEventMessage[]
  logsTarget: LogsTarget | null
  settingsSectionTarget: string | null
  pendingHostTerminalProfileId: string | null
  pendingHostTerminalCommand: string | null
  activeHostTerminalCount: number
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

  setActiveNav: (nav: NavSection) => void
  openSettingsSection: (sectionId: string) => void
  clearSettingsSectionTarget: () => void
  openHostTerminal: (profileId?: string, command?: string) => void
  clearPendingHostTerminalProfile: () => void
  clearPendingHostTerminalCommand: () => void
  setActiveHostTerminalCount: (count: number) => void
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
  setCommandPaletteOpen: (open: boolean) => void
  addToast: (toast: Omit<ToastItem, 'id'>) => void
  removeToast: (id: string) => void
  pushDockerEvent: (event: DockerEventMessage) => void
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
  commandPaletteOpen: false,
  toasts: [],
  recentEvents: [],
  logsTarget: null,
  settingsSectionTarget: null,
  pendingHostTerminalProfileId: null,
  pendingHostTerminalCommand: null,
  activeHostTerminalCount: 0,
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
      activeNav: 'terminal',
      selectedContainerId: null,
      selectedVolumeName: null,
      settingsSectionTarget: null,
      pendingHostTerminalProfileId: profileId ?? null,
      pendingHostTerminalCommand: command ?? null
    }),
  clearPendingHostTerminalProfile: () => set({ pendingHostTerminalProfileId: null }),
  clearPendingHostTerminalCommand: () => set({ pendingHostTerminalCommand: null }),
  setActiveHostTerminalCount: (activeHostTerminalCount) => set({ activeHostTerminalCount }),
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
      recentEvents: [event, ...s.recentEvents].slice(0, 60)
    })),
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
  setEngineUpdateModalOpen: (engineUpdateModalOpen) => set({ engineUpdateModalOpen })
}))
