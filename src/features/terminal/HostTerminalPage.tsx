import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderOpen,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Server,
  Terminal as TerminalIcon,
  TerminalSquare,
  Trash2,
  X
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import { Badge, Button, EmptyState, PulsingDot } from '@/components/ui'
import { useEngineStatus, useHostShellProfiles } from '@/hooks/useDockerQueries'
import type { HostShellKind, HostShellProfile } from '@/domain/types'
import { HostTerminalPane, type HostTerminalPaneHandle } from './HostTerminalPane'

interface HostTerminalTab {
  id: string
  profile: HostShellProfile
  cwd: string
  status: 'connecting' | 'running' | 'exited'
  exitCode?: number
  error?: string
  reconnectKey: number
}

function renderShellIcon(kind: HostShellKind, className = 'w-3.5 h-3.5'): React.ReactNode {
  switch (kind) {
    case 'windows':
      return <Monitor className={`${className} text-accent`} />
    case 'wsl':
      return <TerminalSquare className={`${className} text-success`} />
    case 'linux':
      return <TerminalIcon className={`${className} text-accent`} />
    case 'ssh':
      return <Server className={`${className} text-accent`} />
  }
}

function shellKindBadge(kind: HostShellKind): { label: string; variant: 'accent' | 'success' | 'muted' } {
  switch (kind) {
    case 'windows':
      return { label: 'Windows', variant: 'accent' }
    case 'wsl':
      return { label: 'WSL', variant: 'success' }
    case 'linux':
      return { label: 'Linux', variant: 'accent' }
    case 'ssh':
      return { label: 'SSH', variant: 'accent' }
  }
}

export interface HostTerminalPageProps {
  isVisible: boolean
  isDrawer?: boolean
  isMaximized?: boolean
  onToggleMaximize?: () => void
  onClose?: () => void
}

