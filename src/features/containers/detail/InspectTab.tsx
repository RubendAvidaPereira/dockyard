import React, { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  Copy,
  FolderOpen,
  HardDrive,
  HeartPulse,
  RefreshCw,
  Search,
  Terminal
} from 'lucide-react'
import { queryKeys } from '@/hooks/useDockerQueries'
import { useAppStore } from '@/app/store/appStore'
import { Badge, Button } from '@/components/ui'

interface InspectTabProps {
  containerId: string
  isRunning: boolean
}

export const InspectTab: React.FC<InspectTabProps> = ({ containerId, isRunning }) => {
  const { addToast, openContainerFiles, openVolumeDetail } = useAppStore()
  const [search, setSearch] = useState('')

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

  if (isLoading) {
    return <div className="p-6 text-xs text-secondary">Loading container inspection...</div>
  }

  const config = (data?.Config as { Env?: string[] } | undefined) ?? {}
  const envVars = config.Env ?? []

  const jsonText = JSON.stringify(data ?? {}, null, 2)
  const filteredJson = search.trim()
    ? jsonText
        .split('\n')
        .filter((line) => line.toLowerCase().includes(search.trim().toLowerCase()))
        .join('\n')
    : jsonText

  return (
    <div className="p-6 space-y-5 overflow-y-auto h-full">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Environment Variables */}
        <div className="rounded-xl bg-surface border border-border p-4">
          <h3 className="text-xs font-semibold text-primary mb-2">
            Environment Variables ({envVars.length})
          </h3>
          <div className="max-h-52 overflow-y-auto space-y-1 font-mono text-xs">
            {envVars.length === 0 ? (
              <div className="text-secondary">None</div>
            ) : (
              envVars.map((env, i) => (
                <div key={i} className="text-primary/90 break-all py-0.5 border-b border-border/40">
                  {env}
                </div>
              ))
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
                <RefreshCw className={`w-3 h-3 ${topLoading ? 'animate-spin' : ''}`} />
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
        <div className="px-4 py-2.5 bg-sidebar/60 border-b border-border flex items-center justify-between gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter JSON lines..."
              className="pl-8 pr-3 py-1 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none w-56"
            />
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await navigator.clipboard.writeText(jsonText)
              addToast({ title: 'Inspect JSON copied', variant: 'success' })
            }}
          >
            <Copy className="w-3.5 h-3.5" />
            Copy JSON
          </Button>
        </div>
        <pre className="p-4 text-xs font-mono text-primary/90 overflow-x-auto max-h-[420px]">
          {filteredJson}
        </pre>
      </div>
    </div>
  )
}
