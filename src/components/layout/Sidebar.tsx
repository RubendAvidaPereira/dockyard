import React from 'react'
import {
  Activity,
  Blocks,
  Box,
  HardDrive,
  Layers,
  LayoutDashboard,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Server,
  Settings,
  TerminalSquare
} from 'lucide-react'
import { NavSection, useAppStore } from '@/app/store/appStore'
import {
  useContainers,
  useEngineStatus,
  useImages,
  useNetworks,
  useStacks,
  useVolumes
} from '@/hooks/useDockerQueries'

export const Sidebar: React.FC = () => {
  const {
    activeNav,
    setActiveNav,
    sidebarCollapsed,
    toggleSidebar,
    activeHostTerminalCount,
    terminalDrawerOpen,
    toggleTerminalDrawer,
    recentEvents
  } = useAppStore()
  const { data: engineStatus } = useEngineStatus()
  const connected = engineStatus?.connected ?? false

  const { data: containers = [] } = useContainers(connected)
  const { data: stacks = [] } = useStacks(connected)
  const { data: images = [] } = useImages(connected)
  const { data: volumes = [] } = useVolumes(connected)
  const { data: networks = [] } = useNetworks(connected)

  const runningCount = containers.filter((c) => c.state === 'running').length
  const runningStacks = stacks.filter((s) => s.status === 'running' || s.status === 'partial').length

  const items: Array<{
    id: NavSection
    label: string
    icon: React.ReactNode
    badge?: string | number
    badgeAccent?: boolean
  }> = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard className="w-4 h-4" />
    },
    {
      id: 'hosts',
      label: 'Hosts',
      icon: <Server className="w-4 h-4" />,
      badge: connected
        ? engineStatus?.resolvedTarget === 'ssh'
          ? 'SSH'
          : engineStatus?.resolvedTarget === 'wsl'
            ? 'WSL'
            : engineStatus?.resolvedTarget === 'custom'
              ? 'Custom'
              : 'Local'
        : 'Offline',
      badgeAccent: connected
    },
    {
      id: 'containers',
      label: 'Containers',
      icon: <Box className="w-4 h-4" />,
      badge: connected ? (runningCount > 0 ? `${runningCount}/${containers.length}` : containers.length) : undefined,
      badgeAccent: runningCount > 0
    },
    {
      id: 'stacks',
      label: 'Stacks',
      icon: <Blocks className="w-4 h-4" />,
      badge: connected ? (runningStacks > 0 ? `${runningStacks}/${stacks.length}` : stacks.length) : undefined,
      badgeAccent: runningStacks > 0
    },
    {
      id: 'logs',
      label: 'Logs',
      icon: <ScrollText className="w-4 h-4" />
    },
    {
      id: 'activity',
      label: 'Live Activity',
      icon: <Activity className="w-4 h-4" />,
      badge: connected && recentEvents.length > 0 ? recentEvents.length : undefined
    },
    {
      id: 'images',
      label: 'Images',
      icon: <Layers className="w-4 h-4" />,
      badge: connected ? images.length : undefined
    },
    {
      id: 'volumes',
      label: 'Volumes',
      icon: <HardDrive className="w-4 h-4" />,
      badge: connected ? volumes.length : undefined
    },
    {
      id: 'networks',
      label: 'Networks',
      icon: <Network className="w-4 h-4" />,
      badge: connected ? networks.length : undefined
    },
    {
      id: 'terminal',
      label: 'Terminal',
      icon: <TerminalSquare className="w-4 h-4" />,
      badge: activeHostTerminalCount > 0 ? activeHostTerminalCount : undefined,
      badgeAccent: activeHostTerminalCount > 0
    }
  ]

  return (
    <aside
      className={`shrink-0 bg-sidebar border-r border-border flex flex-col justify-between transition-all duration-200 ${
        sidebarCollapsed ? 'w-14' : 'w-52'
      }`}
    >
      <nav className="p-2 space-y-1">
        {items.map((item) => {
          const isTerminal = item.id === 'terminal'
          const active = isTerminal ? terminalDrawerOpen : activeNav === item.id
          return (
            <button
              key={item.id}
              onClick={() => (isTerminal ? toggleTerminalDrawer() : setActiveNav(item.id))}
              title={sidebarCollapsed ? item.label : undefined}
              data-tooltip-placement="right"
              className={`dockyard-nav-item w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-sm transition-colors ${
                active
                  ? 'dockyard-nav-item-active bg-accent-soft text-accent font-medium'
                  : 'text-secondary hover:text-primary hover:bg-elevated/70'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="shrink-0">{item.icon}</span>
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!sidebarCollapsed && item.badge !== undefined && (
                <span
                  className={`text-[11px] font-mono px-1.5 py-0.5 rounded-md ${
                    item.badgeAccent
                      ? 'bg-success-soft text-success'
                      : 'bg-elevated text-secondary'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      <div className="p-2 border-t border-border space-y-1">
        <button
          onClick={() => setActiveNav('settings')}
          title={sidebarCollapsed ? 'Settings' : undefined}
          data-tooltip-placement="right"
          className={`dockyard-nav-item w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-colors ${
            activeNav === 'settings'
              ? 'dockyard-nav-item-active bg-accent-soft text-accent font-medium'
              : 'text-secondary hover:text-primary hover:bg-elevated/70'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          {!sidebarCollapsed && <span>Settings</span>}
        </button>

        <button
          onClick={toggleSidebar}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          data-tooltip-placement="right"
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs text-secondary hover:text-primary hover:bg-elevated/70 transition-colors"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="w-4 h-4 shrink-0" />
          ) : (
            <>
              <PanelLeftClose className="w-4 h-4 shrink-0" />
              <span>Collapse</span>
            </>
          )}
        </button>
      </div>
    </aside>
  )
}
