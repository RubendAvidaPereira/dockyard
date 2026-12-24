import React, { useState } from 'react'
import {
  KeyRound,
  Monitor,
  RefreshCw,
  Server,
  ServerCrash,
  Settings,
  TerminalSquare
} from 'lucide-react'
import type { DockerConnectionConfig, DockerEngineStatus } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { usePlatformInfo, useSettings, useWslDistros } from '@/hooks/useDockerQueries'
import { Button, PulsingDot } from '@/components/ui'

interface OfflineStateProps {
  status?: DockerEngineStatus
  onRetry: () => void
}

export const OfflineState: React.FC<OfflineStateProps> = ({ status, onRetry }) => {
  const { setActiveNav, openHostTerminal, openSshPassphrasePrompt } = useAppStore()
  const { data: platform } = usePlatformInfo()
  const isLinux = platform?.os === 'linux'
  const supportsWsl = platform?.supportsWsl ?? !isLinux
  const { data: wslDistros = [] } = useWslDistros(supportsWsl)
  const { data: settings } = useSettings()
  const sshTargets = settings?.sshTargets ?? []
  const [busy, setBusy] = useState(false)

  const handleQuickSwitch = async (config: DockerConnectionConfig): Promise<void> => {
    setBusy(true)
    try {
      await window.harbor.switchEngine(config)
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

  const handleUnlockSshKey = async (): Promise<void> => {
    const currentSettings = settings ?? (await window.harbor.getSettings())
    const saved = status?.sshTargetId
      ? currentSettings.sshTargets?.find((t) => t.id === status.sshTargetId)
      : undefined
    openSshPassphrasePrompt({
      mode: 'connect',
      targetId: saved?.id ?? status?.sshTargetId,
      targetLabel:
        saved?.name ?? (status?.targetLabel ?? 'SSH Target').replace(/\s*\(Offline\)$/, ''),
      url:
        saved?.url ??
        (status?.endpoint ||
          currentSettings.connection.sshHost ||
          currentSettings.connection.customHost ||
          ''),
      keyPath: status?.sshKeyPath,
      connectionConfig: saved
        ? {
            mode: 'ssh',
            sshTargetId: saved.id,
            sshHost: saved.url,
            sshAuthMethod: saved.authMethod ?? 'key',
            sshIdentityFile: saved.identityFile,
            sshRemoteSocket: saved.remoteSocket
          }
        : { ...currentSettings.connection, sshPassphrase: undefined }
    })
  }

  const isConnecting = Boolean(status?.connecting)

  return (
    <div className="flex items-center justify-center h-full p-6">
      <div className="max-w-lg w-full rounded-2xl bg-surface border border-border p-6 shadow-lg">
        <div className="flex items-center gap-3 mb-4">
          <div
            className={`p-3 rounded-xl border ${
              isConnecting
                ? 'bg-success-soft text-success border-success/25'
                : 'bg-danger-soft text-danger border-danger/25'
            }`}
          >
            {isConnecting ? (
              <PulsingDot size="lg" label="Connecting to Docker Engine" />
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
            {status?.mode === 'ssh'
              ? 'Establishing SSH tunnel to remote Docker Engine...'
              : isLinux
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
              {status?.sshPassphraseRequired
                ? 'Waiting for SSH key passphrase to unlock this connection.'
                : 'Retrying automatically in the background...'}
            </p>
          </>
        )}

        <div className="flex flex-wrap items-center gap-2 mb-4">
          {!isConnecting && status?.sshPassphraseRequired && (
            <Button variant="primary" onClick={() => void handleUnlockSshKey()} disabled={busy}>
              <KeyRound className="w-3.5 h-3.5" />
              Unlock SSH Key
            </Button>
          )}
          <Button
            variant={!isConnecting && status?.sshPassphraseRequired ? 'secondary' : 'primary'}
            onClick={handleRetry}
            disabled={busy || isConnecting}
          >
            {busy || isConnecting ? (
              <PulsingDot size="sm" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {isConnecting ? 'Connecting...' : 'Retry Connection'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => handleQuickSwitch({ mode: isLinux ? 'unix' : 'windows' })}
            disabled={busy}
          >
            <Monitor className="w-3.5 h-3.5" />
            {isLinux ? 'Try Local Socket' : 'Try Windows Pipe'}
          </Button>
          {!isConnecting && status?.mode === 'ssh' && status?.sshTargetId && (
            <Button
              variant="secondary"
              onClick={() => openHostTerminal(`ssh:${status.sshTargetId}`)}
              disabled={busy}
            >
              <TerminalSquare className="w-3.5 h-3.5" />
              Open SSH Terminal
            </Button>
          )}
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
                  onClick={() => handleQuickSwitch({ mode: 'wsl', wslDistro: d.name })}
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

        {sshTargets.length > 0 && (
          <div className="pt-3 mt-3 border-t border-border">
            <p className="text-xs text-secondary mb-2">Saved Remote SSH Targets:</p>
            <div className="flex flex-wrap gap-2">
              {sshTargets.map((t) => (
                <Button
                  key={t.id}
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    handleQuickSwitch({
                      mode: 'ssh',
                      sshTargetId: t.id,
                      sshHost: t.url,
                      sshAuthMethod: t.authMethod ?? 'key',
                      sshIdentityFile: t.identityFile,
                      sshRemoteSocket: t.remoteSocket
                    })
                  }
                >
                  <Server className="w-3.5 h-3.5 text-accent" />
                  {t.name}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
