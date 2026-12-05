import React, { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  FileJson,
  Plus,
  RefreshCw,
  RotateCw,
  Save,
  Sparkles,
  X
} from 'lucide-react'
import {
  getInsecureRegistriesFromJson,
  normalizeInsecureRegistry,
  setInsecureRegistriesInJson,
  validateDaemonConfigJson
} from '@/domain/daemonConfig'
import { useAppStore } from '@/app/store/appStore'
import { queryKeys, useDaemonConfig } from '@/hooks/useDockerQueries'
import { Badge, Button, PulsingDot } from '@/components/ui'

interface DaemonConfigSectionProps {
  wslDistro?: string
}

export const DaemonConfigSection: React.FC<DaemonConfigSectionProps> = ({ wslDistro }) => {
  const queryClient = useQueryClient()
  const { addToast } = useAppStore()
  const {
    data: daemonConfig,
    isLoading,
    isFetching,
    refetch
  } = useDaemonConfig(wslDistro)

  const [draft, setDraft] = useState<string>('{}')
  const [loadedBaseline, setLoadedBaseline] = useState<string>('{}')
  const [registryInput, setRegistryInput] = useState<string>('')
  const [registryError, setRegistryError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionWarning, setActionWarning] = useState<string | null>(null)

  useEffect(() => {
    if (daemonConfig) {
      const initial = daemonConfig.content || '{}'
      setDraft(initial)
      setLoadedBaseline(initial)
      setActionError(null)
      setActionWarning(null)
      setRegistryError(null)
    }
  }, [daemonConfig])

  const validation = useMemo(() => validateDaemonConfigJson(draft), [draft])
  const configuredRegistries = useMemo(() => getInsecureRegistriesFromJson(draft), [draft])
  const activeRegistries = daemonConfig?.activeInsecureRegistries ?? []
  const activeSet = useMemo(() => new Set(activeRegistries), [activeRegistries])

  const isDirty = draft.trim() !== loadedBaseline.trim()
  const editable = daemonConfig?.editable ?? false
  const canRestart = daemonConfig?.canRestart ?? false

  const handleAddRegistry = (): void => {
    if (!editable) return
    const normalized = normalizeInsecureRegistry(registryInput)
    if (normalized.error) {
      setRegistryError(normalized.error)
      return
    }

    if (configuredRegistries.includes(normalized.value)) {
      setRegistryError(`"${normalized.value}" is already in insecure-registries.`)
      return
    }

    const updated = setInsecureRegistriesInJson(draft, [...configuredRegistries, normalized.value])
    if (updated.error) {
      setRegistryError(updated.error)
      return
    }

    setDraft(updated.content)
    setRegistryInput('')
    setRegistryError(null)
    if (normalized.strippedProtocol) {
      addToast({
        title: 'Protocol stripped',
        description: `Docker expects host[:port] without http(s):// — added "${normalized.value}".`,
        variant: 'info'
      })
    }
  }

  const handleRemoveRegistry = (target: string): void => {
    if (!editable) return
    const next = configuredRegistries.filter((r) => r !== target)
    const updated = setInsecureRegistriesInJson(draft, next)
    if (updated.error) {
      setActionError(updated.error)
      return
    }
    setDraft(updated.content)
  }

  const handleFormatJson = (): void => {
    if (!validation.valid || !validation.formatted) return
    setDraft(validation.formatted.trimEnd())
  }

  const handleReset = (): void => {
    setDraft(loadedBaseline)
    setRegistryError(null)
    setActionError(null)
    setActionWarning(null)
  }

  const handleSave = async (restartAfterSave: boolean): Promise<void> => {
    if (!validation.valid) return
    setSaving(true)
    setActionError(null)
    setActionWarning(null)

    try {
      const result = await window.harbor.saveDaemonConfig({
        content: draft,
        restart: restartAfterSave,
        wslDistro
      })

      if (!result.saved) {
        const msg = result.error || 'Failed to save daemon.json.'
        setActionError(msg)
        addToast({
          title: 'Failed to save daemon.json',
          description: msg,
          variant: 'danger'
        })
        return
      }

      if (result.error) {
        setActionError(result.error)
      }
      if (result.warning) {
        setActionWarning(result.warning)
      }

      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus }),
        queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo })
      ])

      if (restartAfterSave && result.restarted) {
        addToast({
          title: 'daemon.json saved & Docker restarted',
          description: result.reconnected
            ? `Reconnected (${result.restartMethod ?? 'ok'}).`
            : 'Docker restarted; waiting for reconnection.',
          variant: result.reconnected ? 'success' : 'warning'
        })
      } else if (restartAfterSave && result.error) {
        addToast({
          title: 'daemon.json saved, restart failed',
          description: result.error,
          variant: 'warning'
        })
      } else {
        addToast({
          title: 'daemon.json saved',
          description: result.warning || `Saved to ${result.filePath}`,
          variant: 'success'
        })
      }
    } finally {
      setSaving(false)
    }
  }

  const handleRestartOnly = async (): Promise<void> => {
    setRestarting(true)
    setActionError(null)
    setActionWarning(null)
    try {
      const result = await window.harbor.restartDaemon(wslDistro)
      if (result.error) {
        setActionError(result.error)
        addToast({
          title: 'Docker restart failed',
          description: result.error,
          variant: 'danger'
        })
        return
      }
      if (result.warning) {
        setActionWarning(result.warning)
      }

      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus }),
        queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo })
      ])

      if (result.restarted) {
        addToast({
          title: 'Docker daemon restarted',
          description: result.reconnected
            ? `Reconnected (${result.restartMethod ?? 'ok'}).`
            : 'Restarted; waiting for reconnection.',
          variant: result.reconnected ? 'success' : 'warning'
        })
      }
    } finally {
      setRestarting(false)
    }
  }

  const statusBadge = (): React.ReactNode => {
    if (!daemonConfig || isLoading) {
      return <Badge variant="muted">Loading...</Badge>
    }
    if (daemonConfig.targetKind === 'remote') {
      return <Badge variant="warning">Remote (Read-Only)</Badge>
    }
    if (daemonConfig.targetKind === 'none' || !daemonConfig.editable) {
      return <Badge variant="muted">Unavailable</Badge>
    }
    if (daemonConfig.exists) {
      return <Badge variant="success">Exists</Badge>
    }
    return <Badge variant="accent">Not created yet</Badge>
  }

  return (
    <div className="rounded-xl bg-surface border border-border p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
            <FileJson className="w-4 h-4 text-accent shrink-0" />
            Docker Engine (daemon.json)
          </h2>
          <p className="text-xs text-secondary mt-0.5 truncate">
            {daemonConfig ? (
              <>
                <span>{daemonConfig.targetLabel}</span>
                {daemonConfig.filePath && (
                  <>
                    {' · '}
                    <span className="font-mono text-primary">{daemonConfig.filePath}</span>
                  </>
                )}
              </>
            ) : (
              'Detecting Docker daemon configuration path...'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {statusBadge()}
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching || saving || restarting}
            title="Reload daemon.json from disk"
          >
            {isFetching ? <PulsingDot size="sm" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Reload
          </Button>
        </div>
      </div>

      {(daemonConfig?.error || daemonConfig?.parseError) && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            {daemonConfig.error && <div>{daemonConfig.error}</div>}
            {daemonConfig.parseError && (
              <div>Existing file has invalid JSON: {daemonConfig.parseError}</div>
            )}
          </div>
        </div>
      )}

      {/* Insecure Registries Quick Manager */}
      <div className="p-4 rounded-xl bg-base/60 border border-border space-y-3">
        <div>
          <div className="text-xs font-medium text-primary">Insecure Registries</div>
          <div className="text-[11px] text-secondary mt-0.5">
            Add private HTTP registries or self-signed registry hosts (e.g.{' '}
            <span className="font-mono">myregistry.local:5000</span> or{' '}
            <span className="font-mono">10.0.0.0/8</span>).
          </div>
        </div>

        {editable && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={registryInput}
                onChange={(e) => {
                  setRegistryInput(e.target.value)
                  if (registryError) setRegistryError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleAddRegistry()
                  }
                }}
                disabled={!validation.valid || saving || restarting}
                placeholder="e.g. 192.168.1.50:5000 or registry.internal:5000"
                className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary font-mono disabled:opacity-50"
              />
              <Button
                size="sm"
                variant="secondary"
                type="button"
                onClick={handleAddRegistry}
                disabled={!validation.valid || !registryInput.trim() || saving || restarting}
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </Button>
            </div>
            {registryError && <p className="text-[11px] text-danger">{registryError}</p>}
            {!validation.valid && (
              <p className="text-[11px] text-warning">
                Fix the JSON syntax below before using the quick-add input.
              </p>
            )}
          </div>
        )}

        {configuredRegistries.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {configuredRegistries.map((reg) => {
              const isActive = activeSet.has(reg)
              return (
                <span
                  key={reg}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface border border-border text-xs font-mono text-primary"
                >
                  <span>{reg}</span>
                  {isActive ? (
                    <span
                      className="inline-flex items-center gap-0.5 text-[10px] font-sans text-success"
                      title="Active in running Docker daemon"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Active
                    </span>
                  ) : (
                    <span
                      className="text-[10px] font-sans text-warning"
                      title="Save and restart Docker to activate"
                    >
                      Pending restart
                    </span>
                  )}
                  {editable && (
                    <button
                      type="button"
                      onClick={() => handleRemoveRegistry(reg)}
                      className="p-0.5 rounded text-secondary hover:text-danger transition-colors"
                      aria-label={`Remove ${reg}`}
                      title={`Remove ${reg}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              )
            })}
          </div>
        ) : activeRegistries.length > 0 ? (
          <div className="space-y-1.5">
            <div className="text-[11px] text-secondary">Active in running daemon:</div>
            <div className="flex flex-wrap gap-2">
              {activeRegistries.map((reg) => (
                <span
                  key={reg}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface border border-border text-xs font-mono text-primary"
                >
                  <span>{reg}</span>
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-sans text-success">
                    <CheckCircle2 className="w-3 h-3" />
                    Active
                  </span>
                </span>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-[11px] text-secondary">No insecure registries configured.</p>
        )}
      </div>

      {/* Raw daemon.json editor */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-primary">daemon.json</label>
          <div className="flex items-center gap-1.5">
            {editable && isDirty && (
              <Button size="sm" variant="ghost" type="button" onClick={handleReset}>
                Reset
              </Button>
            )}
            {editable && (
              <Button
                size="sm"
                variant="ghost"
                type="button"
                onClick={handleFormatJson}
                disabled={!validation.valid}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Format JSON
              </Button>
            )}
          </div>
        </div>

        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={9}
          spellCheck={false}
          readOnly={!editable}
          className="w-full px-3 py-2 text-xs rounded-lg bg-base border border-border text-primary font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-accent/40 read-only:opacity-70"
        />

        {!validation.valid && (
          <p className="text-xs text-danger font-mono">{validation.error}</p>
        )}
      </div>

      {actionError && (
        <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
          {actionError}
        </div>
      )}

      {actionWarning && (
        <div className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">
          {actionWarning}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <p className="text-[11px] text-secondary">
          Changes to <span className="font-mono">insecure-registries</span> require restarting the
          Docker daemon.
          {daemonConfig?.restartHint ? ` ${daemonConfig.restartHint}` : ''}
        </p>

        {editable && (
          <div className="flex items-center gap-2 shrink-0">
            {canRestart && daemonConfig?.exists && !isDirty && (
              <Button
                size="sm"
                variant="secondary"
                type="button"
                onClick={() => void handleRestartOnly()}
                disabled={saving || restarting}
              >
                {restarting ? <PulsingDot size="sm" /> : <RotateCw className="w-3.5 h-3.5" />}
                {restarting ? 'Restarting...' : 'Restart Docker'}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              type="button"
              onClick={() => void handleSave(false)}
              disabled={!validation.valid || saving || restarting || (!isDirty && Boolean(daemonConfig?.exists))}
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : daemonConfig?.exists ? 'Save Only' : 'Create File'}
            </Button>
            {canRestart && (
              <Button
                size="sm"
                variant="primary"
                type="button"
                onClick={() => void handleSave(true)}
                disabled={!validation.valid || saving || restarting}
              >
                {saving ? <PulsingDot size="sm" /> : <RotateCw className="w-3.5 h-3.5" />}
                {saving ? 'Applying...' : 'Save & Restart Docker'}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
