import React, { useEffect, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import {
  ArrowUpCircle,
  Bot,
  Check,
  Copy,
  Eye,
  EyeOff,
  Gamepad2,
  KeyRound,
  Monitor,
  Palette,
  Power,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TerminalSquare
} from 'lucide-react'
import type {
  ConnectionMode,
  SshAuthMethod,
  ThemeColor,
  ThemeMode,
  ThemeStyle
} from '@/domain/types'
import { THEME_COLORS, THEME_STYLES } from '@/domain/themes'
import { validateSshTargetUrl } from '@/domain/sshTarget'
import { useAppStore } from '@/app/store/appStore'
import { useAppUpdater } from '@/hooks/useAppUpdater'
import {
  useEngineStatus,
  useMcpStatus,
  usePlatformInfo,
  useSettings,
  useWslDistros
} from '@/hooks/useDockerQueries'
import { Badge, Button, PulsingDot } from '@/components/ui'
import { DaemonConfigSection } from '@/features/settings/components/DaemonConfigSection'
import { EngineUpdateSection } from '@/features/settings/components/EngineUpdateSection'
import { SshTargetsSection } from '@/features/settings/components/SshTargetsSection'
import { buildMcpConfigSnippet, buildMcpEndpointUrl } from '@/utils/mcpConfig'

export const Settings: React.FC = () => {
  const {
    resolvedTheme,
    setTheme,
    setThemeStyle,
    setThemeColor,
    addToast,
    settingsSectionTarget,
    clearSettingsSectionTarget
  } = useAppStore()
  const { data: platform } = usePlatformInfo()
  const isLinux = platform?.os === 'linux'
  const supportsWsl = platform?.supportsWsl ?? !isLinux
  const { data: settings, refetch: refetchSettings } = useSettings()
  const { data: engineStatus, refetch: refetchEngine } = useEngineStatus()
  const { data: mcpStatus, refetch: refetchMcpStatus } = useMcpStatus()
  const {
    data: wslDistros = [],
    refetch: refetchDistros,
    isFetching: scanningWsl
  } = useWslDistros(supportsWsl)

  const [mode, setMode] = useState<ConnectionMode>('auto')
  const [wslDistro, setWslDistro] = useState<string>('')
  const [customHost, setCustomHost] = useState<string>('')
  const [sshTargetId, setSshTargetId] = useState<string>('')
  const [sshHost, setSshHost] = useState<string>('')
  const [sshAuthMethod, setSshAuthMethod] = useState<SshAuthMethod>('key')
  const [sshPassword, setSshPassword] = useState<string>('')
  const [sshPassphrase, setSshPassphrase] = useState<string>('')
  const [sshIdentityFile, setSshIdentityFile] = useState<string>('')
  const [sshRemoteSocket, setSshRemoteSocket] = useState<string>('')
  const [themeChoice, setThemeChoice] = useState<ThemeMode>('dark')
  const [themeStyleChoice, setThemeStyleChoice] = useState<ThemeStyle>('aesthetic')
  const [themeColorChoice, setThemeColorChoice] = useState<ThemeColor>('pastel-blue')
  const [logBufferLimit, setLogBufferLimit] = useState<number>(2000)
  const [mcpEnabled, setMcpEnabled] = useState<boolean>(true)
  const [mcpPort, setMcpPort] = useState<number>(47832)
  const [mcpAuthToken, setMcpAuthToken] = useState<string>('')
  const [showMcpToken, setShowMcpToken] = useState<boolean>(false)
  const [mcpSafeMode, setMcpSafeMode] = useState<boolean>(true)
  const [mcpRedactSecrets, setMcpRedactSecrets] = useState<boolean>(true)
  const [mcpApprovalTimeoutSecs, setMcpApprovalTimeoutSecs] = useState<number>(120)
  const [redactSecretsInUi, setRedactSecretsInUi] = useState<boolean>(true)
  const [launchAtStartup, setLaunchAtStartup] = useState<boolean>(false)
  const [startMinimized, setStartMinimized] = useState<boolean>(false)
  const [minimizeToTrayOnClose, setMinimizeToTrayOnClose] = useState<boolean>(true)
  const [trayNotifications, setTrayNotifications] = useState<boolean>(true)
  const [volumeHelperImage, setVolumeHelperImage] = useState<string>('auto')
  const [autoCheckUpdates, setAutoCheckUpdates] = useState<boolean>(true)
  const [appVersion, setAppVersion] = useState<string>('dev')
  const [saving, setSaving] = useState(false)

  const {
    status: updateStatus,
    updateInfo,
    lastCheckedAt,
    checkForUpdates,
    setModalOpen: setUpdateModalOpen
  } = useAppUpdater()

  useEffect(() => {
    let active = true
    void getVersion()
      .then((v) => {
        if (active && v) setAppVersion(v)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (settings) {
      setMode(settings.connection.mode)
      setWslDistro(settings.connection.wslDistro ?? '')
      setCustomHost(settings.connection.customHost ?? '')
      setSshTargetId(settings.connection.sshTargetId ?? '')
      setSshHost(settings.connection.sshHost ?? '')
      setSshAuthMethod(settings.connection.sshAuthMethod ?? 'key')
      setSshIdentityFile(settings.connection.sshIdentityFile ?? '')
      setSshRemoteSocket(settings.connection.sshRemoteSocket ?? '')
      setThemeChoice(settings.theme)
      setThemeStyleChoice(settings.themeStyle ?? 'aesthetic')
      setThemeColorChoice(settings.themeColor ?? 'pastel-blue')
      setLogBufferLimit(settings.logBufferLimit)
      setMcpEnabled(settings.mcp?.enabled ?? true)
      setMcpPort(settings.mcp?.port ?? 47832)
      setMcpAuthToken(settings.mcp?.authToken ?? '')
      setMcpSafeMode(settings.mcp?.safeMode ?? true)
      setMcpRedactSecrets(settings.mcp?.redactSecrets ?? true)
      setMcpApprovalTimeoutSecs(settings.mcp?.approvalTimeoutSecs ?? 120)
      setRedactSecretsInUi(settings.redactSecretsInUi ?? true)
      setLaunchAtStartup(settings.launchAtStartup ?? false)
      setStartMinimized(settings.startMinimized ?? false)
      setMinimizeToTrayOnClose(settings.minimizeToTrayOnClose ?? true)
      setTrayNotifications(settings.trayNotifications ?? true)
      setVolumeHelperImage(settings.volumeHelperImage ?? 'auto')
      setAutoCheckUpdates(settings.autoCheckUpdates ?? true)
    }
  }, [settings])

  useEffect(() => {
    if (!settingsSectionTarget) return
    const el = document.getElementById(settingsSectionTarget)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    clearSettingsSectionTarget()
  }, [settingsSectionTarget, clearSettingsSectionTarget])

  const handleGenerateToken = async (): Promise<void> => {
    const token = await window.harbor.generateMcpToken()
    setMcpAuthToken(token)
    setShowMcpToken(true)
  }

  const handleCopyMcpConfig = async (): Promise<void> => {
    const url = buildMcpEndpointUrl(mcpPort)
    const snippet = buildMcpConfigSnippet(mcpPort, mcpAuthToken)
    await navigator.clipboard.writeText(snippet)
    addToast({
      title: 'MCP config copied',
      description: `Copied HTTP MCP configuration for ${url}`,
      variant: 'success'
    })
  }

  const handleCopyMcpEndpoint = async (): Promise<void> => {
    const url = buildMcpEndpointUrl(mcpPort)
    await navigator.clipboard.writeText(url)
    addToast({
      title: 'MCP endpoint copied',
      description: url,
      variant: 'success'
    })
  }

  const handleToggleStartup = async (nextEnabled: boolean, nextMinimized: boolean): Promise<void> => {
    setLaunchAtStartup(nextEnabled)
    setStartMinimized(nextMinimized)
    try {
      await window.harbor.updateSettings({
        launchAtStartup: nextEnabled,
        startMinimized: nextMinimized
      })
      await refetchSettings()
      addToast({
        title: 'Startup updated',
        description: nextEnabled
          ? 'Dockyard will start automatically when you sign in'
          : 'Automatic startup disabled',
        variant: 'success'
      })
    } catch (err) {
      addToast({
        title: 'Startup update failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleSaveAndConnect = async (): Promise<void> => {
    setSaving(true)
    try {
      const normalizedPort = Math.min(65535, Math.max(1024, Number(mcpPort) || 47832))
      const normalizedTimeout = Math.min(600, Math.max(15, Number(mcpApprovalTimeoutSecs) || 120))
      setMcpPort(normalizedPort)
      setMcpApprovalTimeoutSecs(normalizedTimeout)

      await window.harbor.updateSettings({
        theme: themeChoice,
        themeStyle: themeStyleChoice,
        themeColor: themeColorChoice,
        logBufferLimit,
        launchAtStartup,
        startMinimized,
        minimizeToTrayOnClose,
        trayNotifications,
        volumeHelperImage: volumeHelperImage.trim() || 'auto',
        autoCheckUpdates,
        redactSecretsInUi,
        mcp: {
          enabled: mcpEnabled,
          port: normalizedPort,
          authToken: mcpAuthToken.trim() || undefined,
          safeMode: mcpSafeMode,
          redactSecrets: mcpRedactSecrets,
          approvalTimeoutSecs: normalizedTimeout
        }
      })
      setTheme(themeChoice)
      setThemeStyle(themeStyleChoice)
      setThemeColor(themeColorChoice)

      const savedSshTargets = settings?.sshTargets ?? []
      const selectedSavedSsh =
        mode === 'ssh' && sshTargetId
          ? savedSshTargets.find((t) => t.id === sshTargetId)
          : undefined

      const status = await window.harbor.switchEngine({
        mode,
        wslDistro: mode === 'wsl' ? wslDistro : undefined,
        customHost: mode === 'custom' ? customHost : undefined,
        sshTargetId: mode === 'ssh' && selectedSavedSsh ? selectedSavedSsh.id : undefined,
        sshHost:
          mode === 'ssh'
            ? (selectedSavedSsh ? selectedSavedSsh.url : sshHost.trim() || undefined)
            : undefined,
        sshAuthMethod:
          mode === 'ssh'
            ? (selectedSavedSsh ? (selectedSavedSsh.authMethod ?? 'key') : sshAuthMethod)
            : undefined,
        sshIdentityFile:
          mode === 'ssh'
            ? (selectedSavedSsh
                ? selectedSavedSsh.identityFile
                : sshAuthMethod === 'key'
                  ? sshIdentityFile.trim() || undefined
                  : undefined)
            : undefined,
        sshRemoteSocket:
          mode === 'ssh'
            ? (selectedSavedSsh
                ? selectedSavedSsh.remoteSocket
                : sshRemoteSocket.trim() || undefined)
            : undefined,
        sshPassword:
          mode === 'ssh' && !selectedSavedSsh && sshAuthMethod === 'password'
            ? sshPassword || undefined
            : undefined,
        sshPassphrase:
          mode === 'ssh' && !selectedSavedSsh && sshAuthMethod === 'key'
            ? sshPassphrase || undefined
            : undefined
      })

      await Promise.all([refetchSettings(), refetchEngine(), refetchMcpStatus()])

      if (status.connected) {
        addToast({
          title: 'Settings saved',
          description: `Connected to ${status.targetLabel}`,
          variant: 'success'
        })
      } else if (!status.sshPassphraseRequired) {
        addToast({
          title: 'Settings saved, engine offline',
          description: status.error || 'Unable to reach Docker Engine',
          variant: 'warning'
        })
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="p-6 space-y-6 dockyard-page-container-compact">
      <div>
        <h1 className="text-lg font-semibold text-primary">Settings</h1>
        <p className="text-xs text-secondary">
          {isLinux
            ? 'Configure Linux Docker Engine connections, daemon.json insecure registries, pastel theme, and log preferences.'
            : 'Configure Windows or WSL2 Docker Engine connections, daemon.json insecure registries, pastel theme, and log preferences.'}
        </p>
      </div>

      {/* Docker Engine Connection */}
      <div className="rounded-xl bg-surface border border-border p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-primary">Docker Engine Connection</h2>
            <p className="text-xs text-secondary">
              Active: <span className="font-mono text-primary">{engineStatus?.targetLabel}</span>
            </p>
          </div>
          <Badge variant={engineStatus?.connected ? 'success' : 'danger'}>
            {engineStatus?.connected ? 'Connected' : 'Offline'}
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {(isLinux
            ? [
                {
                  id: 'auto',
                  title: 'Auto-Detect',
                  desc: 'DOCKER_HOST, /var/run/docker.sock, or Rootless'
                },
                {
                  id: 'unix',
                  title: 'Linux Unix Socket',
                  desc: '/var/run/docker.sock'
                },
                {
                  id: 'ssh',
                  title: 'SSH Remote Host',
                  desc: 'ssh://user@host (built-in tunnel)'
                },
                {
                  id: 'custom',
                  title: 'Custom Host',
                  desc: 'ssh://, unix://, tcp://, http://, or https://'
                }
              ]
            : [
                { id: 'auto', title: 'Auto-Detect', desc: 'Windows pipe first, then WSL2' },
                { id: 'windows', title: 'Windows Named Pipe', desc: '//./pipe/docker_engine' },
                { id: 'wsl', title: 'WSL2 Distribution', desc: 'Relay to /var/run/docker.sock' },
                {
                  id: 'ssh',
                  title: 'SSH Remote Host',
                  desc: 'ssh://user@host (built-in tunnel)'
                },
                {
                  id: 'custom',
                  title: 'Custom Host',
                  desc: 'ssh://, tcp://, npipe://, or unix://'
                }
              ]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMode(opt.id as ConnectionMode)}
              className={`text-left p-3 rounded-xl border transition-colors ${
                mode === opt.id
                  ? 'bg-accent-soft border-accent/50 text-primary'
                  : 'bg-base/50 border-border text-secondary hover:text-primary'
              }`}
            >
              <div className="font-semibold text-primary">{opt.title}</div>
              <div className="text-[11px] font-mono mt-0.5">{opt.desc}</div>
            </button>
          ))}
        </div>

        {mode === 'wsl' && (
          <div className="p-4 rounded-xl bg-base/60 border border-border space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-primary flex items-center gap-1.5">
                <TerminalSquare className="w-3.5 h-3.5 text-accent" />
                Select WSL2 Distribution
              </span>
              <Button size="sm" variant="ghost" onClick={() => refetchDistros()}>
                {scanningWsl ? <PulsingDot size="xs" /> : <RefreshCw className="w-3 h-3" />}
                Scan
              </Button>
            </div>

            {wslDistros.length === 0 ? (
              <p className="text-xs text-secondary">
                No WSL2 distributions detected. Ensure WSL is installed on Windows.
              </p>
            ) : (
              <div className="space-y-1.5">
                {wslDistros.map((d) => (
                  <label
                    key={d.name}
                    className={`flex items-center justify-between p-2.5 rounded-lg border cursor-pointer text-xs ${
                      wslDistro === d.name
                        ? 'bg-accent-soft border-accent/40 text-primary'
                        : 'bg-surface border-border text-secondary'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="wslDistro"
                        checked={wslDistro === d.name}
                        onChange={() => setWslDistro(d.name)}
                        className="accent-[var(--accent)]"
                      />
                      <span className="font-mono text-primary">{d.name}</span>
                    </span>
                    <Badge variant={d.hasDockerSocket ? 'success' : 'muted'}>
                      {d.hasDockerSocket ? 'docker.sock ready' : 'no docker.sock'}
                    </Badge>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {mode === 'ssh' && (
          <div className="p-4 rounded-xl bg-base/60 border border-border space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-primary flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-accent" />
                Select SSH Remote Target
              </span>
              <a
                href="#ssh-targets"
                onClick={(e) => {
                  e.preventDefault()
                  document.getElementById('ssh-targets')?.scrollIntoView({ behavior: 'smooth' })
                }}
                className="text-[11px] text-accent hover:underline"
              >
                Manage Saved Targets
              </a>
            </div>

            {(settings?.sshTargets?.length ?? 0) > 0 && (
              <div className="space-y-1.5">
                {(settings?.sshTargets ?? []).map((t) => (
                  <label
                    key={t.id}
                    className={`flex items-center justify-between p-2.5 rounded-lg border cursor-pointer text-xs ${
                      sshTargetId === t.id
                        ? 'bg-accent-soft border-accent/40 text-primary'
                        : 'bg-surface border-border text-secondary'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="radio"
                        name="sshTarget"
                        checked={sshTargetId === t.id}
                        onChange={() => setSshTargetId(t.id)}
                        className="accent-[var(--accent)]"
                      />
                      <span className="font-medium text-primary truncate">{t.name}</span>
                    </span>
                    <span className="font-mono text-[11px] text-secondary truncate ml-2">
                      {t.url}
                    </span>
                  </label>
                ))}

                <label
                  className={`flex items-center justify-between p-2.5 rounded-lg border cursor-pointer text-xs ${
                    !sshTargetId
                      ? 'bg-accent-soft border-accent/40 text-primary'
                      : 'bg-surface border-border text-secondary'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="sshTarget"
                      checked={!sshTargetId}
                      onChange={() => setSshTargetId('')}
                      className="accent-[var(--accent)]"
                    />
                    <span className="text-primary">Ad-hoc ssh:// URL</span>
                  </span>
                </label>
              </div>
            )}

            {(!sshTargetId || (settings?.sshTargets?.length ?? 0) === 0) && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSshAuthMethod('key')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      sshAuthMethod === 'key'
                        ? 'bg-accent-soft border-accent/50 text-primary'
                        : 'bg-surface border-border text-secondary hover:text-primary'
                    }`}
                  >
                    SSH Key / Agent
                  </button>
                  <button
                    type="button"
                    onClick={() => setSshAuthMethod('password')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      sshAuthMethod === 'password'
                        ? 'bg-accent-soft border-accent/50 text-primary'
                        : 'bg-surface border-border text-secondary hover:text-primary'
                    }`}
                  >
                    Username &amp; Password
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-secondary mb-1">SSH Host URL</label>
                    <input
                      value={sshHost}
                      onChange={(e) => setSshHost(e.target.value)}
                      placeholder="ssh://deploy@203.0.113.10:22"
                      className="w-full px-3 py-2 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                    />
                    {sshHost.trim().length > 0 && !validateSshTargetUrl(sshHost).valid && (
                      <p className="text-[11px] text-danger mt-1">
                        {validateSshTargetUrl(sshHost).error}
                      </p>
                    )}
                  </div>
                  {sshAuthMethod === 'key' ? (
                    <>
                      <div>
                        <label className="block text-xs text-secondary mb-1">
                          Identity File (optional)
                        </label>
                        <input
                          value={sshIdentityFile}
                          onChange={(e) => setSshIdentityFile(e.target.value)}
                          placeholder="~/.ssh/id_ed25519"
                          className="w-full px-3 py-2 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs text-secondary mb-1">
                          Key Passphrase (optional, session-only)
                        </label>
                        <input
                          type="password"
                          value={sshPassphrase}
                          onChange={(e) => setSshPassphrase(e.target.value)}
                          placeholder="Leave blank to prompt when connecting or use ssh-agent"
                          className="w-full px-3 py-2 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                        />
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className="block text-xs text-secondary mb-1">
                        Password (session-only; save target below to remember)
                      </label>
                      <input
                        type="password"
                        value={sshPassword}
                        onChange={(e) => setSshPassword(e.target.value)}
                        placeholder="Enter SSH password"
                        className="w-full px-3 py-2 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {mode === 'custom' && (
          <div>
            <label className="block text-xs text-secondary mb-1">Custom DOCKER_HOST</label>
            <input
              value={customHost}
              onChange={(e) => setCustomHost(e.target.value)}
              placeholder="tcp://127.0.0.1:2375 or ssh://user@host"
              className="w-full px-3 py-2 text-xs rounded-lg bg-base border border-border text-primary font-mono"
            />
          </div>
        )}
      </div>

      {/* Saved Remote SSH Targets */}
      <SshTargetsSection />

      {/* Docker Daemon Configuration (daemon.json) */}
      <DaemonConfigSection wslDistro={mode === 'wsl' && wslDistro ? wslDistro : undefined} />

      {/* Docker Engine Updates */}
      <EngineUpdateSection />

      {/* Startup */}
      <div className="rounded-xl bg-surface border border-border p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
              <Power className="w-4 h-4 text-accent" />
              Startup
            </h2>
            <p className="text-xs text-secondary">
              {isLinux
                ? 'Automatically launch Dockyard when you sign in to your desktop session.'
                : 'Automatically launch Dockyard when you sign in to Windows.'}
            </p>
          </div>
          <Badge variant={launchAtStartup ? 'success' : 'muted'}>
            {launchAtStartup ? 'Enabled' : 'Disabled'}
          </Badge>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border">
          <div>
            <div className="text-xs font-medium text-primary">Launch Dockyard at startup</div>
            <div className="text-[11px] text-secondary mt-0.5">
              {isLinux
                ? 'Creates an XDG autostart entry in ~/.config/autostart/dockyard.desktop.'
                : 'Registers Dockyard in your Windows user startup apps.'}
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary">
            <input
              type="checkbox"
              checked={launchAtStartup}
              onChange={(e) => void handleToggleStartup(e.target.checked, startMinimized)}
              className="accent-[var(--accent)] w-4 h-4"
            />
            {launchAtStartup ? 'Enabled' : 'Disabled'}
          </label>
        </div>

        <div
          className={`flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border transition-opacity ${
            launchAtStartup ? '' : 'opacity-50'
          }`}
        >
          <div>
            <div className="text-xs font-medium text-primary">Start minimized to system tray</div>
            <div className="text-[11px] text-secondary mt-0.5">
              Start Dockyard hidden in the system tray when launched at login.
            </div>
          </div>
          <label
            className={`inline-flex items-center gap-2 text-xs text-primary ${
              launchAtStartup ? 'cursor-pointer' : 'cursor-not-allowed'
            }`}
          >
            <input
              type="checkbox"
              checked={startMinimized}
              disabled={!launchAtStartup}
              onChange={(e) => void handleToggleStartup(launchAtStartup, e.target.checked)}
              className="accent-[var(--accent)] w-4 h-4"
            />
            {startMinimized ? 'On' : 'Off'}
          </label>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border">
          <div>
            <div className="text-xs font-medium text-primary">
              Keep running in system tray when window is closed
            </div>
            <div className="text-[11px] text-secondary mt-0.5">
              Closing the window hides Dockyard to the tray instead of exiting. Right-click the tray icon to quit.
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary">
            <input
              type="checkbox"
              checked={minimizeToTrayOnClose}
              onChange={(e) => setMinimizeToTrayOnClose(e.target.checked)}
              className="accent-[var(--accent)] w-4 h-4"
            />
            {minimizeToTrayOnClose ? 'On' : 'Off'}
          </label>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border">
          <div>
            <div className="text-xs font-medium text-primary">Show tray status notifications</div>
            <div className="text-[11px] text-secondary mt-0.5">
              {isLinux
                ? 'Display desktop notifications for background startup, engine switches, and stack launches.'
                : 'Display Windows toast alerts for background startup, engine switches, and stack launches.'}
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary">
            <input
              type="checkbox"
              checked={trayNotifications}
              onChange={(e) => setTrayNotifications(e.target.checked)}
              className="accent-[var(--accent)] w-4 h-4"
            />
            {trayNotifications ? 'On' : 'Off'}
          </label>
        </div>
      </div>

      {/* Appearance & Logs */}
      <div className="rounded-xl bg-surface border border-border p-5 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-primary">Appearance & Preferences</h2>
            <p className="text-xs text-secondary">
              Choose between Aesthetic and Arcade Retro themes — shared theme colors apply to both.
            </p>
          </div>
          <Badge variant="accent">
            {themeStyleChoice === 'retro' ? 'Retro' : 'Aesthetic'} ·{' '}
            {THEME_COLORS.find((c) => c.id === themeColorChoice)?.label ?? 'Pastel Blue'}
          </Badge>
        </div>

        {/* Theme Style */}
        <div>
          <label className="block text-xs text-secondary mb-2">Theme Style</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {THEME_STYLES.map((styleOpt) => {
              const active = themeStyleChoice === styleOpt.id
              const isRetro = styleOpt.id === 'retro'
              return (
                <button
                  key={styleOpt.id}
                  type="button"
                  onClick={() => {
                    setThemeStyleChoice(styleOpt.id)
                    setThemeStyle(styleOpt.id)
                    void window.harbor
                      .updateSettings({ themeStyle: styleOpt.id })
                      .then(() => refetchSettings())
                      .catch(() => {})
                  }}
                  className={`text-left p-3.5 border transition-colors ${
                    isRetro ? 'rounded-sm' : 'rounded-xl'
                  } ${
                    active
                      ? 'bg-accent-soft border-accent/60 text-primary'
                      : 'bg-base/50 border-border text-secondary hover:text-primary'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                      {isRetro ? (
                        <Gamepad2 className="w-3.5 h-3.5 text-accent" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 text-accent" />
                      )}
                      {styleOpt.label}
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-elevated border border-border text-accent">
                      {styleOpt.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-secondary leading-relaxed">{styleOpt.description}</p>
                </button>
              )
            })}
          </div>
        </div>

        {/* Color Mode */}
        <div>
          <label className="block text-xs text-secondary mb-2">Color Mode</label>
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            {[
              { id: 'dark', label: 'Dark (Slate Mist)' },
              { id: 'light', label: 'Light (Morning Mist)' },
              { id: 'system', label: 'System Default' }
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  const next = t.id as ThemeMode
                  setThemeChoice(next)
                  setTheme(next)
                  void window.harbor
                    .updateSettings({ theme: next })
                    .then(() => refetchSettings())
                    .catch(() => {})
                }}
                className={`p-2.5 rounded-lg border font-medium transition-colors flex items-center justify-center gap-1.5 ${
                  themeChoice === t.id
                    ? 'bg-accent-soft border-accent/50 text-accent'
                    : 'bg-base/50 border-border text-secondary hover:text-primary'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Shared Theme Color Presets */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <label className="text-xs text-secondary flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-accent" />
              Theme Colors (Applied to Both Aesthetic &amp; Retro)
            </label>
            <span className="text-[11px] text-muted">Pastel-Blue base surfaces preserved</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {THEME_COLORS.map((preset) => {
              const active = themeColorChoice === preset.id
              const swatchHex = resolvedTheme === 'light' ? preset.lightHex : preset.darkHex
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setThemeColorChoice(preset.id)
                    setThemeColor(preset.id)
                    void window.harbor
                      .updateSettings({ themeColor: preset.id })
                      .then(() => refetchSettings())
                      .catch(() => {})
                  }}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors ${
                    active
                      ? 'bg-accent-soft border-accent/60 text-primary font-medium'
                      : 'bg-base/50 border-border text-secondary hover:text-primary hover:bg-elevated/40'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/20"
                      style={{
                        backgroundColor: swatchHex,
                        boxShadow: active ? `0 0 8px ${swatchHex}` : undefined
                      }}
                    />
                    <span className="truncate">{preset.label}</span>
                  </span>
                  {active ? (
                    <Check className="w-3.5 h-3.5 text-accent shrink-0" />
                  ) : preset.isBase ? (
                    <span className="text-[10px] font-mono text-muted shrink-0">Base</span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <label className="block text-xs text-secondary mb-1">
            Log Viewer Buffer Limit (lines per container)
          </label>
          <input
            type="number"
            min={200}
            max={10000}
            step={200}
            value={logBufferLimit}
            onChange={(e) => setLogBufferLimit(Number(e.target.value) || 2000)}
            className="w-40 px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
          />
        </div>

        <div>
          <label className="block text-xs text-secondary mb-1">
            Volume Inspection Helper Image
          </label>
          <input
            value={volumeHelperImage}
            onChange={(e) => setVolumeHelperImage(e.target.value)}
            placeholder="auto"
            className="w-64 px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
          />
          <p className="text-[11px] text-secondary mt-1">
            Use <code className="font-mono text-primary">auto</code> to reuse local alpine/busybox or pull busybox:musl, or specify a custom image for offline environments.
          </p>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border">
          <div>
            <div className="text-xs font-medium text-primary">
              Auto-mask .env &amp; secret values in UI
            </div>
            <div className="text-[11px] text-secondary mt-0.5">
              Masks passwords, tokens, API keys, and .env values in Inspect, Stack .env, File Explorer, and Logs with click-to-reveal.
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary">
            <input
              type="checkbox"
              checked={redactSecretsInUi}
              onChange={(e) => setRedactSecretsInUi(e.target.checked)}
              className="accent-[var(--accent)] w-4 h-4"
            />
            {redactSecretsInUi ? 'Enabled' : 'Disabled'}
          </label>
        </div>
      </div>

      {/* MCP Server (AI Agent Integration) */}
      <div id="mcp-settings" className="rounded-xl bg-surface border border-border p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
              <Bot className="w-4 h-4 text-accent" />
              MCP Server (AI Agent Integration)
            </h2>
            <p className="text-xs text-secondary">
              Expose Dockyard tools over local Streamable HTTP for coding agents.
            </p>
          </div>
          <Badge variant={mcpStatus?.running ? 'success' : mcpStatus?.error ? 'danger' : 'muted'}>
            {mcpStatus?.running ? 'Listening' : mcpStatus?.error ? 'Error' : 'Stopped'}
          </Badge>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border">
          <div>
            <div className="text-xs font-medium text-primary">Enable Embedded MCP Server</div>
            <div className="text-[11px] font-mono text-secondary mt-0.5">
              http://127.0.0.1:{mcpPort}/mcp
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary">
            <input
              type="checkbox"
              checked={mcpEnabled}
              onChange={(e) => setMcpEnabled(e.target.checked)}
              className="accent-[var(--accent)] w-4 h-4"
            />
            {mcpEnabled ? 'Enabled' : 'Disabled'}
          </label>
        </div>

        {mcpStatus?.error && (
          <p className="text-xs text-danger font-mono bg-danger/10 border border-danger/30 rounded-lg px-3 py-2">
            {mcpStatus.error}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-secondary mb-1">Localhost Port</label>
            <input
              type="number"
              min={1024}
              max={65535}
              value={mcpPort}
              onChange={(e) => setMcpPort(Number(e.target.value) || 47832)}
              className="w-full px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs text-secondary mb-1">
              Bearer Auth Token (optional)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type={showMcpToken ? 'text' : 'password'}
                value={mcpAuthToken}
                onChange={(e) => setMcpAuthToken(e.target.value)}
                placeholder="Leave blank for unauthenticated localhost access"
                className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
              />
              <Button
                size="sm"
                variant="ghost"
                type="button"
                onClick={() => setShowMcpToken((v) => !v)}
                title={showMcpToken ? 'Hide token' : 'Show token'}
              >
                {showMcpToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={handleGenerateToken}>
                <KeyRound className="w-3.5 h-3.5" />
                Generate
              </Button>
            </div>
          </div>
        </div>

        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border">
            <div>
              <div className="text-xs font-medium text-primary flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-accent" />
                MCP Safe Mode (Approval Prompt for Destructive Calls)
              </div>
              <div className="text-[11px] text-secondary mt-0.5">
                Requires explicit confirmation in Dockyard before AI agents can remove containers/volumes, run exec, write/delete files, prune, or modify daemon.json.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary shrink-0">
              <input
                type="checkbox"
                checked={mcpSafeMode}
                onChange={(e) => setMcpSafeMode(e.target.checked)}
                className="accent-[var(--accent)] w-4 h-4"
              />
              {mcpSafeMode ? 'Enabled' : 'Disabled'}
            </label>
          </div>

          <div
            className={`flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border transition-opacity ${
              mcpSafeMode ? '' : 'opacity-50'
            }`}
          >
            <div>
              <div className="text-xs font-medium text-primary">
                Approval Prompt Timeout (seconds)
              </div>
              <div className="text-[11px] text-secondary mt-0.5">
                Unanswered destructive MCP calls are automatically denied after this timeout (15–600s).
              </div>
            </div>
            <input
              type="number"
              min={15}
              max={600}
              disabled={!mcpSafeMode}
              value={mcpApprovalTimeoutSecs}
              onChange={(e) => setMcpApprovalTimeoutSecs(Number(e.target.value) || 120)}
              className="w-24 px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono text-right"
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border">
            <div>
              <div className="text-xs font-medium text-primary flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-accent" />
                Redact Secrets in MCP Responses
              </div>
              <div className="text-[11px] text-secondary mt-0.5">
                Automatically masks .env variables, credentials, tokens, private keys, and URL passwords in MCP tool outputs.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary shrink-0">
              <input
                type="checkbox"
                checked={mcpRedactSecrets}
                onChange={(e) => setMcpRedactSecrets(e.target.checked)}
                className="accent-[var(--accent)] w-4 h-4"
              />
              {mcpRedactSecrets ? 'Enabled' : 'Disabled'}
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between pt-1 gap-2 flex-wrap">
          <span className="text-[11px] text-secondary">
            Save &amp; Apply to start/restart the MCP listener with updated settings.
          </span>
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="ghost" type="button" onClick={handleCopyMcpEndpoint}>
              <Copy className="w-3.5 h-3.5" />
              Copy Endpoint
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={handleCopyMcpConfig}>
              <Copy className="w-3.5 h-3.5" />
              Copy MCP Config
            </Button>
          </div>
        </div>
      </div>

      {/* Updates */}
      <div id="updates-settings" className="rounded-xl bg-surface border border-border p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
              <ArrowUpCircle className="w-4 h-4 text-accent" />
              Software Updates
            </h2>
            <p className="text-xs text-secondary">
              Current version: <span className="font-mono text-primary">v{appVersion}</span>
              {lastCheckedAt ? ` · Last checked ${new Date(lastCheckedAt).toLocaleTimeString()}` : ''}
            </p>
          </div>
          <Badge
            variant={
              updateInfo?.available
                ? 'accent'
                : updateStatus === 'error'
                  ? 'danger'
                  : updateStatus === 'up-to-date'
                    ? 'success'
                    : 'muted'
            }
          >
            {updateInfo?.available && updateInfo.version
              ? `v${updateInfo.version} available`
              : updateStatus === 'checking'
                ? 'Checking...'
                : updateStatus === 'up-to-date'
                  ? 'Up to date'
                  : updateStatus === 'error'
                    ? 'Check failed'
                    : 'Idle'}
          </Badge>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border">
          <div>
            <div className="text-xs font-medium text-primary">
              Automatically check for updates
            </div>
            <div className="text-[11px] text-secondary mt-0.5">
              Checks GitHub Releases on startup and every 30 minutes in the background.
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary">
            <input
              type="checkbox"
              checked={autoCheckUpdates}
              onChange={(e) => {
                const next = e.target.checked
                setAutoCheckUpdates(next)
                void window.harbor
                  .updateSettings({ autoCheckUpdates: next })
                  .then(() => refetchSettings())
                  .catch(() => {})
              }}
              className="accent-[var(--accent)] w-4 h-4"
            />
            {autoCheckUpdates ? 'Enabled' : 'Disabled'}
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] text-secondary">
            {updateInfo?.installMode === 'portable'
              ? 'Portable edition opens the GitHub Release page to download the latest ZIP.'
              : updateInfo?.installMode === 'manual'
                ? 'Linux/manual builds notify and link directly to the latest GitHub Release.'
                : 'Installed builds download and apply updates directly from GitHub Releases.'}
          </span>
          <div className="flex items-center gap-2">
            {updateInfo?.available && (
              <Button
                size="sm"
                variant="primary"
                type="button"
                onClick={() => setUpdateModalOpen(true)}
              >
                <ArrowUpCircle className="w-3.5 h-3.5" />
                Update Available
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              type="button"
              disabled={updateStatus === 'checking'}
              onClick={() => void checkForUpdates({ silent: false })}
            >
              {updateStatus === 'checking' ? (
                <PulsingDot size="sm" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {updateStatus === 'checking' ? 'Checking...' : 'Check for Updates'}
            </Button>
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <Button variant="primary" onClick={handleSaveAndConnect} disabled={saving}>
          {saving ? <PulsingDot size="md" /> : <Save className="w-4 h-4" />}
          {saving ? 'Applying...' : 'Save & Apply'}
        </Button>
      </div>
    </div>
  )
}
