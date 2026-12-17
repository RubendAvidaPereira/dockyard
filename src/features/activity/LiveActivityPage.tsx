import React, { useEffect, useMemo, useState } from 'react'
import { Activity, FileText, Search, Trash2 } from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import { useContainers, useEngineStatus } from '@/hooks/useDockerQueries'
import { formatRelativeTime } from '@/utils/format'
import { Badge, Button, EmptyState } from '@/components/ui'

type EventTypeFilter = 'all' | 'container' | 'image' | 'volume' | 'network'

const EVENT_TYPE_FILTERS: ReadonlyArray<{ id: EventTypeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'container', label: 'Containers' },
  { id: 'image', label: 'Images' },
  { id: 'volume', label: 'Volumes' },
  { id: 'network', label: 'Networks' }
]

function eventVariant(action: string): 'success' | 'warning' | 'danger' | 'accent' | 'muted' {
  const a = action.toLowerCase()
  if (a === 'start' || a === 'create' || a === 'pull' || a === 'unpause') return 'success'
  if (a === 'stop' || a === 'pause' || a === 'restart') return 'warning'
  if (a === 'die' || a === 'destroy' || a === 'kill' || a === 'remove') return 'danger'
  return 'accent'
}

function formatEventClockTime(unixSeconds: number): string {
  if (!unixSeconds) return '—'
  return new Date(unixSeconds * 1000).toLocaleTimeString()
}

export const LiveActivity: React.FC = () => {
  const { recentEvents, clearDockerEvents, openContainerDetail } = useAppStore()
  const { data: engineStatus } = useEngineStatus()
  const connected = engineStatus?.connected ?? false
  const { data: containers = [] } = useContainers(connected)

  const [typeFilter, setTypeFilter] = useState<EventTypeFilter>('all')
  const [search, setSearch] = useState('')
  const [, setTick] = useState(0)

  useEffect(() => {
    if (recentEvents.length === 0) return
    const timer = setInterval(() => setTick((t) => t + 1), 15000)
    return () => clearInterval(timer)
  }, [recentEvents.length])

  const containerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of containers) {
      map.set(c.id, c.name)
      if (c.shortId) map.set(c.shortId, c.name)
    }
    return map
  }, [containers])

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase()
    return recentEvents.filter((evt) => {
      if (typeFilter !== 'all' && evt.type.toLowerCase() !== typeFilter) return false
      if (!q) return true
      const resolvedName = evt.id
        ? (containerNameById.get(evt.id) ?? containerNameById.get(evt.id.slice(0, 12)))
        : undefined
      return (
        evt.type.toLowerCase().includes(q) ||
        evt.action.toLowerCase().includes(q) ||
        (evt.id?.toLowerCase().includes(q) ?? false) ||
        (resolvedName?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [recentEvents, typeFilter, search, containerNameById])

  return (
    <div className="p-6 space-y-5 dockyard-page-container">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold text-primary">Live Activity</h1>
            <Badge variant={connected ? 'success' : 'muted'}>
              <span
                className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-success' : 'bg-muted'}`}
              />
              {connected ? 'Listening' : 'Offline'}
            </Badge>
            <span className="text-xs font-mono text-secondary">
              {recentEvents.length} event{recentEvents.length === 1 ? '' : 's'}
            </span>
          </div>
          <p className="text-xs text-secondary mt-0.5">
            Real-time Docker engine events stream for containers, images, volumes, and networks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter events..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-surface border border-border text-primary placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-accent/40 w-48"
            />
          </div>

          <div className="flex items-center gap-0.5 rounded-lg bg-surface border border-border p-0.5 text-xs">
            {EVENT_TYPE_FILTERS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  typeFilter === tab.id
                    ? 'bg-accent text-on-accent font-semibold'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <Button
            size="sm"
            variant="secondary"
            disabled={recentEvents.length === 0}
            onClick={clearDockerEvents}
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </Button>
        </div>
      </div>

      {recentEvents.length === 0 ? (
        <EmptyState
          icon={<Activity className="w-6 h-6" />}
          title="Listening for live Docker engine events"
          description="Container starts, stops, restarts, image pulls, volume changes, and network events will appear here in real time."
        />
      ) : filteredEvents.length === 0 ? (
        <div className="rounded-xl bg-surface border border-border p-8 text-center space-y-2">
          <p className="text-xs text-secondary">No events match the current filter.</p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setTypeFilter('all')
              setSearch('')
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <div className="rounded-xl bg-surface border border-border divide-y divide-border overflow-hidden">
          {filteredEvents.map((evt, idx) => {
            const isContainer = evt.type.toLowerCase() === 'container' && Boolean(evt.id)
            const resolvedName = evt.id
              ? (containerNameById.get(evt.id) ?? containerNameById.get(evt.id.slice(0, 12)))
              : undefined
            const canOpenLogs = isContainer && Boolean(resolvedName)

            return (
              <div
                key={`${evt.time}-${evt.type}-${evt.action}-${evt.id ?? idx}-${idx}`}
                className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-elevated/35 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Badge variant={eventVariant(evt.action)}>{evt.action}</Badge>
                  <span className="text-xs font-medium text-secondary capitalize shrink-0">
                    {evt.type}
                  </span>
                  {resolvedName ? (
                    <span className="text-sm font-medium text-primary truncate">{resolvedName}</span>
                  ) : null}
                  {evt.id && (
                    <span className="text-xs font-mono text-secondary truncate">
                      {evt.id.slice(0, 12)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {canOpenLogs && evt.id && (
                    <button
                      type="button"
                      onClick={() => openContainerDetail(evt.id!, 'logs')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-secondary hover:text-primary hover:bg-elevated transition-colors"
                      title={`View logs for ${resolvedName}`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Logs</span>
                    </button>
                  )}
                  <span
                    className="text-xs font-mono text-secondary hidden sm:inline"
                    title={new Date(evt.time * 1000).toLocaleString()}
                  >
                    {formatEventClockTime(evt.time)}
                  </span>
                  <span className="text-xs text-secondary w-16 text-right">
                    {formatRelativeTime(evt.time)}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
