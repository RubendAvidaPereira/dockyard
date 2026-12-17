import React, { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Blocks,
  Box,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderTree,
  Layers,
  Pause,
  Play,
  RotateCw,
  ScrollText,
  Search,
  Sparkles,
  Square,
  Terminal,
  Trash2
} from 'lucide-react'
import type { ContainerSummary } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { queryKeys, useContainers, useEngineStatus } from '@/hooks/useDockerQueries'
import { formatBytes, formatRelativeTime } from '@/utils/format'
import { Badge, Button, EmptyState } from '@/components/ui'
import { BulkActionBar, SelectCheckbox, useMultiSelect } from '@/components/ui/MultiSelect'

type StatusFilter = 'all' | 'running' | 'stopped'

export const Containers: React.FC = () => {
  const queryClient = useQueryClient()
  const { openContainerDetail, openContainerFiles, openLogs, setActiveNav, addToast } = useAppStore()
  const { data: engineStatus } = useEngineStatus()
  const { data: containers = [], refetch } = useContainers(engineStatus?.connected ?? false)

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const {
    selected,
    selectedIds,
    count: selectedCount,
    toggle,
    toggleMany,
    clear,
    isSelected,
    isAllSelected,
    isIndeterminate
  } = useMultiSelect()

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return containers.filter((c) => {
      if (filter === 'running' && c.state !== 'running') return false
      if (filter === 'stopped' && c.state === 'running') return false
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.image.toLowerCase().includes(q) ||
        (c.composeProject?.toLowerCase().includes(q) ?? false) ||
        c.shortId.includes(q)
      )
    })
  }, [containers, search, filter])

  const grouped = useMemo(() => {
    const projects = new Map<string, ContainerSummary[]>()
    const standalone: ContainerSummary[] = []

    for (const c of filtered) {
      if (c.composeProject) {
        const list = projects.get(c.composeProject) ?? []
        list.push(c)
        projects.set(c.composeProject, list)
      } else {
        standalone.push(c)
      }
    }

    const result: Array<{ key: string; title: string; isCompose: boolean; items: ContainerSummary[] }> =
      Array.from(projects.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, items]) => ({
          key: `compose:${name}`,
          title: name,
          isCompose: true,
          items: items.sort((a, b) => a.name.localeCompare(b.name))
        }))

    if (standalone.length > 0) {
      result.push({
        key: 'standalone',
        title: 'Standalone Containers',
        isCompose: false,
        items: standalone.sort((a, b) => a.name.localeCompare(b.name))
      })
    }

    return result
  }, [filtered])

  const runAction = async (
    id: string,
    action: () => Promise<void>,
    successMsg: string
  ): Promise<void> => {
    setBusyId(id)
    try {
      await action()
      await refetch()
      addToast({ title: successMsg, variant: 'success' })
    } catch (err) {
      addToast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setBusyId(null)
    }
  }

  const runStackAction = async (
    items: ContainerSummary[],
    action: 'start' | 'stop'
  ): Promise<void> => {
    try {
      await Promise.all(
        items.map((c) =>
          action === 'start'
            ? c.state !== 'running'
              ? window.harbor.startContainer(c.id)
              : Promise.resolve()
            : c.state === 'running'
              ? window.harbor.stopContainer(c.id)
              : Promise.resolve()
        )
      )
      await refetch()
      addToast({
        title: action === 'start' ? 'Stack started' : 'Stack stopped',
        variant: 'success'
      })
    } catch (err) {
      addToast({
        title: 'Stack action failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const runBulkAction = async (
    action: 'start' | 'stop' | 'restart' | 'remove'
  ): Promise<void> => {
    const targets = containers.filter((c) => selected.has(c.id))
    if (targets.length === 0) return
    setBulkBusy(true)
    let succeeded = 0
    let failed = 0
    try {
      await Promise.all(
        targets.map(async (c) => {
          try {
            if (action === 'start') {
              if (c.state !== 'running') await window.harbor.startContainer(c.id)
            } else if (action === 'stop') {
              if (c.state === 'running') await window.harbor.stopContainer(c.id)
            } else if (action === 'restart') {
              await window.harbor.restartContainer(c.id)
            } else if (action === 'remove') {
              await window.harbor.removeContainer(c.id, c.state === 'running')
            }
            succeeded++
          } catch {
            failed++
          }
        })
      )
      await refetch()
      clear()
      addToast({
        title: `Bulk ${action} complete`,
        description:
          failed > 0 ? `${succeeded} succeeded, ${failed} failed` : `${succeeded} container(s) updated`,
        variant: failed > 0 ? 'warning' : 'success'
      })
    } finally {
      setBulkBusy(false)
    }
  }

  const handlePrune = async (): Promise<void> => {
    try {
      const res = await window.harbor.pruneContainers()
      await refetch()
      void queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage })
      addToast({
        title: 'Stopped containers pruned',
        description: `Removed ${res.deletedCount} container(s) · Reclaimed ${formatBytes(res.spaceReclaimed)}`,
        variant: 'success'
      })
    } catch (err) {
      addToast({
        title: 'Prune failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const filteredIds = useMemo(() => filtered.map((c) => c.id), [filtered])

  return (
    <div className="p-6 space-y-5 dockyard-page-container">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-primary">Containers</h1>
          <p className="text-xs text-secondary">
            Manage running & stopped containers, Compose stacks, logs, and interactive shells.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter containers..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-surface border border-border text-primary placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-accent/40 w-52"
            />
          </div>

          <div className="flex rounded-lg bg-surface border border-border p-0.5 text-xs">
            {(['all', 'running', 'stopped'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-2.5 py-1 rounded-md capitalize transition-colors ${
                  filter === f
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {filtered.length > 0 && (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg bg-surface border border-border text-secondary hover:text-primary cursor-pointer select-none">
              <SelectCheckbox
                checked={isAllSelected(filteredIds)}
                indeterminate={isIndeterminate(filteredIds)}
                onChange={() => toggleMany(filteredIds)}
                ariaLabel="Select all containers"
              />
              Select all
            </label>
          )}

          <Button variant="secondary" size="sm" onClick={handlePrune}>
            <Sparkles className="w-3.5 h-3.5" />
            Prune Stopped
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setActiveNav('stacks')}>
            <Blocks className="w-3.5 h-3.5" />
            Stacks
          </Button>
        </div>
      </div>

      <BulkActionBar count={selectedCount} itemLabel="container" onClear={clear}>
        <Button
          size="sm"
          variant="secondary"
          disabled={bulkBusy}
          onClick={() => {
            openLogs({ containerIds: selectedIds })
            clear()
          }}
        >
          <ScrollText className="w-3.5 h-3.5 text-accent" />
          Logs
        </Button>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => runBulkAction('start')}>
          <Play className="w-3.5 h-3.5 text-success" />
          Start
        </Button>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => runBulkAction('stop')}>
          <Square className="w-3.5 h-3.5 text-warning" />
          Stop
        </Button>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => runBulkAction('restart')}>
          <RotateCw className="w-3.5 h-3.5" />
          Restart
        </Button>
        <Button size="sm" variant="danger" disabled={bulkBusy} onClick={() => runBulkAction('remove')}>
          <Trash2 className="w-3.5 h-3.5" />
          Remove
        </Button>
      </BulkActionBar>

      {grouped.length === 0 ? (
        <EmptyState
          icon={<Box className="w-6 h-6" />}
          title="No containers found"
          description={
            containers.length === 0
              ? 'Pull an image from the Images page to launch your first container.'
              : 'No containers match your current search or filter.'
          }
          action={
            containers.length === 0 ? (
              <Button variant="primary" onClick={() => setActiveNav('images')}>
                Browse Images
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {grouped.map((group) => {
            const isCollapsed = collapsedGroups[group.key] ?? false
            const runningInGroup = group.items.filter((i) => i.state === 'running').length

            return (
              <div
                key={group.key}
                className="rounded-xl bg-surface border border-border overflow-hidden"
              >
                {/* Group Header */}
                <div className="flex items-center justify-between px-4 py-2.5 bg-sidebar/60 border-b border-border">
                  <div className="flex items-center gap-2.5">
                    <SelectCheckbox
                      checked={isAllSelected(group.items.map((i) => i.id))}
                      indeterminate={isIndeterminate(group.items.map((i) => i.id))}
                      onChange={() => toggleMany(group.items.map((i) => i.id))}
                      ariaLabel={`Select all containers in ${group.title}`}
                    />
                    <button
                      onClick={() =>
                        setCollapsedGroups((s) => ({ ...s, [group.key]: !isCollapsed }))
                      }
                      className="flex items-center gap-2 text-xs font-semibold text-primary"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-4 h-4 text-secondary" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-secondary" />
                      )}
                      {group.isCompose && <Layers className="w-3.5 h-3.5 text-accent" />}
                      <span>{group.title}</span>
                      <Badge variant={runningInGroup > 0 ? 'success' : 'muted'}>
                        {runningInGroup}/{group.items.length} running
                      </Badge>
                    </button>
                  </div>

                  {group.isCompose && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => runStackAction(group.items, 'start')}
                        title="Start all containers in stack"
                      >
                        <Play className="w-3.5 h-3.5 text-success" />
                        Start Stack
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => runStackAction(group.items, 'stop')}
                        title="Stop all containers in stack"
                      >
                        <Square className="w-3.5 h-3.5 text-warning" />
                        Stop Stack
                      </Button>
                    </div>
                  )}
                </div>

                {/* Container Rows */}
                {!isCollapsed && (
                  <div className="divide-y divide-border">
                    {group.items.map((c) => {
                      const isBusy = busyId === c.id
                      const publicPorts = c.ports.filter((p) => p.publicPort)

                      return (
                        <div
                          key={c.id}
                          className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-elevated/35 transition-colors ${
                            isSelected(c.id) ? 'bg-accent-soft/30' : ''
                          }`}
                        >
                          <SelectCheckbox
                            checked={isSelected(c.id)}
                            onChange={() => toggle(c.id)}
                            ariaLabel={`Select ${c.name}`}
                          />
                          <div
                            onClick={() => openContainerDetail(c.id, 'logs')}
                            className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
                          >
                            <span
                              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                c.state === 'running'
                                  ? 'bg-success'
                                  : c.state === 'paused'
                                    ? 'bg-warning'
                                    : 'bg-muted'
                              }`}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-primary truncate">
                                  {c.name}
                                </span>
                                <span className="text-[11px] font-mono text-secondary">
                                  {c.shortId}
                                </span>
                              </div>
                              <div className="text-xs text-secondary font-mono truncate">
                                {c.image}
                              </div>
                            </div>
                          </div>

                          {/* Ports */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {publicPorts.slice(0, 3).map((p, idx) => (
                              <button
                                key={`${p.publicPort}-${idx}`}
                                onClick={() =>
                                  window.harbor.openExternal(`http://localhost:${p.publicPort}`)
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono bg-accent-soft text-accent hover:bg-accent/25 transition-colors"
                                title={`Open http://localhost:${p.publicPort}`}
                              >
                                {p.publicPort}:{p.privatePort}
                                <ExternalLink className="w-2.5 h-2.5" />
                              </button>
                            ))}
                          </div>

                          {/* Status */}
                          <div className="w-36 hidden md:block text-right">
                            <div className="text-xs text-primary truncate">{c.status}</div>
                            <div className="text-[11px] text-secondary">
                              {formatRelativeTime(c.created)}
                            </div>
                          </div>

                          {/* Actions */}
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => openContainerFiles(c.id, '/')}
                              title="Browse Files"
                            >
                              <FolderTree className="w-3.5 h-3.5 text-secondary hover:text-primary" />
                            </Button>
                            {c.state === 'running' ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={isBusy}
                                  onClick={() => openContainerDetail(c.id, 'terminal')}
                                  title="Open Terminal"
                                >
                                  <Terminal className="w-3.5 h-3.5 text-accent" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void window.harbor
                                      .openExternalTerminal({
                                        target: 'container',
                                        idOrName: c.name
                                      })
                                      .catch((err) =>
                                        addToast({
                                          title: 'Failed to open terminal',
                                          description:
                                            err instanceof Error ? err.message : String(err),
                                          variant: 'danger'
                                        })
                                      )
                                  }
                                  title="Open in External Terminal"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 text-secondary" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={isBusy}
                                  onClick={() =>
                                    runAction(
                                      c.id,
                                      () => window.harbor.pauseContainer(c.id),
                                      `Paused ${c.name}`
                                    )
                                  }
                                  title="Pause"
                                >
                                  <Pause className="w-3.5 h-3.5 text-warning" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={isBusy}
                                  onClick={() =>
                                    runAction(
                                      c.id,
                                      () => window.harbor.restartContainer(c.id),
                                      `Restarted ${c.name}`
                                    )
                                  }
                                  title="Restart"
                                >
                                  <RotateCw className="w-3.5 h-3.5" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={isBusy}
                                  onClick={() =>
                                    runAction(
                                      c.id,
                                      () => window.harbor.stopContainer(c.id),
                                      `Stopped ${c.name}`
                                    )
                                  }
                                  title="Stop"
                                >
                                  <Square className="w-3.5 h-3.5 text-danger" />
                                </Button>
                              </>
                            ) : c.state === 'paused' ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={isBusy}
                                onClick={() =>
                                  runAction(
                                    c.id,
                                    () => window.harbor.unpauseContainer(c.id),
                                    `Resumed ${c.name}`
                                  )
                                }
                                title="Unpause"
                              >
                                <Play className="w-3.5 h-3.5 text-success" />
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={isBusy}
                                onClick={() =>
                                  runAction(
                                    c.id,
                                    () => window.harbor.startContainer(c.id),
                                    `Started ${c.name}`
                                  )
                                }
                                title="Start"
                              >
                                <Play className="w-3.5 h-3.5 text-success" />
                              </Button>
                            )}

                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() =>
                                runAction(
                                  c.id,
                                  () => window.harbor.removeContainer(c.id, c.state === 'running'),
                                  `Removed ${c.name}`
                                )
                              }
                              title="Remove container"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-danger" />
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
