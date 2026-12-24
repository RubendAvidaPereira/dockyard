import React, { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Lock,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  TerminalSquare,
  Trash2,
  XCircle
} from 'lucide-react'
import type {
  SshAuthMethod,
  SshConfigHostInfo,
  SshEngineTarget,
  SshTargetTestResult
} from '@/domain/types'
import {
  buildSshUrlFromFields,
  formatSshConfigHostDetail,
  parseSshUrlParts
} from '@/domain/sshTarget'
import { useAppStore } from '@/app/store/appStore'
import {
  queryKeys,
  useEngineStatus,
  useSettings,
  useSshConfigHosts
} from '@/hooks/useDockerQueries'
import { Badge, Button, PulsingDot } from '@/components/ui'

export const SshTargetsSection: React.FC = () => {
  const queryClient = useQueryClient()
  const { addToast, openHostTerminal, openSshPassphrasePrompt } = useAppStore()
  const { data: settings } = useSettings()
  const { data: engineStatus } = useEngineStatus()
  const {
    data: configHosts = [],
    isFetching: scanningConfig,
    refetch: refetchConfigHosts
  } = useSshConfigHosts()

  const targets = settings?.sshTargets ?? []

  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingHasSavedPassword, setEditingHasSavedPassword] = useState(false)
  const [editingHasSavedPassphrase, setEditingHasSavedPassphrase] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [hostDraft, setHostDraft] = useState('')
  const [usernameDraft, setUsernameDraft] = useState('')
  const [portDraft, setPortDraft] = useState('22')
  const [authMethodDraft, setAuthMethodDraft] = useState<SshAuthMethod>('key')
  const [passwordDraft, setPasswordDraft] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberPassword, setRememberPassword] = useState(true)
  const [passphraseDraft, setPassphraseDraft] = useState('')
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [rememberPassphrase, setRememberPassphrase] = useState(true)
  const [clearSavedPassphrase, setClearSavedPassphrase] = useState(false)
  const [identityFileDraft, setIdentityFileDraft] = useState('')
  const [remoteSocketDraft, setRemoteSocketDraft] = useState('')
  const [savingTarget, setSavingTarget] = useState(false)
  const [testingKey, setTestingKey] = useState<string | null>(null)
  const [connectingId, setConnectingId] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<{
    key: string
    result: SshTargetTestResult
  } | null>(null)

  const builtUrl = useMemo(
    () =>
      buildSshUrlFromFields({
        host: hostDraft,
        username: usernameDraft,
        port: portDraft,
        remoteSocket: remoteSocketDraft
      }),
    [hostDraft, usernameDraft, portDraft, remoteSocketDraft]
  )

  const passwordMissingForNew =
    authMethodDraft === 'password' &&
    !passwordDraft &&
    !(editingId && editingHasSavedPassword)

  const usernameMissingForPassword =
    authMethodDraft === 'password' &&
    !usernameDraft.trim() &&
    !/^ssh:\/\/[^/@]+@/i.test(hostDraft.trim())

  const canSaveForm =
    builtUrl.valid && !passwordMissingForNew && !usernameMissingForPassword

  const canTestForm =
    builtUrl.valid && !passwordMissingForNew && !usernameMissingForPassword

  const openCreateForm = (): void => {
    setEditingId(null)
    setEditingHasSavedPassword(false)
    setEditingHasSavedPassphrase(false)
    setNameDraft('')
    setHostDraft('')
    setUsernameDraft('')
    setPortDraft('22')
    setAuthMethodDraft('key')
    setPasswordDraft('')
    setShowPassword(false)
    setRememberPassword(true)
    setPassphraseDraft('')
    setShowPassphrase(false)
    setRememberPassphrase(true)
    setClearSavedPassphrase(false)
    setIdentityFileDraft('')
    setRemoteSocketDraft('')
    setTestResult(null)
    setFormOpen(true)
  }

  const openEditForm = (target: SshEngineTarget): void => {
    const parts = parseSshUrlParts(target.url)
    setEditingId(target.id)
    setEditingHasSavedPassword(Boolean(target.hasSavedPassword))
    setEditingHasSavedPassphrase(Boolean(target.hasSavedPassphrase))
    setNameDraft(target.name)
    setHostDraft(parts.host)
    setUsernameDraft(parts.username)
    setPortDraft(parts.port || '22')
    setAuthMethodDraft(target.authMethod ?? 'key')
    setPasswordDraft('')
    setShowPassword(false)
    setRememberPassword(true)
    setPassphraseDraft('')
    setShowPassphrase(false)
    setRememberPassphrase(true)
    setClearSavedPassphrase(false)
    setIdentityFileDraft(target.identityFile ?? '')
    setRemoteSocketDraft(target.remoteSocket ?? parts.remoteSocket)
    setTestResult(null)
    setFormOpen(true)
  }

  const closeForm = (): void => {
    setFormOpen(false)
    setEditingId(null)
    setPasswordDraft('')
    setPassphraseDraft('')
    setClearSavedPassphrase(false)
    setTestResult(null)
  }

  const handleHostInputChange = (val: string): void => {
    if (/^ssh:\/\//i.test(val.trim())) {
      const parts = parseSshUrlParts(val)
      if (parts.host) {
        setHostDraft(parts.host)
        if (parts.username) setUsernameDraft(parts.username)
        if (parts.port) setPortDraft(parts.port)
        if (parts.remoteSocket) setRemoteSocketDraft(parts.remoteSocket)
        if (testResult?.key === 'form') setTestResult(null)
        return
      }
    }
    setHostDraft(val)
    if (testResult?.key === 'form') setTestResult(null)
  }

  const applyConfigHost = (host: SshConfigHostInfo): void => {
    if (!nameDraft.trim()) {
      setNameDraft(host.alias)
    }
    setHostDraft(host.alias)
    setUsernameDraft('')
    setPortDraft('22')
    setAuthMethodDraft('key')
    setIdentityFileDraft('')
    setPasswordDraft('')
    setPassphraseDraft('')
    setClearSavedPassphrase(false)
    setTestResult(null)
  }

  const handleBrowseKey = async (): Promise<void> => {
    try {
      const picked = await window.harbor.pickSshKeyFile()
      if (picked) {
        setIdentityFileDraft(picked)
      }
    } catch (err) {
      addToast({
        title: 'Failed to pick key file',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const runTest = async (params: {
    key: string
    label?: string
    url: string
    authMethod: SshAuthMethod
    identityFile?: string
    remoteSocket?: string
    password?: string
    passphrase?: string
    targetId?: string
  }): Promise<void> => {
    setTestingKey(params.key)
    setTestResult(null)
    const testRequest = {
      url: params.url.trim(),
      authMethod: params.authMethod,
      identityFile:
        params.authMethod === 'key' ? params.identityFile?.trim() || undefined : undefined,
      remoteSocket: params.remoteSocket?.trim() || undefined,
      password: params.authMethod === 'password' ? params.password || undefined : undefined,
      passphrase: params.authMethod === 'key' ? params.passphrase || undefined : undefined,
      targetId: params.targetId
    }
    const handleFinalTestResult = (res: SshTargetTestResult): void => {
      setTestResult({ key: params.key, result: res })
      if (res.ok) {
        addToast({
          title: 'SSH Docker connection succeeded',
          description: res.serverVersion
            ? `Docker ${res.serverVersion}${res.os ? ` · ${res.os}` : ''}`
            : res.resolvedEndpoint,
          variant: 'success'
        })
      } else {
        addToast({
          title: 'SSH connection test failed',
          description: res.error || 'Could not reach Docker over SSH',
          variant: 'warning'
        })
      }
    }
    try {
      const res = await window.harbor.testSshTarget(testRequest)
      if (!res.ok && res.passphraseRequired) {
        setTestResult({ key: params.key, result: res })
        openSshPassphrasePrompt(
          {
            mode: 'test',
            targetId: params.targetId,
            targetLabel: params.label || params.url.trim(),
            url: params.url.trim(),
            keyPath: res.keyPath,
            testRequest: { ...testRequest, passphrase: undefined },
            error: params.passphrase ? res.error : undefined
          },
          handleFinalTestResult
        )
        return
      }
      handleFinalTestResult(res)
    } catch (err) {
      addToast({
        title: 'SSH test error',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setTestingKey(null)
    }
  }

  const handleSaveTarget = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!canSaveForm || !builtUrl.url) return

    setSavingTarget(true)
    try {
      const targetId =
        editingId ?? `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const cleanUrl = builtUrl.url
      const cleanName = nameDraft.trim() || builtUrl.displayLabel || cleanUrl

      if (authMethodDraft === 'password') {
        if (passwordDraft) {
          await window.harbor.setSshTargetPassword(targetId, passwordDraft, rememberPassword)
        }
        if (editingId && editingHasSavedPassphrase) {
          await window.harbor.clearSshTargetPassphrase(targetId)
        }
      } else {
        if (passphraseDraft) {
          await window.harbor.setSshTargetPassphrase(
            targetId,
            passphraseDraft,
            rememberPassphrase
          )
        } else if (editingId && clearSavedPassphrase) {
          await window.harbor.clearSshTargetPassphrase(targetId)
        }
        if (editingId && editingHasSavedPassword) {
          await window.harbor.clearSshTargetPassword(targetId)
        }
      }

      const nextTarget: SshEngineTarget = {
        id: targetId,
        name: cleanName,
        url: cleanUrl,
        authMethod: authMethodDraft,
        identityFile:
          authMethodDraft === 'key' ? identityFileDraft.trim() || undefined : undefined,
        remoteSocket: remoteSocketDraft.trim() || undefined
      }

      const nextList = editingId
        ? targets.map((t) => (t.id === editingId ? nextTarget : t))
        : [...targets, nextTarget]

      await window.harbor.updateSettings({ sshTargets: nextList })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hostShellProfiles })
      ])

      addToast({
        title: editingId ? 'SSH target updated' : 'SSH target saved',
        description: `${nextTarget.name} (${nextTarget.url})`,
        variant: 'success'
      })
      closeForm()
    } catch (err) {
      addToast({
        title: 'Failed to save SSH target',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setSavingTarget(false)
    }
  }

  const handleDeleteTarget = async (target: SshEngineTarget): Promise<void> => {
    try {
      const nextList = targets.filter((t) => t.id !== target.id)
      await window.harbor.updateSettings({ sshTargets: nextList })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hostShellProfiles })
      ])
      if (testResult?.key === target.id) {
        setTestResult(null)
      }
      addToast({
        title: 'SSH target removed',
        description: target.name,
        variant: 'info'
      })
    } catch (err) {
      addToast({
        title: 'Failed to remove SSH target',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleConnectTarget = async (target: SshEngineTarget): Promise<void> => {
    setConnectingId(target.id)
    try {
      const status = await window.harbor.switchEngine({
        mode: 'ssh',
        sshTargetId: target.id,
        sshHost: target.url,
        sshAuthMethod: target.authMethod ?? 'key',
        sshIdentityFile: target.identityFile,
        sshRemoteSocket: target.remoteSocket
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings })
      ])
      if (status.connected) {
        if (testResult?.key === target.id) {
          setTestResult(null)
        }
        addToast({
          title: 'Connected to remote VPS',
          description: status.targetLabel,
          variant: 'success'
        })
      } else if (!status.sshPassphraseRequired) {
        setTestResult({
          key: target.id,
          result: {
            ok: false,
            error: status.error || 'Unable to connect to remote Docker Engine',
            hint: status.hint
          }
        })
        addToast({
          title: 'SSH connection failed',
          description: status.error || 'Unable to connect to remote Docker Engine',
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
      setConnectingId(null)
    }
  }

  return (
    <div id="ssh-targets" className="rounded-xl bg-surface border border-border p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
            <Server className="w-4 h-4 text-accent" />
            Remote SSH Targets
          </h2>
          <p className="text-xs text-secondary mt-0.5">
            Connect directly to remote VPS Docker daemons with SSH Key or Username &amp; Password
            authentication — no manual <span className="font-mono">ssh -L</span> tunnels needed.
          </p>
        </div>
        {!formOpen && (
          <Button size="sm" variant="secondary" type="button" onClick={openCreateForm}>
            <Plus className="w-3.5 h-3.5" />
            Add SSH Target
          </Button>
        )}
      </div>

      {targets.length === 0 && !formOpen ? (
        <div className="p-4 rounded-xl bg-base/50 border border-dashed border-border text-xs text-secondary flex items-center justify-between gap-3 flex-wrap">
          <span>
            No remote SSH targets saved yet. Add a VPS host with username &amp; password, SSH key,
            or import from <span className="font-mono text-primary">~/.ssh/config</span>.
          </span>
          <Button size="sm" variant="primary" type="button" onClick={openCreateForm}>
            <Plus className="w-3.5 h-3.5" />
            Add VPS Target
          </Button>
        </div>
      ) : (
        targets.length > 0 && (
          <div className="space-y-2">
            {targets.map((target) => {
              const auth = target.authMethod ?? 'key'
              const isActive =
                engineStatus?.mode === 'ssh' && engineStatus?.sshTargetId === target.id
              const isActiveConnected = isActive && engineStatus?.connected
              const rowTest = testResult?.key === target.id ? testResult.result : null

              return (
                <div
                  key={target.id}
                  className={`p-3 rounded-xl border transition-colors space-y-2 ${
                    isActive
                      ? 'bg-accent-soft/40 border-accent/40'
                      : 'bg-base/50 border-border'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-primary truncate">
                          {target.name}
                        </span>
                        {isActiveConnected ? (
                          <Badge variant="success">Active</Badge>
                        ) : isActive ? (
                          <Badge variant="warning">Selected</Badge>
                        ) : null}
                        {auth === 'password' ? (
                          <Badge variant="accent">
                            <Lock className="w-2.5 h-2.5 mr-1" />
                            password
                          </Badge>
                        ) : (
                          <Badge variant="muted">
                            <KeyRound className="w-2.5 h-2.5 mr-1" />
                            key
                          </Badge>
                        )}
                        {auth === 'password' && target.hasSavedPassword === false && (
                          <Badge variant="warning">password not saved</Badge>
                        )}
                        {auth === 'key' && target.hasSavedPassphrase && (
                          <Badge variant="accent">
                            <Lock className="w-2.5 h-2.5 mr-1" />
                            passphrase saved
                          </Badge>
                        )}
                        {target.remoteSocket && target.remoteSocket !== '/var/run/docker.sock' && (
                          <Badge variant="muted" className="font-mono">
                            {target.remoteSocket}
                          </Badge>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-secondary truncate">
                        {target.url}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant={isActiveConnected ? 'ghost' : 'primary'}
                        type="button"
                        disabled={connectingId === target.id}
                        onClick={() => void handleConnectTarget(target)}
                      >
                        <Plug className="w-3.5 h-3.5" />
                        {connectingId === target.id
                          ? 'Connecting...'
                          : isActiveConnected
                            ? 'Reconnect'
                            : 'Connect'}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        type="button"
                        disabled={testingKey === target.id}
                        onClick={() =>
                          void runTest({
                            key: target.id,
                            label: target.name,
                            url: target.url,
                            authMethod: auth,
                            identityFile: target.identityFile,
                            remoteSocket: target.remoteSocket,
                            targetId: target.id
                          })
                        }
                      >
                        {testingKey === target.id ? (
                          <PulsingDot size="sm" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        {testingKey === target.id ? 'Testing...' : 'Test'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        title="Open SSH terminal to this host"
                        onClick={() => openHostTerminal(`ssh:${target.id}`)}
                      >
                        <TerminalSquare className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        title="Edit SSH target"
                        onClick={() => openEditForm(target)}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        title="Delete SSH target"
                        onClick={() => void handleDeleteTarget(target)}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-danger" />
                      </Button>
                    </div>
                  </div>

                  {rowTest && (
                    <div
                      className={`rounded-lg px-3 py-2 text-xs border flex items-start gap-2 ${
                        rowTest.ok
                          ? 'bg-success-soft/40 border-success/30 text-primary'
                          : 'bg-danger-soft border-danger/30 text-danger'
                      }`}
                    >
                      {rowTest.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                      )}
                      <div className="space-y-0.5 min-w-0">
                        {rowTest.ok ? (
                          <div>
                            Connected to Docker {rowTest.serverVersion ?? ''}
                            {rowTest.os ? ` · ${rowTest.os}` : ''}
                            {rowTest.architecture ? ` (${rowTest.architecture})` : ''}
                          </div>
                        ) : (
                          <>
                            <div className="font-mono break-all">{rowTest.error}</div>
                            {rowTest.hint && (
                              <div className="text-[11px] text-secondary">{rowTest.hint}</div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )
      )}

      {formOpen && (
        <form
          onSubmit={(e) => void handleSaveTarget(e)}
          className="p-4 rounded-xl bg-base/60 border border-border space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-primary">
              {editingId ? 'Edit SSH Target' : 'New SSH Target'}
            </span>
            <Button
              size="sm"
              variant="ghost"
              type="button"
              onClick={() => void refetchConfigHosts()}
              title="Rescan ~/.ssh/config"
            >
              {scanningConfig ? <PulsingDot size="xs" /> : <RefreshCw className="w-3 h-3" />}
              Scan ~/.ssh/config
            </Button>
          </div>

          {configHosts.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] text-secondary">
                Import from <span className="font-mono">~/.ssh/config</span>:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {configHosts.map((host) => (
                  <button
                    key={host.alias}
                    type="button"
                    onClick={() => applyConfigHost(host)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface hover:bg-elevated border border-border text-xs text-primary transition-colors"
                    title={`Use ssh://${host.alias}`}
                  >
                    <span className="font-mono font-medium">{host.alias}</span>
                    {formatSshConfigHostDetail(host) !== host.alias && (
                      <span className="text-[10px] font-mono text-secondary">
                        {formatSshConfigHostDetail(host)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-secondary mb-1">Display Name</label>
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder="e.g. Prod VPS"
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary"
              />
            </div>

            <div>
              <label className="block text-xs text-secondary mb-1">Host / IP (or paste ssh:// URL)</label>
              <input
                type="text"
                value={hostDraft}
                onChange={(e) => handleHostInputChange(e.target.value)}
                placeholder="203.0.113.10 or vps.example.com"
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
              />
            </div>

            <div>
              <label className="block text-xs text-secondary mb-1">
                Username {authMethodDraft === 'password' ? '(required)' : '(optional for ~/.ssh/config)'}
              </label>
              <input
                type="text"
                value={usernameDraft}
                onChange={(e) => {
                  setUsernameDraft(e.target.value)
                  if (testResult?.key === 'form') setTestResult(null)
                }}
                placeholder="root or deploy"
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
              />
            </div>

            <div>
              <label className="block text-xs text-secondary mb-1">SSH Port</label>
              <input
                type="text"
                value={portDraft}
                onChange={(e) => {
                  setPortDraft(e.target.value)
                  if (testResult?.key === 'form') setTestResult(null)
                }}
                placeholder="22"
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded-lg bg-surface border border-border">
            <span className="text-secondary">Target endpoint:</span>
            {builtUrl.valid ? (
              <span className="font-mono text-primary truncate">{builtUrl.url}</span>
            ) : (
              <span className="text-danger">{builtUrl.error}</span>
            )}
          </div>

          {/* Authentication Method Toggle */}
          <div className="space-y-2.5 pt-1">
            <label className="block text-xs text-secondary">Authentication</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setAuthMethodDraft('key')
                  if (testResult?.key === 'form') setTestResult(null)
                }}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                  authMethodDraft === 'key'
                    ? 'bg-accent-soft border-accent/50 text-primary'
                    : 'bg-surface border-border text-secondary hover:text-primary'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 text-accent" />
                SSH Key / Agent
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMethodDraft('password')
                  if (testResult?.key === 'form') setTestResult(null)
                }}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                  authMethodDraft === 'password'
                    ? 'bg-accent-soft border-accent/50 text-primary'
                    : 'bg-surface border-border text-secondary hover:text-primary'
                }`}
              >
                <Lock className="w-3.5 h-3.5 text-accent" />
                Username &amp; Password
              </button>
            </div>

            {authMethodDraft === 'key' ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-secondary mb-1">
                      Identity Key File (optional)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={identityFileDraft}
                        onChange={(e) => setIdentityFileDraft(e.target.value)}
                        placeholder="Uses ssh-agent / ~/.ssh/config by default"
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        type="button"
                        onClick={() => void handleBrowseKey()}
                        title="Browse SSH private key"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-secondary mb-1">
                      Remote Docker Socket (optional)
                    </label>
                    <input
                      type="text"
                      value={remoteSocketDraft}
                      onChange={(e) => setRemoteSocketDraft(e.target.value)}
                      placeholder="/var/run/docker.sock"
                      className="w-full px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs text-secondary">
                      SSH Key Passphrase (optional)
                    </label>
                    {editingId && editingHasSavedPassphrase && !clearSavedPassphrase && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearSavedPassphrase(true)
                          setPassphraseDraft('')
                        }}
                        className="text-[11px] text-danger hover:underline"
                      >
                        Clear saved passphrase
                      </button>
                    )}
                    {editingId && clearSavedPassphrase && (
                      <span className="text-[11px] text-warning">
                        Saved passphrase will be removed on update
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type={showPassphrase ? 'text' : 'password'}
                      value={passphraseDraft}
                      onChange={(e) => {
                        setPassphraseDraft(e.target.value)
                        if (e.target.value) setClearSavedPassphrase(false)
                        if (testResult?.key === 'form') setTestResult(null)
                      }}
                      placeholder={
                        editingId && editingHasSavedPassphrase && !clearSavedPassphrase
                          ? 'Leave blank to keep existing saved passphrase'
                          : 'Optional — leave blank to prompt when connecting'
                      }
                      className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      type="button"
                      onClick={() => setShowPassphrase((v) => !v)}
                      title={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                    >
                      {showPassphrase ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </Button>
                  </div>
                </div>

                {passphraseDraft.length > 0 ? (
                  <label className="inline-flex items-center gap-2 text-xs text-secondary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberPassphrase}
                      onChange={(e) => setRememberPassphrase(e.target.checked)}
                      className="accent-[var(--accent)] w-3.5 h-3.5"
                    />
                    <span>
                      Remember passphrase securely (encrypted in OS user store; uncheck for this
                      session only)
                    </span>
                  </label>
                ) : (
                  <p className="text-[11px] text-secondary">
                    If your private key is passphrase-protected and not loaded in ssh-agent, Dockyard
                    will prompt you when connecting.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-secondary mb-1">SSH Password</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={passwordDraft}
                        onChange={(e) => {
                          setPasswordDraft(e.target.value)
                          if (testResult?.key === 'form') setTestResult(null)
                        }}
                        placeholder={
                          editingId && editingHasSavedPassword
                            ? 'Leave blank to keep existing saved password'
                            : 'Enter SSH password'
                        }
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        title={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-secondary mb-1">
                      Remote Docker Socket (optional)
                    </label>
                    <input
                      type="text"
                      value={remoteSocketDraft}
                      onChange={(e) => setRemoteSocketDraft(e.target.value)}
                      placeholder="/var/run/docker.sock"
                      className="w-full px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono"
                    />
                  </div>
                </div>

                {usernameMissingForPassword && (
                  <p className="text-[11px] text-warning">
                    Enter an SSH username above for password authentication.
                  </p>
                )}

                <label className="inline-flex items-center gap-2 text-xs text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberPassword}
                    onChange={(e) => setRememberPassword(e.target.checked)}
                    className="accent-[var(--accent)] w-3.5 h-3.5"
                  />
                  <span>
                    Remember password securely (encrypted in OS user store; uncheck for this session
                    only)
                  </span>
                </label>
              </div>
            )}
          </div>

          {testResult?.key === 'form' && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border flex items-start gap-2 ${
                testResult.result.ok
                  ? 'bg-success-soft/40 border-success/30 text-primary'
                  : 'bg-danger-soft border-danger/30 text-danger'
              }`}
            >
              {testResult.result.ok ? (
                <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5 min-w-0">
                {testResult.result.ok ? (
                  <div>
                    Connected to Docker {testResult.result.serverVersion ?? ''}
                    {testResult.result.os ? ` · ${testResult.result.os}` : ''}
                    {testResult.result.architecture
                      ? ` (${testResult.result.architecture})`
                      : ''}
                  </div>
                ) : (
                  <>
                    <div className="font-mono break-all">{testResult.result.error}</div>
                    {testResult.result.hint && (
                      <div className="text-[11px] text-secondary">{testResult.result.hint}</div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button size="sm" variant="ghost" type="button" onClick={closeForm}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="secondary"
              type="button"
              disabled={!canTestForm || testingKey === 'form'}
              onClick={() => {
                if (!builtUrl.url) return
                void runTest({
                  key: 'form',
                  label: nameDraft.trim() || builtUrl.displayLabel || builtUrl.url,
                  url: builtUrl.url,
                  authMethod: authMethodDraft,
                  identityFile: identityFileDraft,
                  remoteSocket: remoteSocketDraft,
                  password: passwordDraft,
                  passphrase: passphraseDraft,
                  targetId: editingId && !clearSavedPassphrase ? editingId : undefined
                })
              }}
            >
              {testingKey === 'form' ? (
                <PulsingDot size="sm" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {testingKey === 'form' ? 'Testing...' : 'Test Connection'}
            </Button>
            <Button
              size="sm"
              variant="primary"
              type="submit"
              disabled={!canSaveForm || savingTarget}
            >
              {savingTarget ? 'Saving...' : editingId ? 'Update Target' : 'Save Target'}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
