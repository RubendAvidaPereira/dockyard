import React, { useEffect, useRef, useState } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { listen } from '@tauri-apps/api/event'
import { queryClient } from './queryClient'
import { useAppStore, type NavSection } from './store/appStore'
import { TAURI_EVENTS } from '@/infrastructure/tauri/events'
import {
  queryKeys,
  useDockerEventsSubscription,
  useEngineStatus,
  useSettings
} from '@/hooks/useDockerQueries'
import { Titlebar } from '@/components/layout/Titlebar'
import { Sidebar } from '@/components/layout/Sidebar'
import { CommandPalette } from '@/components/layout/CommandPalette'
import { StatusFooter } from '@/components/layout/StatusFooter'
import { ToastContainer } from '@/components/layout/ToastContainer'
import { GlobalTooltip } from '@/components/layout/GlobalTooltip'
import { UpdateModal } from '@/components/layout/UpdateModal'
import { EngineUpdateModal } from '@/components/layout/EngineUpdateModal'
import { McpApprovalModal } from '@/components/layout/McpApprovalModal'
import { SshPassphraseModal } from '@/components/layout/SshPassphraseModal'
import { OfflineState } from '@/components/layout/OfflineState'
import { TerminalDrawer } from '@/components/layout/TerminalDrawer'
import { buildClientTargetKey } from '@/domain/engineUpdater'
import { useAutoUpdateCheck } from '@/hooks/useAppUpdater'
import { useAutoEngineUpdateCheck } from '@/hooks/useEngineUpdater'
import { Dashboard } from '@/features/dashboard/DashboardPage'
import { Containers } from '@/features/containers/ContainersPage'
import { ContainerDetail } from '@/features/containers/detail'
import { Stacks } from '@/features/stacks/StacksPage'
import { Logs } from '@/features/logs'
import { LiveActivity } from '@/features/activity/LiveActivityPage'
import { Images } from '@/features/images/ImagesPage'
import { Volumes } from '@/features/volumes/VolumesPage'
import { VolumeDetail } from '@/features/volumes/detail'
import { Networks } from '@/features/networks/NetworksPage'
import { Settings } from '@/features/settings/SettingsPage'
import { HostsPage } from '@/features/hosts/HostsPage'

const HarborShell: React.FC = () => {
  const {
    activeNav,
    selectedContainerId,
    selectedVolumeName,
    theme,
    themeStyle,
    themeColor,
    terminalDrawerOpen,
    terminalDrawerMaximized,
    setTheme,
    setResolvedTheme,
    setThemeStyle,
    setThemeColor
  } = useAppStore()
  const { data: settings } = useSettings()
  const { data: engineStatus, refetch: refetchEngine } = useEngineStatus()
  const [hasOpenedTerminal, setHasOpenedTerminal] = useState(terminalDrawerOpen)
  const workspaceColumnRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (terminalDrawerOpen) {
      setHasOpenedTerminal(true)
    }
  }, [terminalDrawerOpen])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.code === 'Backquote' || e.key === '`')
      ) {
        e.preventDefault()
        useAppStore.getState().toggleTerminalDrawer()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useDockerEventsSubscription()
  useAutoUpdateCheck(settings?.autoCheckUpdates ?? true)
  useAutoEngineUpdateCheck(
    settings?.autoCheckEngineUpdates ?? true,
    settings?.autoUpdateEngine ?? false,
    engineStatus?.connected ?? false,
    buildClientTargetKey(engineStatus)
  )

  useEffect(() => {
    let disposed = false
    const unlisteners: Array<() => void> = []

    const register = async (): Promise<void> => {
      try {
        const unlistenNav = await listen<NavSection>(TAURI_EVENTS.WINDOW_NAVIGATE, (event) => {
          if (!disposed && event.payload) {
            if (event.payload === 'terminal') {
              useAppStore.getState().openHostTerminal()
            } else {
              useAppStore.getState().setActiveNav(event.payload)
            }
          }
        })
        if (disposed) unlistenNav()
        else unlisteners.push(unlistenNav)

        const unlistenSettings = await listen(TAURI_EVENTS.SETTINGS_CHANGED, () => {
          if (!disposed) {
            void queryClient.invalidateQueries({ queryKey: queryKeys.settings })
            void queryClient.invalidateQueries({ queryKey: queryKeys.mcpStatus })
            void queryClient.invalidateQueries({ queryKey: queryKeys.hostShellProfiles })
          }
        })
        if (disposed) unlistenSettings()
        else unlisteners.push(unlistenSettings)
      } catch {
        // Ignore when running outside Tauri webview
      }
    }

    void register()
    return () => {
      disposed = true
      for (const fn of unlisteners) fn()
    }
  }, [])

  useEffect(() => {
    if (!settings) return
    if (settings.theme) {
      setTheme(settings.theme)
    }
    setThemeStyle(settings.themeStyle ?? 'aesthetic')
    setThemeColor(settings.themeColor ?? 'pastel-blue')
  }, [settings, setTheme, setThemeStyle, setThemeColor])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.themeStyle = themeStyle
    root.dataset.themeColor = themeColor
  }, [themeStyle, themeColor])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')

    const applyTheme = (): void => {
      const resolved: 'dark' | 'light' =
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
      const root = document.documentElement
      root.classList.remove('dark', 'light')
      root.classList.add(resolved)
      setResolvedTheme(resolved)
      window.harbor.notifyThemeChanged(resolved)
    }

    applyTheme()
    media.addEventListener('change', applyTheme)
    return () => media.removeEventListener('change', applyTheme)
  }, [theme, setResolvedTheme])

  const connected = engineStatus?.connected ?? false

  const renderContent = (): React.ReactNode => {
    if (activeNav === 'hosts') {
      return <HostsPage />
    }
    if (activeNav === 'settings') {
      return <Settings />
    }
    if (!connected) {
      return <OfflineState status={engineStatus} onRetry={() => refetchEngine()} />
    }
    if (activeNav === 'containers' && selectedContainerId) {
      return <ContainerDetail containerId={selectedContainerId} />
    }
    if (activeNav === 'volumes' && selectedVolumeName) {
      return <VolumeDetail volumeName={selectedVolumeName} />
    }
    switch (activeNav) {
      case 'dashboard':
        return <Dashboard />
      case 'containers':
        return <Containers />
      case 'stacks':
        return <Stacks />
      case 'logs':
        return <Logs />
      case 'activity':
        return <LiveActivity />
      case 'images':
        return <Images />
      case 'volumes':
        return <Volumes />
      case 'networks':
        return <Networks />
      default:
        return <Dashboard />
    }
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-base text-primary overflow-hidden">
      <Titlebar />
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar />
        <div
          ref={workspaceColumnRef}
          className="flex-1 min-w-0 bg-base flex flex-col relative overflow-hidden"
        >
          <main
            className={
              terminalDrawerOpen && terminalDrawerMaximized
                ? 'hidden'
                : 'flex-1 min-h-0 overflow-y-auto dockyard-main-canvas'
            }
          >
            {renderContent()}
          </main>
          {hasOpenedTerminal && <TerminalDrawer containerRef={workspaceColumnRef} />}
        </div>
      </div>
      <StatusFooter />
      <CommandPalette />
      <McpApprovalModal />
      <SshPassphraseModal />
      <UpdateModal />
      <EngineUpdateModal />
      <ToastContainer />
      <GlobalTooltip />
    </div>
  )
}

export const App: React.FC = () => (
  <QueryClientProvider client={queryClient}>
    <HarborShell />
  </QueryClientProvider>
)

export default App
