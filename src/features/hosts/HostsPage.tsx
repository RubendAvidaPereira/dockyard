import React, { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpCircle,
  Check,
  Monitor,
  Plug,
  RefreshCw,
  Server,
  TerminalSquare
} from 'lucide-react'
import type { DockerConnectionConfig } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import {
  queryKeys,
  useEngineStatus,
  usePlatformInfo,
  useSettings,
  useSystemInfo,
  useWslDistros
} from '@/hooks/useDockerQueries'
import { useEngineUpdater } from '@/hooks/useEngineUpdater'
import { Badge, Button, PulsingDot } from '@/components/ui'
import { SshTargetsSection } from '@/features/settings/components/SshTargetsSection'

export const HostsPage: React.FC = () => {
  const queryClient = useQueryClient()
  const { addToast, openHostTerminal } = useAppStore()
  const { data: platform } = usePlatformInfo()
  const isLinux = platform?.os === 'linux'
  const supportsWsl = platform?.supportsWsl ?? !isLinux
  const { data: engineStatus, refetch: refetchEngine } = useEngineStatus()
  const { data: settings } = useSettings()
  const {
    data: wslDistros = [],
    isFetching: scanningWsl,
    refetch: refetchDistros
  } = useWslDistros(supportsWsl)

  const [customHostInput, setCustomHostInput] = useState('')
  const [switchingKey, setSwitchingKey] = useState<string | null>(null)

  useEffect(() => {
    if (settings?.connection.customHost) {
      setCustomHostInput(settings.connection.customHost)
    }
  }, [settings?.connection.customHost])

  const connected = engineStatus?.connected ?? false
  const connecting = Boolean(engineStatus?.connecting)
  const { data: systemInfo } = useSystemInfo(connected)
  const {
    status: engineUpdateStatus,
    isBusy: engineUpdateBusy,
    shouldShowBadge: engineUpdateBadge,
    targetVersion: engineTargetVersion,
    checkForEngineUpdates,
    setModalOpen: setEngineUpdateModalOpen
  } = useEngineUpdater()

  const handleSwitch = async (key: string, config: DockerConnectionConfig): Promise<void> => {
    setSwitchingKey(key)
    try {
      const next = await window.harbor.switchEngine(config)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
        refetchEngine()
      ])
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
      setSwitchingKey(null)
    }
  }

  const handleReconnect = async (): Promise<void> => {
    const cfg = settings?.connection ?? { mode: engineStatus?.mode ?? 'auto' }
    await handleSwitch('reconnect', cfg)
  }

  const localModes: Array<{
    id: 'auto' | 'windows' | 'unix'
    title: string
    desc: string
    icon: React.ReactNode
  }> = isLinux
    ? [
        {
          id: 'auto',
          title: 'Auto-Detect',
          desc: 'DOCKER_HOST, /var/run/docker.sock, or Rootless',
          icon: <RefreshCw className="w-4 h-4 text-accent" />
        },
        {
          id: 'unix',
          title: 'Linux Unix Socket',
          desc: '/var/run/docker.sock',
          icon: <Monitor className="w-4 h-4 text-accent" />
        }
      ]
    : [
        {
          id: 'auto',
          title: 'Auto-Detect',
          desc: 'Windows pipe first, then WSL2',
          icon: <RefreshCw className="w-4 h-4 text-accent" />
        },
        {
          id: 'windows',
          title: 'Windows Named Pipe',
          desc: '//./pipe/docker_engine',
          icon: <Monitor className="w-4 h-4 text-accent" />
        }
      ]

  return (
    <div className="p-6 space-y-6 dockyard-page-container-compact">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-primary">Docker Hosts</h1>
          <p className="text-xs text-secondary">
            Switch between local engines, WSL2 distributions, remote SSH VPS hosts, and custom
            endpoints.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant={connecting ? 'warning' : connected ? 'success' : 'danger'}>
            {connecting ? 'Connecting...' : connected ? 'Connected' : 'Offline'}
          </Badge>
          <Button
            size="sm"
            variant="secondary"
            disabled={switchingKey !== null}
            onClick={() => void handleReconnect()}
          >
            {switchingKey === 'reconnect' ? <PulsingDot size="sm" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Reconnect
          </Button>
        </div>
      </div>

      {/* Active Target Summary */}
      <div className="rounded-xl bg-surface border border-border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {connecting ? (
            <PulsingDot size="xs" />
          ) : (
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                connected ? 'bg-success' : 'bg-danger'
              }`}
            />
          )}
          <span className="text-secondary">Active Target:</span>
          <span className="font-semibold text-primary truncate">
            {engineStatus?.targetLabel ?? 'Connecting...'}
          </span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {connected && systemInfo?.serverVersion && (
            <span className="font-mono text-[11px] text-secondary">
              v{systemInfo.serverVersion}
            </span>
          )}
          {engineStatus?.endpoint && (
            <span className="font-mono text-[11px] text-secondary truncate">
              {engineStatus.endpoint}
            </span>
          )}
          {connected && (
            engineUpdateBusy || engineUpdateBadge ? (
              <Button
                size="sm"
                variant="primary"
                onClick={() => setEngineUpdateModalOpen(true)}
              >
                <ArrowUpCircle className="w-3.5 h-3.5" />
                {engineUpdateBusy ? 'Updating...' : `Update v${engineTargetVersion}`}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={engineUpdateStatus === 'checking'}
                onClick={() => {
                  void checkForEngineUpdates({ silent: false, refreshRepo: true })
                  setEngineUpdateModalOpen(true)
                }}
              >
                {engineUpdateStatus === 'checking' ? (
                  <PulsingDot size="xs" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                Check Engine
              </Button>
            )
          )}
        </div>
      </div>

      {/* Local Targets */}
      <div className="rounded-xl bg-surface border border-border p-5 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
            <Monitor className="w-4 h-4 text-accent" />
            Local Targets
          </h2>
          <p className="text-xs text-secondary mt-0.5">
            Connect to your local Docker Engine automatically or pick a specific local socket.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {localModes.map((opt) => {
            const active = engineStatus?.mode === opt.id
            const busy = switchingKey === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                disabled={switchingKey !== null}
                onClick={() => void handleSwitch(opt.id, { mode: opt.id })}
                className={`text-left p-3.5 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
                  active
                    ? 'bg-accent-soft/50 border-accent/50 text-primary'
                    : 'bg-base/50 border-border text-secondary hover:text-primary hover:bg-elevated/50'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <span className="mt-0.5 shrink-0">{opt.icon}</span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-primary">{opt.title}</div>
                    <div className="text-[11px] font-mono text-secondary mt-0.5 truncate">
                      {opt.desc}
                    </div>
                  </div>
                </div>
                {busy ? (
                  <PulsingDot size="sm" />
                ) : active ? (
                  <Check className="w-4 h-4 text-accent shrink-0" />
                ) : null}
              </button>
            )
          })}
        </div>
      </div>

      {/* WSL2 Distributions */}
      {supportsWsl && (
        <div className="rounded-xl bg-surface border border-border p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
                <TerminalSquare className="w-4 h-4 text-accent" />
                WSL2 Distributions
              </h2>
              <p className="text-xs text-secondary mt-0.5">
                Connect directly to Docker inside a WSL2 Linux distribution without Docker Desktop.
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={scanningWsl}
              onClick={() => void refetchDistros()}
            >
              {scanningWsl ? <PulsingDot size="sm" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Scan
            </Button>
          </div>

          {wslDistros.length === 0 ? (
            <p className="text-xs text-secondary">
              No WSL2 distributions detected. Ensure WSL2 is installed on Windows.
            </p>
          ) : (
            <div className="space-y-2">
              {wslDistros.map((d) => {
                const isActive =
                  engineStatus?.mode === 'wsl' && engineStatus?.wslDistro === d.name
                const isActiveConnected = isActive && connected
                const key = `wsl:${d.name}`
                return (
                  <div
                    key={d.name}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 flex-wrap ${
                      isActive ? 'bg-accent-soft/40 border-accent/40' : 'bg-base/50 border-border'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <TerminalSquare className="w-4 h-4 text-accent shrink-0" />
                      <span className="text-xs font-mono font-semibold text-primary truncate">
                        {d.name}
                      </span>
                      {isActiveConnected && <Badge variant="success">Active</Badge>}
                      <Badge variant={d.hasDockerSocket ? 'success' : 'muted'}>
                        {d.state === 'Stopped'
                          ? 'Stopped'
                          : d.hasDockerSocket
                            ? 'docker.sock ready'
                            : 'no docker.sock'}
                      </Badge>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant={isActiveConnected ? 'ghost' : 'primary'}
                        disabled={switchingKey !== null}
                        onClick={() =>
                          void handleSwitch(key, { mode: 'wsl', wslDistro: d.name })
                        }
                      >
                        {switchingKey === key ? (
                          <PulsingDot size="sm" />
                        ) : (
                          <Plug className="w-3.5 h-3.5" />
                        )}
                        {switchingKey === key
                          ? 'Connecting...'
                          : isActiveConnected
                            ? 'Reconnect'
                            : 'Connect'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title={`Open ${d.name} shell in Terminal`}
                        onClick={() => openHostTerminal(`wsl:${d.name}`)}
                      >
                        <TerminalSquare className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Remote SSH Targets */}
      <SshTargetsSection />

      {/* Custom Endpoint */}
      <div className="rounded-xl bg-surface border border-border p-5 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
            <Server className="w-4 h-4 text-accent" />
            Custom DOCKER_HOST Endpoint
          </h2>
          <p className="text-xs text-secondary mt-0.5">
            Connect directly to a <span className="font-mono">tcp://</span>,{' '}
            <span className="font-mono">http(s)://</span>, <span className="font-mono">unix://</span>,{' '}
            <span className="font-mono">npipe://</span>, or <span className="font-mono">ssh://</span>{' '}
            endpoint.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!customHostInput.trim()) return
            void handleSwitch('custom', {
              mode: 'custom',
              customHost: customHostInput.trim()
            })
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={customHostInput}
            onChange={(e) => setCustomHostInput(e.target.value)}
            placeholder="tcp://127.0.0.1:2375 or ssh://user@host"
            className="flex-1 px-3 py-2 text-xs rounded-lg bg-base border border-border text-primary font-mono"
          />
          <Button
            size="sm"
            variant="secondary"
            type="submit"
            disabled={!customHostInput.trim() || switchingKey !== null}
          >
            {switchingKey === 'custom' ? <PulsingDot size="sm" /> : <Plug className="w-3.5 h-3.5" />}
            {switchingKey === 'custom' ? 'Connecting...' : 'Connect'}
          </Button>
        </form>
      </div>
    </div>
  )
}
