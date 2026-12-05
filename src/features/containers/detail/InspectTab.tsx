import React, { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  HeartPulse,
  RefreshCw,
  Search,
  Shield,
  Terminal
} from 'lucide-react'
import { MASK_BULLETS, REDACTED_VALUE, redactEnvEntry, redactJsonValue } from '@/domain/redaction'
import { queryKeys, useSettings } from '@/hooks/useDockerQueries'
import { useAppStore } from '@/app/store/appStore'
import { Badge, Button, PulsingDot } from '@/components/ui'

interface InspectTabProps {
  containerId: string
  isRunning: boolean
}

export const InspectTab: React.FC<InspectTabProps> = ({ containerId, isRunning }) => {
  const { addToast, openContainerFiles, openVolumeDetail } = useAppStore()
  const { data: settings } = useSettings()
  const maskSecrets = settings?.redactSecretsInUi ?? true
  const [search, setSearch] = useState('')
  const [revealedEnvRows, setRevealedEnvRows] = useState<Set<number>>(() => new Set())
  const [revealAllSecrets, setRevealAllSecrets] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.containerInspect(containerId),
    queryFn: () => window.harbor.inspectContainer(containerId)
  })

  const { data: mounts = [] } = useQuery({
    queryKey: queryKeys.containerMounts(containerId),
    queryFn: () => window.harbor.getContainerMounts(containerId)
  })

  const { data: health } = useQuery({
    queryKey: queryKeys.containerHealth(containerId),
    queryFn: () => window.harbor.getContainerHealth(containerId)
  })

  const {
    data: topData,
    isFetching: topLoading,
    refetch: refetchTop
  } = useQuery({
    queryKey: queryKeys.containerTop(containerId),
    queryFn: () => window.harbor.getContainerTop(containerId),
    enabled: isRunning
  })

  const envVars = useMemo(() => {
    const config = (data?.Config as { Env?: string[] } | undefined) ?? {}
    return config.Env ?? []
  }, [data])

  const parsedEnv = useMemo(
    () => envVars.map((env) => redactEnvEntry(env, MASK_BULLETS)),
    [envVars]
  )
  const maskedEnvCount = useMemo(
    () => parsedEnv.filter((item) => item.redacted).length,
    [parsedEnv]
  )

  const redactedJsonOutcome = useMemo(
    () => redactJsonValue(data ?? {}, REDACTED_VALUE),
    [data]
  )

  if (isLoading) {
    return <div className="p-6 text-xs text-secondary">Loading container inspection...</div>
  }
  const shouldMaskJson = maskSecrets && !revealAllSecrets && redactedJsonOutcome.count > 0
  const jsonText = JSON.stringify(
    shouldMaskJson ? redactedJsonOutcome.value : (data ?? {}),
    null,
    2
  )
  const filteredJson = search.trim()
    ? jsonText
        .split('\n')
        .filter((line) => line.toLowerCase().includes(search.trim().toLowerCase()))
        .join('\n')
    : jsonText

  const toggleEnvRow = (idx: number): void => {
    setRevealedEnvRows((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  return (
    <div className="p-6 space-y-5 overflow-y-auto h-full">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Environment Variables */}
        <div className="rounded-xl bg-surface border border-border p-4">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold text-primary">
                Environment Variables ({envVars.length})
              </h3>
              {maskSecrets && maskedEnvCount > 0 && !revealAllSecrets && (
                <Badge variant="accent">
                  <Shield className="w-2.5 h-2.5" />
                  {maskedEnvCount} masked
                </Badge>
              )}
            </div>
            {maskSecrets && maskedEnvCount > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setRevealAllSecrets((v) => !v)
                  setRevealedEnvRows(new Set())
                }}
              >
                {revealAllSecrets ? (
                  <>
                    <EyeOff className="w-3 h-3" />
                    Mask secrets
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" />
                    Reveal all
                  </>
                )}
              </Button>
            )}
          </div>
          <div className="max-h-52 overflow-y-auto space-y-1 font-mono text-xs">
            {parsedEnv.length === 0 ? (
              <div className="text-secondary">None</div>
            ) : (
              parsedEnv.map((item, i) => {
                const isRowRevealed = !maskSecrets || revealAllSecrets || revealedEnvRows.has(i)
                const displayLine = item.redacted && !isRowRevealed ? item.formatted : item.raw
                return (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-2 text-primary/90 break-all py-0.5 border-b border-border/40"
                  >
                    <span className="min-w-0 flex-1">{displayLine}</span>
                    {maskSecrets && item.redacted && !revealAllSecrets && (
                      <button
                        type="button"
                        onClick={() => toggleEnvRow(i)}
                        title={isRowRevealed ? 'Mask value' : 'Reveal secret value'}
                        className="p-0.5 rounded text-secondary hover:text-primary hover:bg-elevated shrink-0"
                      >
                        {isRowRevealed ? (
                          <EyeOff className="w-3 h-3" />
                        ) : (
                          <Eye className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Clickable Mounts */}
        <div className="rounded-xl bg-surface border border-border p-4">
          <h3 className="text-xs font-semibold text-primary mb-2">Mounts ({mounts.length})</h3>
          <div className="max-h-52 overflow-y-auto space-y-2 text-xs">
            {mounts.length === 0 ? (
              <div className="text-secondary font-mono">None</div>
            ) : (
              mounts.map((m, i) => (
                <div
                  key={i}
                  className="p-2.5 rounded-lg bg-base/60 border border-border/60 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Badge variant={m.type === 'volume' ? 'accent' : 'muted'}>{m.type}</Badge>
                      <Badge variant={m.rw ? 'success' : 'warning'}>{m.rw ? 'RW' : 'RO'}</Badge>
                      <span className="font-mono text-primary truncate">
                        {m.name || m.source}
                      </span>
                    </div>
                  </div>
                  <div className="font-mono text-[11px] text-secondary break-all">
                    {m.source} → {m.destination}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {m.type === 'volume' && m.name && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openVolumeDetail(m.name!, 'data')}
                        >
                          <HardDrive className="w-3 h-3" />
                          Open Volume
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openVolumeDetail(m.name!, 'terminal')}
                        >
                          <Terminal className="w-3 h-3" />
                          Volume CLI
                        </Button>
                      </>
                    )}
                    {m.type === 'bind' && m.source && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void window.harbor.revealHostPath(m.source).catch((err) => {
                            addToast({
                              title: 'Cannot open in Explorer',
                              description: err instanceof Error ? err.message : String(err),
                              variant: 'warning'
                            })
                          })
                        }
                      >
                        <FolderOpen className="w-3 h-3" />
                        Open in Explorer
                      </Button>
                    )}
                    {m.destination && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openContainerFiles(containerId, m.destination)}
                      >
                        Browse Path
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Healthcheck & Processes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-surface border border-border p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-primary flex items-center gap-1.5">
              <HeartPulse className="w-3.5 h-3.5 text-accent" />
              Healthcheck
            </h3>
            <Badge
              variant={
                health?.status === 'healthy'
                  ? 'success'
                  : health?.status === 'unhealthy'
                    ? 'danger'
                    : health?.status === 'starting'
                      ? 'warning'
                      : 'muted'
              }
            >
              {health?.status ?? 'none'}
            </Badge>
          </div>
          {!health || health.status === 'none' ? (
            <div className="text-xs text-secondary">No healthcheck configured for this container.</div>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
              <div className="text-secondary">
                Failing streak: <span className="text-primary font-mono">{health.failingStreak}</span>
              </div>
              {health.log.slice(-5).reverse().map((entry, idx) => (
                <div key={idx} className="p-2 rounded bg-base border border-border/50 font-mono text-[11px]">
                  <div className="flex justify-between text-secondary mb-0.5">
                    <span>exit {entry.exitCode}</span>
                    <span>{entry.end ? new Date(entry.end).toLocaleTimeString() : ''}</span>
                  </div>
                  <div className="text-primary/90 break-all">{entry.output.trim() || '(no output)'}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl bg-surface border border-border p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-primary flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-accent" />
              Running Processes (top)
            </h3>
            {isRunning && (
              <Button size="sm" variant="ghost" onClick={() => void refetchTop()}>
                {topLoading ? <PulsingDot size="xs" /> : <RefreshCw className="w-3 h-3" />}
              </Button>
            )}
          </div>
          {!isRunning ? (
            <div className="text-xs text-secondary">Start container to inspect processes.</div>
          ) : !topData || topData.processes.length === 0 ? (
            <div className="text-xs text-secondary">No process data available.</div>
          ) : (
            <div className="max-h-40 overflow-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="text-secondary border-b border-border">
                  <tr>
                    {topData.titles.map((t, i) => (
                      <th key={i} className="py-1 pr-3 font-medium">
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40 text-primary">
                  {topData.processes.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="py-1 pr-3 whitespace-nowrap">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Raw JSON */}
      <div className="rounded-xl bg-surface border border-border overflow-hidden">
        <div className="px-4 py-2.5 bg-sidebar/60 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter JSON lines..."
                className="pl-8 pr-3 py-1 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none w-56"
              />
            </div>
            {shouldMaskJson && (
              <Badge variant="accent">
                <Shield className="w-2.5 h-2.5" />
                Secrets masked
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {maskSecrets && redactedJsonOutcome.count > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRevealAllSecrets((v) => !v)}
              >
                {revealAllSecrets ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    Mask secrets
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    Reveal
                  </>
                )}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await navigator.clipboard.writeText(jsonText)
                addToast({
                  title: shouldMaskJson ? 'Redacted JSON copied' : 'Inspect JSON copied',
                  variant: 'success'
                })
              }}
            >
              <Copy className="w-3.5 h-3.5" />
              Copy JSON
            </Button>
          </div>
        </div>
        <pre className="p-4 text-xs font-mono text-primary/90 overflow-x-auto max-h-[420px]">
          {filteredJson}
        </pre>
      </div>
    </div>
  )
}
