import React, { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  ArrowUpCircle,
  Blocks,
  Box,
  ExternalLink,
  FolderTree,
  Gamepad2,
  HardDrive,
  Layers,
  LayoutDashboard,
  Network,
  Palette,
  ScrollText,
  Search,
  Server,
  Settings,
  Sparkles,
  Terminal
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import {
  queryKeys,
  useContainers,
  useEngineStatus,
  useHostShellProfiles,
  useSettings,
  useVolumes
} from '@/hooks/useDockerQueries'
import { useEngineUpdater } from '@/hooks/useEngineUpdater'
import { THEME_COLORS, THEME_STYLES } from '@/domain/themes'
import { formatBytes } from '@/utils/format'

interface PaletteAction {
  id: string
  label: string
  subtitle?: string
  icon: React.ReactNode
  onSelect: () => void
}

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setActiveNav,
    openLogs,
    openContainerDetail,
    openContainerFiles,
    openVolumeDetail,
    openHostTerminal,
    setThemeStyle,
    setThemeColor,
    addToast
  } = useAppStore()
  const queryClient = useQueryClient()
  const { data: engineStatus } = useEngineStatus()
  const { data: settings } = useSettings()
  const sshTargets = settings?.sshTargets ?? []
  const { data: containers = [] } = useContainers(engineStatus?.connected ?? false)
  const { data: volumes = [] } = useVolumes(engineStatus?.connected ?? false)
  const { data: hostProfiles = [] } = useHostShellProfiles()
  const { checkForEngineUpdates, setModalOpen: setEngineUpdateModalOpen } = useEngineUpdater()
  const [query, setQuery] = useState('')

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandPaletteOpen(!commandPaletteOpen)
      } else if (e.key === 'Escape' && commandPaletteOpen) {
        setCommandPaletteOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [commandPaletteOpen, setCommandPaletteOpen])

  useEffect(() => {
    if (commandPaletteOpen) setQuery('')
  }, [commandPaletteOpen])

  const actions = useMemo<PaletteAction[]>(() => {
    const navItems: PaletteAction[] = [
      {
        id: 'nav-dashboard',
        label: 'Go to Dashboard',
        icon: <LayoutDashboard className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('dashboard')
      },
      {
        id: 'nav-hosts',
        label: 'Go to Hosts',
        subtitle: 'Switch local, WSL2, or SSH Docker hosts',
        icon: <Server className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('hosts')
      },
      {
        id: 'nav-containers',
        label: 'Go to Containers',
        icon: <Box className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('containers')
      },
      {
        id: 'nav-stacks',
        label: 'Go to Stacks',
        icon: <Blocks className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('stacks')
      },
      {
        id: 'nav-logs',
        label: 'Go to Logs',
        subtitle: 'Live multi-container log viewer',
        icon: <ScrollText className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('logs')
      },
      {
        id: 'nav-logs-search',
        label: 'Search All Container Logs',
        subtitle: 'Deep search across running and stopped containers',
        icon: <Search className="w-4 h-4 text-accent" />,
        onSelect: () => openLogs({ mode: 'search' })
      },
      {
        id: 'nav-activity',
        label: 'Go to Live Activity',
        subtitle: 'Real-time Docker engine event stream',
        icon: <Activity className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('activity')
      },
      {
        id: 'nav-images',
        label: 'Go to Images',
        icon: <Layers className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('images')
      },
      {
        id: 'nav-volumes',
        label: 'Go to Volumes',
        icon: <HardDrive className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('volumes')
      },
      {
        id: 'nav-networks',
        label: 'Go to Networks',
        icon: <Network className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('networks')
      },
      {
        id: 'nav-terminal',
        label: 'Open Host Terminal (PC CLI)',
        subtitle: 'Windows, WSL2, or Linux shell',
        icon: <Terminal className="w-4 h-4 text-accent" />,
        onSelect: () => openHostTerminal()
      },
      {
        id: 'nav-settings',
        label: 'Go to Settings',
        icon: <Settings className="w-4 h-4 text-accent" />,
        onSelect: () => setActiveNav('settings')
      },
      {
        id: 'engine-update-check',
        label: 'Check for Docker Engine Updates',
        subtitle: engineStatus?.targetLabel ?? 'Active engine',
        icon: <ArrowUpCircle className="w-4 h-4 text-accent" />,
        onSelect: () => {
          setEngineUpdateModalOpen(true)
          void checkForEngineUpdates({ silent: false, refreshRepo: true })
        }
      },
      ...(engineStatus?.connected
        ? [
            {
              id: 'engine-update-open',
              label: 'Open Docker Engine Updater',
              subtitle: engineStatus.targetLabel,
              icon: <ArrowUpCircle className="w-4 h-4 text-success" />,
              onSelect: () => setEngineUpdateModalOpen(true)
            }
          ]
        : [])
    ]

    const hostShellItems: PaletteAction[] = hostProfiles.map((p) => ({
      id: `host-shell-${p.id}`,
      label: `Open Terminal — ${p.label}`,
      subtitle: p.subtitle ?? p.kind,
      icon: <Terminal className="w-4 h-4 text-success" />,
      onSelect: () => openHostTerminal(p.id)
    }))

    const sshEngineItems: PaletteAction[] = sshTargets.map((t) => ({
      id: `engine-ssh-${t.id}`,
      label: `Switch Engine — SSH · ${t.name}`,
      subtitle: t.url,
      icon: <Server className="w-4 h-4 text-accent" />,
      onSelect: () => {
        void window.harbor
          .switchEngine({
            mode: 'ssh',
            sshTargetId: t.id,
            sshHost: t.url,
            sshAuthMethod: t.authMethod ?? 'key',
            sshIdentityFile: t.identityFile,
            sshRemoteSocket: t.remoteSocket
          })
          .then((next) => {
            void queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus })
            if (next.connected) {
              addToast({
                title: 'Engine switched',
                description: `Connected to ${next.targetLabel}`,
                variant: 'success'
              })
            } else if (!next.sshPassphraseRequired) {
              addToast({
                title: 'Connection failed',
                description: next.error || 'Could not reach SSH Docker Engine',
                variant: 'warning'
              })
            }
          })
          .catch((err) =>
            addToast({
              title: 'Switch error',
              description: err instanceof Error ? err.message : String(err),
              variant: 'danger'
            })
          )
      }
    }))

    const containerItems: PaletteAction[] = containers.flatMap((c) => [
      {
        id: `c-logs-${c.id}`,
        label: `${c.name} — View Logs`,
        subtitle: `${c.image} · ${c.state}`,
        icon: <Box className="w-4 h-4 text-success" />,
        onSelect: () => openContainerDetail(c.id, 'logs')
      },
      {
        id: `c-files-${c.id}`,
        label: `${c.name} — Browse Files`,
        subtitle: c.image,
        icon: <FolderTree className="w-4 h-4 text-accent" />,
        onSelect: () => openContainerFiles(c.id, '/')
      },
      ...(c.state === 'running'
        ? [
            {
              id: `c-term-${c.id}`,
              label: `${c.name} — Open Terminal`,
              subtitle: c.image,
              icon: <Terminal className="w-4 h-4 text-accent" />,
              onSelect: () => openContainerDetail(c.id, 'terminal')
            },
            {
              id: `c-ext-${c.id}`,
              label: `${c.name} — External Terminal`,
              subtitle: c.image,
              icon: <ExternalLink className="w-4 h-4 text-secondary" />,
              onSelect: () => {
                void window.harbor
                  .openExternalTerminal({ target: 'container', idOrName: c.name })
                  .catch((err) =>
                    addToast({
                      title: 'Failed to open terminal',
                      description: err instanceof Error ? err.message : String(err),
                      variant: 'danger'
                    })
                  )
              }
            }
          ]
        : [])
    ])

    const volumeItems: PaletteAction[] = volumes.flatMap((v) => [
      {
        id: `v-data-${v.name}`,
        label: `${v.name} — Browse Volume Data`,
        subtitle: `${v.driver} · ${v.inUse ? 'In Use' : 'Unused'}`,
        icon: <HardDrive className="w-4 h-4 text-accent" />,
        onSelect: () => openVolumeDetail(v.name, 'data')
      },
      {
        id: `v-term-${v.name}`,
        label: `${v.name} — Open Volume Terminal`,
        subtitle: v.driver,
        icon: <Terminal className="w-4 h-4 text-accent" />,
        onSelect: () => openVolumeDetail(v.name, 'terminal')
      }
    ])

    const commandItems: PaletteAction[] = engineStatus?.connected
      ? [
          {
            id: 'cmd-prune-images',
            label: 'Prune Unused Images',
            subtitle: 'Reclaim disk space from unused images',
            icon: <Sparkles className="w-4 h-4 text-accent" />,
            onSelect: () => {
              void window.harbor
                .pruneImages()
                .then((res) => {
                  void Promise.all([
                    queryClient.invalidateQueries({ queryKey: queryKeys.images }),
                    queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage })
                  ])
                  addToast({
                    title: 'Unused images pruned',
                    description:
                      res.deletedCount === 0 && res.spaceReclaimed === 0
                        ? 'No unused images to prune'
                        : `Reclaimed ${formatBytes(res.spaceReclaimed)}`,
                    variant: 'success'
                  })
                })
                .catch((err) =>
                  addToast({
                    title: 'Prune failed',
                    description: err instanceof Error ? err.message : String(err),
                    variant: 'danger'
                  })
                )
            }
          },
          {
            id: 'cmd-prune-containers',
            label: 'Prune Stopped Containers',
            subtitle: 'Remove exited and stopped containers',
            icon: <Sparkles className="w-4 h-4 text-accent" />,
            onSelect: () => {
              void window.harbor
                .pruneContainers()
                .then((res) => {
                  void Promise.all([
                    queryClient.invalidateQueries({ queryKey: queryKeys.containers }),
                    queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage })
                  ])
                  addToast({
                    title: 'Stopped containers pruned',
                    description: `Removed ${res.deletedCount} container(s) · Reclaimed ${formatBytes(res.spaceReclaimed)}`,
                    variant: 'success'
                  })
                })
                .catch((err) =>
                  addToast({
                    title: 'Prune failed',
                    description: err instanceof Error ? err.message : String(err),
                    variant: 'danger'
                  })
                )
            }
          },
          {
            id: 'cmd-prune-volumes',
            label: 'Prune Unused Volumes',
            subtitle: 'Remove unreferenced Docker volumes',
            icon: <Sparkles className="w-4 h-4 text-accent" />,
            onSelect: () => {
              void window.harbor
                .pruneVolumes()
                .then((res) => {
                  void Promise.all([
                    queryClient.invalidateQueries({ queryKey: queryKeys.volumes }),
                    queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage })
                  ])
                  addToast({
                    title: 'Unused volumes pruned',
                    description:
                      res.deletedCount === 0
                        ? 'No unused volumes to prune'
                        : `Removed ${res.deletedCount} volume(s) · Reclaimed ${formatBytes(res.spaceReclaimed)}`,
                    variant: 'success'
                  })
                })
                .catch((err) =>
                  addToast({
                    title: 'Prune failed',
                    description: err instanceof Error ? err.message : String(err),
                    variant: 'danger'
                  })
                )
            }
          },
          {
            id: 'cmd-prune-networks',
            label: 'Prune Unused Networks',
            subtitle: 'Remove unused Docker networks',
            icon: <Sparkles className="w-4 h-4 text-accent" />,
            onSelect: () => {
              void window.harbor
                .pruneNetworks()
                .then((res) => {
                  void queryClient.invalidateQueries({ queryKey: queryKeys.networks })
                  addToast({
                    title: 'Unused networks pruned',
                    description: `Removed ${res.deletedCount} network(s)`,
                    variant: 'success'
                  })
                })
                .catch((err) =>
                  addToast({
                    title: 'Prune failed',
                    description: err instanceof Error ? err.message : String(err),
                    variant: 'danger'
                  })
                )
            }
          }
        ]
      : []

    const themeItems: PaletteAction[] = [
      ...THEME_STYLES.map((styleOpt) => ({
        id: `theme-style-${styleOpt.id}`,
        label: `Theme Style: ${styleOpt.label}`,
        subtitle: styleOpt.badge,
        icon:
          styleOpt.id === 'retro' ? (
            <Gamepad2 className="w-4 h-4 text-accent" />
          ) : (
            <Sparkles className="w-4 h-4 text-accent" />
          ),
        onSelect: () => {
          setThemeStyle(styleOpt.id)
          void window.harbor
            .updateSettings({ themeStyle: styleOpt.id })
            .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.settings }))
            .catch(() => {})
        }
      })),
      ...THEME_COLORS.map((preset) => ({
        id: `theme-color-${preset.id}`,
        label: `Theme Color: ${preset.label}`,
        subtitle: preset.isBase ? 'Pastel-Blue Base (Default)' : 'Applied to Aesthetic & Retro',
        icon: <Palette className="w-4 h-4 text-accent" />,
        onSelect: () => {
          setThemeColor(preset.id)
          void window.harbor
            .updateSettings({ themeColor: preset.id })
            .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.settings }))
            .catch(() => {})
        }
      }))
    ]

    const all = [
      ...containerItems,
      ...volumeItems,
      ...sshEngineItems,
      ...hostShellItems,
      ...commandItems,
      ...themeItems,
      ...navItems
    ]
    const q = query.trim().toLowerCase()
    if (!q) return all.slice(0, 16)
    return all
      .filter(
        (a) =>
          a.label.toLowerCase().includes(q) || (a.subtitle?.toLowerCase().includes(q) ?? false)
      )
      .slice(0, 16)
  }, [
    containers,
    volumes,
    sshTargets,
    hostProfiles,
    query,
    queryClient,
    setActiveNav,
    openLogs,
    openContainerDetail,
    openContainerFiles,
    openVolumeDetail,
    openHostTerminal,
    setThemeStyle,
    setThemeColor,
    addToast,
    engineStatus?.connected,
    engineStatus?.targetLabel,
    checkForEngineUpdates,
    setEngineUpdateModalOpen
  ])

  if (!commandPaletteOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/45 backdrop-blur-sm px-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-full max-w-lg rounded-xl bg-surface border border-border shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border">
          <Search className="w-4 h-4 text-secondary" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to view, container, volume, files, or terminal..."
            className="w-full bg-transparent text-sm text-primary placeholder:text-secondary focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-elevated border border-border text-secondary">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5">
          {actions.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-secondary">
              No matching commands, containers, or volumes.
            </div>
          ) : (
            actions.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  item.onSelect()
                  setCommandPaletteOpen(false)
                }}
                className="w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-elevated transition-colors"
              >
                <span className="flex items-center gap-3 min-w-0">
                  {item.icon}
                  <span className="text-sm text-primary truncate">{item.label}</span>
                </span>
                {item.subtitle && (
                  <span className="text-xs text-secondary font-mono truncate ml-3 max-w-[180px]">
                    {item.subtitle}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
