import React, { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpCircle,
  Check,
  ChevronDown,
  Copy,
  Gamepad2,
  Minus,
  Monitor,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Square,
  Sun,
  TerminalSquare,
  X
} from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import dockyardIcon from '@/assets/dockyard-icon.png'
import type { DockerConnectionConfig, ThemeColor, ThemeMode, ThemeStyle } from '@/domain/types'
import { THEME_COLORS, THEME_STYLES } from '@/domain/themes'
import { useAppStore } from '@/app/store/appStore'
import { PulsingDot } from '@/components/ui'
import { useAppUpdater } from '@/hooks/useAppUpdater'
import {
  queryKeys,
  useEngineStatus,
  usePlatformInfo,
  useSettings,
  useWslDistros
} from '@/hooks/useDockerQueries'

export const Titlebar: React.FC = () => {
  const queryClient = useQueryClient()
  const {
    activeNav,
    resolvedTheme,
    theme,
    themeStyle,
    themeColor,
    setTheme,
    setThemeStyle,
    setThemeColor,
    setCommandPaletteOpen,
    terminalDrawerOpen,
    toggleTerminalDrawer,
    setActiveNav,
    activeHostTerminalCount,
    addToast
  } = useAppStore()
  const { data: platform } = usePlatformInfo()
  const isLinux = platform?.os === 'linux'
  const supportsWsl = platform?.supportsWsl ?? !isLinux
  const { data: engineStatus, refetch: refetchStatus } = useEngineStatus()
  const { data: settings } = useSettings()
  const sshTargets = settings?.sshTargets ?? []
  const { data: wslDistros = [], refetch: refetchDistros } = useWslDistros(supportsWsl)
  const {
    status: updateStatus,
    updateInfo,
    progress: updateProgress,
    setModalOpen: setUpdateModalOpen
  } = useAppUpdater()

  const showUpdateButton =
    Boolean(updateInfo?.available) ||
    updateStatus === 'downloading' ||
    updateStatus === 'installing'
  const updatePercent =
    updateProgress?.percent !== undefined ? Math.round(updateProgress.percent) : undefined

  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [themePopoverOpen, setThemePopoverOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [isMaximized, setIsMaximized] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const themePopoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let unlisten: (() => void) | undefined
    try {
      const appWindow = getCurrentWindow()
      void appWindow.isMaximized().then(setIsMaximized).catch(() => {})
      void appWindow
        .onResized(async () => {
          const max = await appWindow.isMaximized().catch(() => false)
          setIsMaximized(max)
        })
        .then((fn) => {
          unlisten = fn
        })
        .catch(() => {})
    } catch {
      // Running in plain browser preview outside Tauri
    }
    return () => {
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    const onClickOutside = (e: MouseEvent): void => {
      const target = e.target as Node
      if (dropdownRef.current && !dropdownRef.current.contains(target)) {
        setDropdownOpen(false)
      }
      if (themePopoverRef.current && !themePopoverRef.current.contains(target)) {
        setThemePopoverOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setDropdownOpen(false)
        setThemePopoverOpen(false)
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onClickOutside)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const handleToggleTheme = async (): Promise<void> => {
    const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark'
    setTheme(nextTheme)
    await window.harbor.updateSettings({ theme: nextTheme })
    void queryClient.invalidateQueries({ queryKey: queryKeys.settings })
  }

  const handleSelectThemeStyle = (nextStyle: ThemeStyle): void => {
    setThemeStyle(nextStyle)
    void window.harbor
      .updateSettings({ themeStyle: nextStyle })
      .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.settings }))
      .catch(() => {})
  }

  const handleSelectThemeMode = (nextMode: ThemeMode): void => {
    setTheme(nextMode)
    void window.harbor
      .updateSettings({ theme: nextMode })
      .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.settings }))
      .catch(() => {})
  }

  const handleSelectThemeColor = (nextColor: ThemeColor): void => {
    setThemeColor(nextColor)
    void window.harbor
      .updateSettings({ themeColor: nextColor })
      .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.settings }))
      .catch(() => {})
  }

  const handleSwitchEngine = async (config: DockerConnectionConfig): Promise<void> => {
    setSwitching(true)
    setDropdownOpen(false)
    try {
      const next = await window.harbor.switchEngine(config)
      await refetchStatus()
      if (next.connected) {
        addToast({
          title: 'Engine switched',
          description: `Connected to ${next.targetLabel}`,
          variant: 'success'
        })
      } else if (!next.sshPassphraseRequired) {
        addToast({
          title: 'Connection failed',
          description: next.error || 'Could not reach selected Docker Engine',
          variant: 'warning'
        })
      }
    } catch (err) {
      addToast({
        title: 'Switch error',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setSwitching(false)
    }
  }

  const isConnected = engineStatus?.connected ?? false

  return (
    <header
      data-tauri-drag-region
      className="h-10 shrink-0 flex items-center justify-between pl-3 bg-sidebar border-b border-border select-none app-drag"
    >
      {/* Left: Brand */}
      <div className="flex items-center gap-2.5 app-no-drag">
        <img src={dockyardIcon} alt="Dockyard" className="w-6 h-6 rounded-md shrink-0" />
        <span className="text-xs font-semibold tracking-wide text-primary">Dockyard</span>

        {/* Engine Switcher */}
        <div className="relative ml-2" ref={dropdownRef}>
          <button
            onClick={() => {
              setDropdownOpen((v) => !v)
              if (supportsWsl) {
                refetchDistros()
              }
            }}
            disabled={switching}
            className="h-7 flex items-center gap-1.5 px-2.5 py-0 rounded-md text-xs bg-surface hover:bg-elevated border border-border text-primary transition-colors"
            title={
              isLinux
                ? 'Switch Docker Engine (Local Socket / SSH / Custom)'
                : 'Switch Docker Engine (Windows / WSL2 / SSH)'
            }
          >
            {switching || engineStatus?.connecting ? (
              <PulsingDot size="xs" />
            ) : (
              <span
                className={`w-2 h-2 rounded-full ${
                  isConnected ? 'bg-success' : 'bg-danger'
                }`}
              />
            )}
            <span className="max-w-[180px] truncate">
              {switching ? 'Switching...' : engineStatus?.targetLabel ?? 'Connecting...'}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-secondary" />
          </button>

          {dropdownOpen && (
            <div className="absolute left-0 mt-1.5 w-72 rounded-xl bg-surface border border-border shadow-xl py-1.5 z-50">
              <div className="px-3 py-1 text-[11px] font-medium uppercase tracking-wider text-secondary">
                Docker Engine Target
              </div>

              <button
                onClick={() => handleSwitchEngine({ mode: 'auto' })}
                className="w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-elevated text-primary text-left"
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-accent" />
                  {isLinux ? 'Auto-Detect (Local Socket)' : 'Auto-Detect (Windows / WSL)'}
                </span>
                {engineStatus?.mode === 'auto' && <Check className="w-3.5 h-3.5 text-accent" />}
              </button>

              {isLinux ? (
                <button
                  onClick={() => handleSwitchEngine({ mode: 'unix' })}
                  className="w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-elevated text-primary text-left"
                >
                  <span className="flex items-center gap-2">
                    <Monitor className="w-3.5 h-3.5 text-accent" />
                    Linux Socket (/var/run/docker.sock)
                  </span>
                  {engineStatus?.mode === 'unix' && <Check className="w-3.5 h-3.5 text-accent" />}
                </button>
              ) : (
                <button
                  onClick={() => handleSwitchEngine({ mode: 'windows' })}
                  className="w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-elevated text-primary text-left"
                >
                  <span className="flex items-center gap-2">
                    <Monitor className="w-3.5 h-3.5 text-accent" />
                    Windows (docker_engine)
                  </span>
                  {engineStatus?.mode === 'windows' && <Check className="w-3.5 h-3.5 text-accent" />}
                </button>
              )}

              {supportsWsl && wslDistros.length > 0 && (
                <>
                  <div className="my-1 border-t border-border" />
                  <div className="px-3 py-1 text-[11px] font-medium uppercase tracking-wider text-secondary">
                    WSL2 Distributions
                  </div>
                  {wslDistros.map((d) => (
                    <button
                      key={d.name}
                      onClick={() => handleSwitchEngine({ mode: 'wsl', wslDistro: d.name })}
                      className="w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-elevated text-primary text-left"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <TerminalSquare className="w-3.5 h-3.5 text-accent shrink-0" />
                        <span className="truncate">{d.name}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.2 rounded ${
                            d.hasDockerSocket
                              ? 'bg-success-soft text-success'
                              : 'bg-muted-soft text-muted'
                          }`}
                        >
                          {d.state === 'Stopped'
                            ? 'stopped'
                            : d.hasDockerSocket
                              ? 'ready'
                              : 'no sock'}
                        </span>
                      </span>
                      {engineStatus?.mode === 'wsl' && engineStatus?.wslDistro === d.name && (
                        <Check className="w-3.5 h-3.5 text-accent shrink-0" />
                      )}
                    </button>
                  ))}
                </>
              )}

              {sshTargets.length > 0 && (
                <>
                  <div className="my-1 border-t border-border" />
                  <div className="px-3 py-1 text-[11px] font-medium uppercase tracking-wider text-secondary">
                    Remote SSH Targets
                  </div>
                  {sshTargets.map((t) => (
                    <button
                      key={t.id}
                      onClick={() =>
                        handleSwitchEngine({
                          mode: 'ssh',
                          sshTargetId: t.id,
                          sshHost: t.url,
                          sshAuthMethod: t.authMethod ?? 'key',
                          sshIdentityFile: t.identityFile,
                          sshRemoteSocket: t.remoteSocket
                        })
                      }
                      className="w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-elevated text-primary text-left gap-2"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Server className="w-3.5 h-3.5 text-accent shrink-0" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{t.name}</span>
                          <span className="block truncate text-[10px] font-mono text-secondary">
                            {t.url}
                          </span>
                        </span>
                      </span>
                      {engineStatus?.mode === 'ssh' && engineStatus?.sshTargetId === t.id && (
                        <Check className="w-3.5 h-3.5 text-accent shrink-0" />
                      )}
                    </button>
                  ))}
                </>
              )}

              <div className="my-1 border-t border-border" />
              <button
                onClick={() => {
                  setDropdownOpen(false)
                  setActiveNav('hosts')
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-elevated text-accent text-left font-medium"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                Manage Hosts &amp; SSH Targets...
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Center: Command Palette trigger */}
      <div className="app-no-drag hidden sm:flex items-center">
        <button
          onClick={() => setCommandPaletteOpen(true)}
          className="h-7 flex items-center gap-2 px-3 py-0 rounded-lg bg-surface/80 hover:bg-elevated border border-border text-xs text-secondary hover:text-primary transition-colors min-w-[220px] justify-between"
        >
          <span className="flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5" />
            Search containers, images...
          </span>
          <kbd className="px-1.5 py-0.5 text-[10px] leading-none font-mono rounded bg-elevated border border-border text-secondary">
            Ctrl+K
          </kbd>
        </button>
      </div>

      {/* Right: Update button + Theme toggle + Windows caption controls */}
      <div className="flex items-center h-full app-no-drag">
        {showUpdateButton && (
          <button
            type="button"
            onClick={() => setUpdateModalOpen(true)}
            className="h-6 mr-1.5 px-2 rounded-md inline-flex items-center gap-1.5 text-[11px] font-medium bg-accent-soft text-accent border border-accent/35 hover:bg-accent/20 transition-colors"
            title={
              updateInfo?.version
                ? `Dockyard v${updateInfo.version} is available — click to update`
                : 'Dockyard update available'
            }
          >
            {updateStatus === 'downloading' || updateStatus === 'installing' ? (
              <>
                <PulsingDot size="xs" />
                <span>
                  {updateStatus === 'installing'
                    ? 'Installing...'
                    : updatePercent !== undefined
                      ? `Updating ${updatePercent}%`
                      : 'Updating...'}
                </span>
              </>
            ) : (
              <>
                <ArrowUpCircle className="w-3 h-3" />
                <span>Update Available</span>
              </>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => toggleTerminalDrawer()}
          className={`relative p-1.5 mr-1 rounded-md transition-colors ${
            terminalDrawerOpen
              ? 'bg-accent-soft text-accent'
              : 'hover:bg-elevated text-secondary hover:text-primary'
          }`}
          title="Toggle Host Terminal (Ctrl+`)"
          aria-label="Toggle Host Terminal"
        >
          <TerminalSquare className="w-3.5 h-3.5" />
          {activeHostTerminalCount > 0 && (
            <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-success" />
          )}
        </button>

        <div className="relative mr-1" ref={themePopoverRef}>
          <button
            type="button"
            onClick={() => setThemePopoverOpen((v) => !v)}
            aria-expanded={themePopoverOpen}
            aria-haspopup="dialog"
            className={`p-1.5 rounded-md transition-colors ${
              themePopoverOpen
                ? 'bg-accent-soft text-accent'
                : 'hover:bg-elevated text-secondary hover:text-primary'
            }`}
            title={`Theme & Colors (${themeStyle === 'retro' ? 'Retro' : 'Aesthetic'})`}
            aria-label="Theme and color presets"
          >
            <Palette className="w-3.5 h-3.5 text-accent" />
          </button>

          {themePopoverOpen && (
            <div
              role="dialog"
              aria-label="Theme and color selector"
              className="absolute right-0 mt-1.5 w-64 rounded-xl bg-surface border border-border shadow-xl p-3 z-50 space-y-3"
            >
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-secondary mb-1.5">
                  Theme Style
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-xs">
                  {THEME_STYLES.map((opt) => {
                    const active = themeStyle === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectThemeStyle(opt.id)}
                        className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border transition-colors ${
                          active
                            ? 'bg-accent-soft border-accent/60 text-accent font-semibold'
                            : 'bg-base/60 border-border text-secondary hover:text-primary'
                        }`}
                      >
                        {opt.id === 'retro' ? (
                          <Gamepad2 className="w-3.5 h-3.5" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-secondary mb-1.5">
                  Color Mode
                </div>
                <div className="grid grid-cols-3 gap-1 text-[11px]">
                  {(['dark', 'light', 'system'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => handleSelectThemeMode(m)}
                      className={`px-2 py-1 rounded-md border capitalize transition-colors ${
                        theme === m
                          ? 'bg-accent-soft border-accent/60 text-accent font-medium'
                          : 'bg-base/60 border-border text-secondary hover:text-primary'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-secondary mb-1.5">
                  Theme Color
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {THEME_COLORS.map((preset) => {
                    const active = themeColor === preset.id
                    const swatchHex = resolvedTheme === 'light' ? preset.lightHex : preset.darkHex
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectThemeColor(preset.id)}
                        title={preset.label}
                        className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] transition-colors ${
                          active
                            ? 'bg-accent-soft border-accent/60 text-primary font-medium'
                            : 'bg-base/60 border-border text-secondary hover:text-primary'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
                          style={{ backgroundColor: swatchHex }}
                        />
                        <span className="truncate">{preset.label.split(' ')[1] ?? preset.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <button
          onClick={handleToggleTheme}
          className="p-1.5 mr-1.5 rounded-md hover:bg-elevated text-secondary hover:text-primary transition-colors"
          title={`Switch to ${resolvedTheme === 'dark' ? 'Light' : 'Dark'} mode (current: ${theme})`}
          aria-label="Toggle theme"
        >
          {resolvedTheme === 'dark' ? (
            <Sun className="w-3.5 h-3.5 text-warning" />
          ) : (
            <Moon className="w-3.5 h-3.5 text-accent" />
          )}
        </button>

        <button
          type="button"
          onClick={() => void getCurrentWindow().minimize()}
          className="h-full w-11 inline-flex items-center justify-center text-secondary hover:bg-elevated hover:text-primary transition-colors"
          title="Minimize"
          aria-label="Minimize window"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void getCurrentWindow().toggleMaximize()}
          className="h-full w-11 inline-flex items-center justify-center text-secondary hover:bg-elevated hover:text-primary transition-colors"
          title={isMaximized ? 'Restore' : 'Maximize'}
          aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
        >
          {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
        </button>
        <button
          type="button"
          onClick={() => void getCurrentWindow().close()}
          className="h-full w-11 inline-flex items-center justify-center text-secondary hover:bg-danger hover:text-white transition-colors"
          title="Close (minimize to tray)"
          aria-label="Close window"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  )
}
