import React, { useState } from 'react'
import { Monitor, RefreshCw, ServerCrash, Settings, TerminalSquare } from 'lucide-react'
import type { DockerEngineStatus } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { usePlatformInfo, useWslDistros } from '@/hooks/useDockerQueries'
import { Button } from '@/components/ui'

interface OfflineStateProps {
  status?: DockerEngineStatus
  onRetry: () => void
}

export const OfflineState: React.FC<OfflineStateProps> = ({ status, onRetry }) => {
  const { setActiveNav } = useAppStore()
  const { data: platform } = usePlatformInfo()
  const isLinux = platform?.os === 'linux'
  const supportsWsl = platform?.supportsWsl ?? !isLinux
  const { data: wslDistros = [] } = useWslDistros(supportsWsl)
  const [busy, setBusy] = useState(false)

  const handleQuickSwitch = async (
    mode: 'windows' | 'wsl' | 'unix',
    wslDistro?: string
  ): Promise<void> => {
    setBusy(true)
    try {
      await window.harbor.switchEngine({ mode, wslDistro })
      onRetry()
    } finally {
      setBusy(false)
    }
  }

  const handleRetry = async (): Promise<void> => {
    setBusy(true)
    try {
      const settings = await window.harbor.getSettings()
      await window.harbor.switchEngine(settings.connection)
      onRetry()
    } finally {
      setBusy(false)
    }
  }

  const isConnecting = Boolean(status?.connecting)

  return (
    <div className="flex items-center justify-center h-full p-6">
      <div className="max-w-lg w-full rounded-2xl bg-surface border border-border p-6 shadow-lg">
        <div className="flex items-center gap-3 mb-4">
          <div
            className={`p-3 rounded-xl border ${
              isConnecting
                ? 'bg-accent-soft text-accent border-accent/25'
                : 'bg-danger-soft text-danger border-danger/25'
            }`}
          >
            {isConnecting ? (
              <RefreshCw className="w-6 h-6 animate-spin" />
            ) : (
              <ServerCrash className="w-6 h-6" />
            )}
          </div>
          <div>
            <h2 className="text-base font-semibold text-primary">
              {isConnecting ? 'Connecting to Docker Engine' : 'Docker Engine Offline'}
            </h2>
            <p className="text-xs text-secondary">
              Target: <span className="font-mono">{status?.targetLabel ?? 'Auto-Detect'}</span>
            </p>
          </div>
        </div>

        {isConnecting ? (
          <p className="text-sm text-primary/90 bg-elevated/60 border border-border rounded-lg p-3 mb-4">
            {isLinux
              ? 'Starting Docker connection...'
              : 'Starting Docker connection (waking WSL2 if needed)...'}
          </p>
        ) : (
          <>
            {status?.hint && (
              <p className="text-sm text-primary/90 bg-elevated/60 border border-border rounded-lg p-3 mb-3">
                {status.hint}
              </p>
            )}

            {status?.error && (
              <div className="text-xs font-mono text-danger bg-danger-soft border border-danger/20 rounded-lg p-2.5 mb-3 break-all">
                {status.error}
              </div>
            )}

            <p className="text-xs text-secondary mb-4">
              Retrying automatically in the background...
            </p>
          </>
        )}

        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Button variant="primary" onClick={handleRetry} disabled={busy || isConnecting}>
            <RefreshCw className={`w-3.5 h-3.5 ${busy || isConnecting ? 'animate-spin' : ''}`} />
            {isConnecting ? 'Connecting...' : 'Retry Connection'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => handleQuickSwitch(isLinux ? 'unix' : 'windows')}
            disabled={busy}
          >
            <Monitor className="w-3.5 h-3.5" />
            {isLinux ? 'Try Local Socket' : 'Try Windows Pipe'}
          </Button>
          <Button variant="ghost" onClick={() => setActiveNav('settings')}>
            <Settings className="w-3.5 h-3.5" />
            Engine Settings
          </Button>
        </div>

        {supportsWsl && wslDistros.length > 0 && (
          <div className="pt-3 border-t border-border">
            <p className="text-xs text-secondary mb-2">Detected WSL2 Distributions:</p>
            <div className="flex flex-wrap gap-2">
              {wslDistros.map((d) => (
                <Button
                  key={d.name}
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => handleQuickSwitch('wsl', d.name)}
                >
                  <TerminalSquare className="w-3.5 h-3.5 text-accent" />
                  {d.name}
                  <span
                    className={`text-[10px] ${
                      d.hasDockerSocket ? 'text-success' : 'text-muted'
                    }`}
                  >
                    {d.state === 'Stopped'
                      ? '(stopped)'
                      : d.hasDockerSocket
                        ? '(ready)'
                        : '(no socket)'}
                  </span>
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
