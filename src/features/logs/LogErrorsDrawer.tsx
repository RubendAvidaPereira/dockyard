import React, { useMemo, useState } from 'react'
import { AlertTriangle, Bookmark, Loader2, RefreshCw, Search, X } from 'lucide-react'
import type { LogEntry, LogSummaryResponse } from '@/domain/types'
import { Button } from '@/components/ui'
import { formatRelativeTime } from '@/utils/format'
import { getContainerColor } from './logColors'

interface LogErrorsDrawerProps {
  summary: LogSummaryResponse | null
  loading: boolean
  selectedCount: number
  onRefresh: () => void
  onFilterSignature: (signature: string) => void
  pinnedEntries: LogEntry[]
  onUnpin: (entry: LogEntry) => void
  onClose: () => void
}

export const LogErrorsDrawer: React.FC<LogErrorsDrawerProps> = ({
  summary,
  loading,
  selectedCount,
  onRefresh,
  onFilterSignature,
  pinnedEntries,
  onUnpin,
  onClose
}) => {
  const [tab, setTab] = useState<'errors' | 'pinned'>('errors')
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warn'>('all')

  const errorGroupCount = useMemo(
    () => (summary?.errorGroups ?? []).filter((g) => g.level === 'error').length,
    [summary]
  )
  const warnGroupCount = useMemo(
    () => (summary?.errorGroups ?? []).filter((g) => g.level === 'warn').length,
    [summary]
  )
  const visibleGroups = useMemo(() => {
    const groups = summary?.errorGroups ?? []
    if (severityFilter === 'all') return groups
    return groups.filter((g) => g.level === severityFilter)
  }, [summary, severityFilter])

  const totalErrors = summary?.totals.levels.error ?? 0
  const totalWarns = summary?.totals.levels.warn ?? 0

  return (
    <aside className="w-80 shrink-0 border-l border-border bg-sidebar/60 flex flex-col min-h-0">
      <div className="px-3 py-2.5 border-b border-border flex items-center justify-between gap-2">
        <div className="flex rounded-lg bg-base border border-border p-0.5 text-xs">
          <button
            onClick={() => setTab('errors')}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md ${
              tab === 'errors'
                ? 'bg-accent-soft text-accent font-medium'
                : 'text-secondary hover:text-primary'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            Errors ({summary?.errorGroups.length ?? 0})
          </button>
          <button
            onClick={() => setTab('pinned')}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md ${
              tab === 'pinned'
                ? 'bg-accent-soft text-accent font-medium'
                : 'text-secondary hover:text-primary'
            }`}
          >
            <Bookmark className="w-3 h-3" />
            Pinned ({pinnedEntries.length})
          </button>
        </div>

        <div className="flex items-center gap-1">
          {tab === 'errors' && (
            <Button
              size="sm"
              variant="ghost"
              onClick={onRefresh}
              disabled={loading || selectedCount === 0}
              title="Re-scan selected containers"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
            </Button>
          )}
          <button
            onClick={onClose}
            className="p-1 rounded text-secondary hover:text-primary hover:bg-elevated"
            title="Close insights"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {tab === 'errors' && summary && selectedCount > 0 && (
        <div className="px-3 py-2 border-b border-border bg-base/40 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-secondary">
            <span>
              <span className="text-danger font-mono font-medium">{totalErrors}</span> err ·{' '}
              <span className="text-warning font-mono font-medium">{totalWarns}</span> warn
            </span>
            <span className="font-mono">{summary.totals.lines.toLocaleString()} lines</span>
          </div>
          {errorGroupCount > 0 && warnGroupCount > 0 && (
            <div className="flex items-center gap-1 text-[10px]">
              {(['all', 'error', 'warn'] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setSeverityFilter(lvl)}
                  className={`px-2 py-0.5 rounded border capitalize transition-colors ${
                    severityFilter === lvl
                      ? 'bg-accent-soft text-accent border-accent/30 font-medium'
                      : 'border-border text-secondary hover:text-primary'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {tab === 'errors' ? (
          selectedCount === 0 ? (
            <div className="text-xs text-secondary text-center py-8">
              Select one or more containers to scan for errors.
            </div>
          ) : loading && !summary ? (
            <div className="text-xs text-secondary text-center py-8 flex flex-col items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              Scanning logs on demand...
            </div>
          ) : (
            <>
              {summary && summary.errors.length > 0 && (
                <div className="p-2 rounded-lg bg-warning-soft border border-warning/30 text-[11px] text-warning">
                  {summary.errors.length} container{summary.errors.length === 1 ? '' : 's'} failed to
                  scan: {summary.errors[0].error}
                </div>
              )}
              {!summary || visibleGroups.length === 0 ? (
                <div className="text-xs text-secondary text-center py-8">
                  No error or warning signatures found in the selected window.
                </div>
              ) : (
                visibleGroups.map((group, idx) => (
                  <div
                    key={`${group.level}-${idx}`}
                    className="p-2.5 rounded-lg bg-base border border-border space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                            group.level === 'error'
                              ? 'bg-danger-soft text-danger'
                              : 'bg-warning-soft text-warning'
                          }`}
                        >
                          {group.level.toUpperCase()} ×{group.count}
                        </span>
                        {group.lastSeen && (
                          <span className="text-[10px] text-secondary">
                            {Number.isFinite(Date.parse(group.lastSeen))
                              ? formatRelativeTime(Math.floor(Date.parse(group.lastSeen) / 1000))
                              : group.lastSeen}
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => onFilterSignature(group.sample.plainText.slice(0, 80))}
                        className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
                        title="Filter logs by this error"
                      >
                        <Search className="w-3 h-3" />
                        Filter
                      </button>
                    </div>
                    <div
                      className="text-[11px] font-mono text-primary break-all line-clamp-3"
                      title={group.sample.plainText}
                    >
                      {group.signature}
                    </div>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {group.containers.map((name) => (
                        <span
                          key={name}
                          className="px-1.5 py-0 rounded bg-elevated text-secondary text-[10px] font-mono"
                        >
                          {name}
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </>
          )
        ) : pinnedEntries.length === 0 ? (
          <div className="text-xs text-secondary text-center py-8">
            Hover any log line and click the bookmark icon to pin it here and inspect time deltas.
          </div>
        ) : (
          pinnedEntries.map((entry, idx) => {
            const color = getContainerColor(entry.containerId)
            const prev = idx > 0 ? pinnedEntries[idx - 1] : null
            const deltaMs =
              prev && prev.timestampMs !== undefined && entry.timestampMs !== undefined
                ? entry.timestampMs - prev.timestampMs
                : null

            return (
              <div
                key={entry.id}
                className="p-2 rounded-lg bg-base border border-border space-y-1 text-[11px] font-mono"
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0 rounded border text-[10px] ${color.badgeClass}`}
                  >
                    {entry.containerName}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {deltaMs !== null && (
                      <span className="text-[10px] text-accent">
                        Δ {deltaMs >= 0 ? `+${deltaMs}` : deltaMs}ms
                      </span>
                    )}
                    <button
                      onClick={() => onUnpin(entry)}
                      className="text-secondary hover:text-danger"
                      title="Unpin"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <div className="text-primary break-all">{entry.plainText}</div>
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
}