export const HostTerminalPage: React.FC<HostTerminalPageProps> = ({
  isVisible,
  isDrawer = false,
  isMaximized = false,
  onToggleMaximize,
  onClose
}) => {
  const {
    resolvedTheme,
    themeStyle,
    themeColor,
    pendingHostTerminalProfileId,
    pendingHostTerminalCommand,
    clearPendingHostTerminalProfile,
    clearPendingHostTerminalCommand,
    setActiveHostTerminalCount,
    addToast
  } = useAppStore()
  const [copiedQueuedCmd, setCopiedQueuedCmd] = useState(false)

  const { data: engineStatus } = useEngineStatus()
  const {
    data: profiles = [],
    isLoading: profilesLoading,
    isFetching: profilesFetching,
    refetch: refetchProfiles
  } = useHostShellProfiles()

  const [tabs, setTabs] = useState<HostTerminalTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const [cwdDraft, setCwdDraft] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)

  const menuRef = useRef<HTMLDivElement>(null)
  const paneRefs = useRef<Record<string, HostTerminalPaneHandle | null>>({})
  const initializedRef = useRef(false)
  const prevVisibleRef = useRef(isVisible)

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId]
  )

  useEffect(() => {
    setCwdDraft(activeTab?.cwd ?? '')
  }, [activeTab?.id, activeTab?.cwd])

  useEffect(() => {
    const running = tabs.filter((t) => t.status === 'running' || t.status === 'connecting').length
    setActiveHostTerminalCount(running)
  }, [tabs, setActiveHostTerminalCount])

  useEffect(() => {
    return () => {
      setActiveHostTerminalCount(0)
    }
  }, [setActiveHostTerminalCount])

  useEffect(() => {
    const onMouseDown = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [])

  const openNewTab = useCallback((profile: HostShellProfile, cwd = '') => {
    const id = `host-tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setTabs((prev) => [
      ...prev,
      {
        id,
        profile,
        cwd,
        status: 'connecting',
        reconnectKey: 0
      }
    ])
    setActiveTabId(id)
    setMenuOpen(false)
  }, [])

  const pickPreferredProfile = useCallback((): HostShellProfile | undefined => {
    // If active engine is WSL or SSH, prefer that profile; otherwise pick the default shell
    return (
      (engineStatus?.resolvedTarget === 'ssh' && engineStatus.sshTargetId
        ? profiles.find((p) => p.sshTargetId === engineStatus.sshTargetId)
        : undefined) ??
      (engineStatus?.resolvedTarget === 'wsl' && engineStatus.wslDistro
        ? profiles.find((p) => p.wslDistro === engineStatus.wslDistro)
        : undefined) ??
      profiles.find((p) => p.isDefault) ??
      profiles[0]
    )
  }, [
    engineStatus?.resolvedTarget,
    engineStatus?.wslDistro,
    engineStatus?.sshTargetId,
    profiles
  ])

  // Auto-open initial tab on first visit
  useEffect(() => {
    if (initializedRef.current || profiles.length === 0) return
    initializedRef.current = true

    if (pendingHostTerminalProfileId) {
      const requested = profiles.find((p) => p.id === pendingHostTerminalProfileId)
      clearPendingHostTerminalProfile()
      if (requested) {
        openNewTab(requested)
        return
      }
    }

    const preferred = pickPreferredProfile()
    if (preferred) {
      openNewTab(preferred)
    }
  }, [
    profiles,
    pendingHostTerminalProfileId,
    clearPendingHostTerminalProfile,
    openNewTab,
    pickPreferredProfile
  ])

  // Re-open default shell when drawer becomes visible again with no open tabs
  useEffect(() => {
    const wasVisible = prevVisibleRef.current
    prevVisibleRef.current = isVisible
    if (!wasVisible && isVisible && initializedRef.current && tabs.length === 0 && profiles.length > 0) {
      if (pendingHostTerminalProfileId) return
      const preferred = pickPreferredProfile()
      if (preferred) {
        openNewTab(preferred)
      }
    }
  }, [
    isVisible,
    tabs.length,
    profiles.length,
    pendingHostTerminalProfileId,
    pickPreferredProfile,
    openNewTab
  ])

  // Honor subsequent profile launch requests from Command Palette
  useEffect(() => {
    if (!initializedRef.current || !pendingHostTerminalProfileId || profiles.length === 0) return
    const target = profiles.find((p) => p.id === pendingHostTerminalProfileId)
    clearPendingHostTerminalProfile()
    if (target) {
      openNewTab(target)
    }
  }, [pendingHostTerminalProfileId, profiles, clearPendingHostTerminalProfile, openNewTab])

  const closeTab = (tabId: string): void => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId)
      const next = prev.filter((t) => t.id !== tabId)
      if (activeTabId === tabId) {
        const fallback = next[Math.min(idx, next.length - 1)] ?? null
        setActiveTabId(fallback?.id ?? null)
      }
      return next
    })
  }

  const updateTabStatus = useCallback(
    (
      tabId: string,
      status: 'connecting' | 'running' | 'exited',
      exitCode?: number,
      error?: string
    ) => {
      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, status, exitCode, error } : t))
      )
    },
    []
  )

  const restartActiveTab = (nextCwd?: string): void => {
    if (!activeTab) return
    const appliedCwd = nextCwd !== undefined ? nextCwd : cwdDraft
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id
          ? {
              ...t,
              cwd: appliedCwd.trim(),
              status: 'connecting',
              exitCode: undefined,
              error: undefined,
              reconnectKey: t.reconnectKey + 1
            }
          : t
      )
    )
  }

  const handleBrowseFolder = async (): Promise<void> => {
    try {
      const picked = await window.harbor.pickUploadFile(true)
      if (picked) {
        setCwdDraft(picked)
        restartActiveTab(picked)
      }
    } catch (err) {
      addToast({
        title: 'Failed to pick directory',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleOpenExternal = async (): Promise<void> => {
    if (!activeTab) return
    try {
      await window.harbor.openExternalHostTerminal({
        profileId: activeTab.profile.id,
        cwd: activeTab.cwd || undefined
      })
    } catch (err) {
      addToast({
        title: 'Failed to open external terminal',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const windowsProfiles = profiles.filter((p) => p.kind === 'windows')
  const wslProfiles = profiles.filter((p) => p.kind === 'wsl')
  const linuxProfiles = profiles.filter((p) => p.kind === 'linux')
  const sshProfiles = profiles.filter((p) => p.kind === 'ssh')

  const quickCommands = useMemo(() => {
    if (!activeTab) return []
    const common = ['docker ps', 'docker compose ps', 'docker images', 'docker system df']
    if (activeTab.profile.kind === 'windows') {
      return [...common, 'wsl -l -v']
    }
    return [...common, 'uname -a']
  }, [activeTab])

  const openMenuUpward = isDrawer && !isMaximized

  const renderProfileMenu = (): React.ReactNode => (
    <div
      className={`absolute right-0 w-72 max-h-72 overflow-y-auto rounded-xl bg-surface border border-border shadow-xl py-1.5 z-50 ${
        openMenuUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
      }`}
    >
      <div className="px-3 py-1 flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-wider text-secondary">
          Launch Host Shell
        </span>
        <button
          type="button"
          onClick={() => void refetchProfiles()}
          className="p-1 rounded hover:bg-elevated text-secondary hover:text-primary transition-colors"
          title="Refresh shells & WSL distributions"
        >
          {profilesFetching ? <PulsingDot size="xs" /> : <RefreshCw className="w-3 h-3" />}
        </button>
      </div>

      {windowsProfiles.length > 0 && (
        <>
          <div className="px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
            Windows Shells
          </div>
          {windowsProfiles.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => openNewTab(p)}
              className="w-full flex items-center justify-between px-3 py-1.5 text-xs hover:bg-elevated text-primary text-left"
            >
              <span className="flex items-center gap-2 min-w-0">
                {renderShellIcon(p.kind)}
                <span className="truncate font-medium">{p.label}</span>
              </span>
              {p.isDefault && <Badge variant="muted">default</Badge>}
            </button>
          ))}
        </>
      )}

      {wslProfiles.length > 0 && (
        <>
          {windowsProfiles.length > 0 && <div className="my-1 border-t border-border" />}
          <div className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
            WSL2 Distributions
          </div>
          {wslProfiles.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => openNewTab(p)}
              className="w-full flex items-center justify-between px-3 py-1.5 text-xs hover:bg-elevated text-primary text-left gap-2"
            >
              <span className="flex items-center gap-2 min-w-0">
                {renderShellIcon(p.kind)}
                <span className="truncate font-medium">{p.wslDistro ?? p.label}</span>
              </span>
              {p.subtitle && (
                <span className="text-[10px] text-secondary truncate shrink-0">{p.subtitle}</span>
              )}
            </button>
          ))}
        </>
      )}

      {linuxProfiles.length > 0 && (
        <>
          <div className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
            Linux Shells
          </div>
          {linuxProfiles.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => openNewTab(p)}
              className="w-full flex items-center justify-between px-3 py-1.5 text-xs hover:bg-elevated text-primary text-left gap-2"
            >
              <span className="flex items-center gap-2 min-w-0">
                {renderShellIcon(p.kind)}
                <span className="truncate font-medium">{p.label}</span>
              </span>
              <span className="text-[10px] font-mono text-secondary truncate">
                {p.shell}
              </span>
            </button>
          ))}
        </>
      )}

      {sshProfiles.length > 0 && (
        <>
          {(windowsProfiles.length > 0 || wslProfiles.length > 0 || linuxProfiles.length > 0) && (
            <div className="my-1 border-t border-border" />
          )}
          <div className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
            Remote SSH Hosts
          </div>
          {sshProfiles.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => openNewTab(p)}
              className="w-full flex items-center justify-between px-3 py-1.5 text-xs hover:bg-elevated text-primary text-left gap-2"
            >
              <span className="flex items-center gap-2 min-w-0">
                {renderShellIcon(p.kind)}
                <span className="truncate font-medium">{p.label}</span>
              </span>
              {p.subtitle && (
                <span className="text-[10px] font-mono text-secondary truncate shrink-0">
                  {p.subtitle}
                </span>
              )}
            </button>
          ))}
        </>
      )}
    </div>
  )

  return (
    <div className="flex flex-col h-full bg-base">
      {/* Top Tab Strip */}
      <div
        className={`${
          isDrawer ? 'px-2.5 py-1' : 'px-3 py-1.5'
        } bg-sidebar border-b border-border flex items-center justify-between gap-2`}
      >
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === activeTabId
            return (
              <div
                key={tab.id}
                onClick={() => setActiveTabId(tab.id)}
                role="tab"
                aria-selected={active}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setActiveTabId(tab.id)
                  }
                }}
                className={`group flex items-center gap-2 ${
                  isDrawer ? 'px-2 py-1' : 'px-2.5 py-1.5'
                } rounded-lg text-xs cursor-pointer border transition-colors shrink-0 ${
                  active
                    ? 'bg-surface border-border text-primary font-medium shadow-sm'
                    : 'bg-transparent border-transparent text-secondary hover:text-primary hover:bg-elevated/60'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    tab.status === 'running'
                      ? 'bg-success'
                      : tab.status === 'connecting'
                        ? 'bg-warning animate-pulse'
                        : 'bg-muted'
                  }`}
                />
                {renderShellIcon(tab.profile.kind)}
                <span className="max-w-[160px] truncate">{tab.profile.label}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(tab.id)
                  }}
                  className="p-0.5 rounded hover:bg-elevated text-secondary hover:text-primary opacity-70 group-hover:opacity-100"
                  title="Close shell tab"
                  aria-label={`Close ${tab.profile.label}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )
          })}

          {tabs.length === 0 && (
            <span className="text-xs text-secondary px-1">
              {profilesLoading ? 'Discovering host shells...' : 'No active terminal tabs'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="relative shrink-0" ref={menuRef}>
            <Button
              size="sm"
              variant="secondary"
              disabled={profiles.length === 0}
              onClick={() => {
                setMenuOpen((v) => !v)
                if (!menuOpen) {
                  void refetchProfiles()
                }
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              New Shell
              <ChevronDown className="w-3 h-3 text-secondary" />
            </Button>
            {menuOpen && renderProfileMenu()}
          </div>

          {isDrawer && onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore terminal height' : 'Maximize terminal panel'}
              aria-label={isMaximized ? 'Restore terminal height' : 'Maximize terminal panel'}
              className="p-1.5 rounded-md text-secondary hover:text-primary hover:bg-elevated transition-colors"
            >
              {isMaximized ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          {isDrawer && onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Hide terminal panel (Ctrl+`)"
              aria-label="Hide terminal panel"
              className="p-1.5 rounded-md text-secondary hover:text-primary hover:bg-elevated transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Active Tab Toolbar */}
      {activeTab && (
        <div
          className={`${
            isDrawer ? 'px-3 py-1.5' : 'px-4 py-2'
          } bg-sidebar/50 border-b border-border flex flex-wrap items-center justify-between gap-2 text-xs`}
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Badge variant={shellKindBadge(activeTab.profile.kind).variant}>
              {shellKindBadge(activeTab.profile.kind).label}
            </Badge>
            <span className="font-medium text-primary">{activeTab.profile.label}</span>
            {activeTab.profile.subtitle && (
              <span className="text-[11px] text-secondary font-mono truncate max-w-[260px]">
                {activeTab.profile.subtitle}
              </span>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault()
                restartActiveTab()
              }}
              className="flex items-center gap-1 ml-1"
            >
              <input
                value={cwdDraft}
                onChange={(e) => setCwdDraft(e.target.value)}
                placeholder={
                  activeTab.profile.kind === 'wsl' || activeTab.profile.kind === 'ssh'
                    ? 'working dir (e.g. ~ or /srv/app)'
                    : 'working directory (optional)'
                }
                title="Working directory (press Enter to restart shell in this folder)"
                className="px-2 py-1 rounded bg-base border border-border text-primary font-mono w-52 text-xs"
              />
              {activeTab.profile.kind !== 'wsl' && activeTab.profile.kind !== 'ssh' && (
                <button
                  type="button"
                  onClick={() => void handleBrowseFolder()}
                  className="p-1.5 rounded bg-elevated hover:bg-border/60 text-secondary hover:text-primary transition-colors"
                  title="Choose working folder"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              )}
            </form>

            <div className="hidden xl:flex items-center gap-1 ml-1">
              {quickCommands.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => paneRefs.current[activeTab.id]?.sendCommand(cmd)}
                  className="px-2 py-0.5 rounded bg-elevated hover:bg-border/60 text-secondary hover:text-primary font-mono text-[11px]"
                  title={`Run '${cmd}'`}
                >
                  {cmd}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleOpenExternal()}
              title="Open this shell in external terminal"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              External Terminal
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => paneRefs.current[activeTab.id]?.clear()}
              title="Clear terminal buffer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => restartActiveTab()}
              title="Restart shell session"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Restart
            </Button>
          </div>
        </div>
      )}

      {/* Queued Engine Upgrade Command Banner */}
      {pendingHostTerminalCommand && (
        <div className="px-4 py-2 bg-accent-soft/45 border-b border-accent/35 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="font-semibold text-accent shrink-0">Queued Command:</span>
            <code className="font-mono text-[11px] text-primary truncate">
              {pendingHostTerminalCommand}
            </code>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void navigator.clipboard.writeText(pendingHostTerminalCommand)
                setCopiedQueuedCmd(true)
                addToast({
                  title: 'Command copied',
                  description: pendingHostTerminalCommand.slice(0, 120),
                  variant: 'success'
                })
                setTimeout(() => setCopiedQueuedCmd(false), 2000)
              }}
            >
              {copiedQueuedCmd ? (
                <Check className="w-3.5 h-3.5 text-success" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              Copy
            </Button>
            {activeTab && activeTab.status === 'running' && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  paneRefs.current[activeTab.id]?.sendCommand(pendingHostTerminalCommand)
                  clearPendingHostTerminalCommand()
                }}
              >
                <Play className="w-3.5 h-3.5" />
                Run Command
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => clearPendingHostTerminalCommand()}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Terminal Viewport(s) */}
      {tabs.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-8">
          <EmptyState
            icon={<TerminalIcon className="w-6 h-6" />}
            title="Host PC Terminal"
            description="Open a native Windows PowerShell / CMD shell, a WSL2 Linux distribution, or your host Linux distro shell directly inside Dockyard."
            action={
              profiles.length > 0 ? (
                <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                  {profiles.slice(0, 4).map((p) => (
                    <Button
                      key={p.id}
                      size="sm"
                      variant={p.isDefault ? 'primary' : 'secondary'}
                      onClick={() => openNewTab(p)}
                    >
                      {renderShellIcon(p.kind)}
                      {p.label}
                    </Button>
                  ))}
                </div>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 relative overflow-hidden">
          {tabs.map((tab) => {
            const active = tab.id === activeTabId
            return (
              <div
                key={tab.id}
                aria-hidden={!active}
                className={
                  active
                    ? 'absolute inset-0 overflow-hidden'
                    : 'absolute inset-0 overflow-hidden invisible pointer-events-none opacity-0'
                }
              >
                <HostTerminalPane
                  ref={(instance) => {
                    paneRefs.current[tab.id] = instance
                  }}
                  profile={tab.profile}
                  cwd={tab.cwd || undefined}
                  isActive={active}
                  isVisible={isVisible}
                  resolvedTheme={resolvedTheme}
                  themeStyle={themeStyle}
                  themeColor={themeColor}
                  reconnectKey={tab.reconnectKey}
                  onStatusChange={(status, exitCode, error) =>
                    updateTabStatus(tab.id, status, exitCode, error)
                  }
                />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
