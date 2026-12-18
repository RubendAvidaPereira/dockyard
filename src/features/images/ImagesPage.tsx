import React, { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, Layers, Play, Plus, Search, Sparkles, Trash2 } from 'lucide-react'
import type { ImageSummary, PullProgressEvent, RunContainerRequest } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { queryKeys, useEngineStatus, useImages } from '@/hooks/useDockerQueries'
import { formatBytes, formatRelativeTime } from '@/utils/format'
import {
  compareBooleans,
  compareNumbers,
  compareStrings,
  sortRows,
  toggleSort,
  type SortDirection,
  type SortState
} from '@/utils/tableSort'
import { Badge, Button, EmptyState, Modal, PulsingDot } from '@/components/ui'
import { BulkActionBar, SelectCheckbox, useMultiSelect } from '@/components/ui/MultiSelect'
import { SortableHeader } from '@/components/ui/SortableHeader'

type ImageSortKey = 'repoTag' | 'shortId' | 'status' | 'size' | 'created'

const IMAGE_DEFAULT_SORT_DIR: Record<ImageSortKey, SortDirection> = {
  repoTag: 'asc',
  shortId: 'asc',
  status: 'desc',
  size: 'desc',
  created: 'desc'
}

const IMAGE_COMPARATORS: Record<ImageSortKey, (a: ImageSummary, b: ImageSummary) => number> = {
  repoTag: (a, b) =>
    compareStrings(a.repoTags[0] ?? '<none>:<none>', b.repoTags[0] ?? '<none>:<none>'),
  shortId: (a, b) => compareStrings(a.shortId, b.shortId),
  status: (a, b) => compareBooleans(a.inUse, b.inUse),
  size: (a, b) => compareNumbers(a.size, b.size),
  created: (a, b) => compareNumbers(a.created, b.created)
}

export const Images: React.FC = () => {
  const { addToast, openContainerDetail } = useAppStore()
  const queryClient = useQueryClient()
  const { data: engineStatus } = useEngineStatus()
  const { data: images = [], refetch } = useImages(engineStatus?.connected ?? false)

  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortState<ImageSortKey> | null>(null)
  const [pullOpen, setPullOpen] = useState(false)
  const [pullRef, setPullRef] = useState('')
  const [pulling, setPulling] = useState(false)
  const [pullLayers, setPullLayers] = useState<Record<string, PullProgressEvent>>({})

  const [runImage, setRunImage] = useState<string | null>(null)
  const [containerName, setContainerName] = useState('')
  const [ports, setPorts] = useState<Array<{ hostPort: string; containerPort: string }>>([
    { hostPort: '', containerPort: '' }
  ])
  const [envVars, setEnvVars] = useState<Array<{ key: string; value: string }>>([
    { key: '', value: '' }
  ])
  const [volumes, setVolumes] = useState<Array<{ hostPath: string; containerPath: string }>>([
    { hostPath: '', containerPath: '' }
  ])
  const [restartPolicy, setRestartPolicy] =
    useState<RunContainerRequest['restartPolicy']>('unless-stopped')
  const [runningBusy, setRunningBusy] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const {
    selected,
    count: selectedCount,
    toggle,
    toggleMany,
    clear,
    isSelected,
    isAllSelected,
    isIndeterminate
  } = useMultiSelect()

  useEffect(() => {
    const unsub = window.harbor.onPullProgress((evt) => {
      if (evt.id) {
        setPullLayers((prev) => ({ ...prev, [evt.id!]: evt }))
      }
    })
    return unsub
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = !q
      ? images
      : images.filter(
          (img) =>
            img.repoTags.some((t) => t.toLowerCase().includes(q)) || img.shortId.includes(q)
        )
    return sortRows(base, sort, IMAGE_COMPARATORS)
  }, [images, search, sort])

  const handleSort = (key: ImageSortKey): void => {
    setSort((prev) => toggleSort(prev, key, IMAGE_DEFAULT_SORT_DIR[key]))
  }

  const handlePull = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!pullRef.trim()) return
    setPulling(true)
    setPullLayers({})
    const pullId = `pull-${Date.now()}`
    try {
      await window.harbor.pullImage(pullRef.trim(), pullId)
      await refetch()
      addToast({ title: 'Image pulled', description: pullRef.trim(), variant: 'success' })
      setPullOpen(false)
      setPullRef('')
    } catch (err) {
      addToast({
        title: 'Pull failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setPulling(false)
    }
  }

  const handleRunContainer = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!runImage) return
    setRunningBusy(true)
    try {
      const res = await window.harbor.createAndStartContainer({
        image: runImage,
        name: containerName.trim() || undefined,
        ports,
        env: envVars,
        volumes,
        restartPolicy
      })
      addToast({ title: 'Container started', variant: 'success' })
      setRunImage(null)
      openContainerDetail(res.id, 'logs')
    } catch (err) {
      addToast({
        title: 'Failed to start container',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setRunningBusy(false)
    }
  }

  const handlePrune = async (): Promise<void> => {
    try {
      const res = await window.harbor.pruneImages()
      await refetch()
      void queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage })
      addToast({
        title: 'Unused images pruned',
        description:
          res.deletedCount === 0 && res.spaceReclaimed === 0
            ? 'No unused images to prune'
            : `Reclaimed ${formatBytes(res.spaceReclaimed)}`,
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

  const filteredIds = useMemo(() => filtered.map((i) => i.id), [filtered])

  const handleBulkRemove = async (force: boolean): Promise<void> => {
    const targets = images.filter((i) => selected.has(i.id))
    if (targets.length === 0) return
    setBulkBusy(true)
    let removed = 0
    let failed = 0
    try {
      await Promise.all(
        targets.map(async (img) => {
          try {
            await window.harbor.removeImage(img.id, force)
            removed++
          } catch {
            failed++
          }
        })
      )
      await refetch()
      clear()
      addToast({
        title: 'Bulk image removal complete',
        description:
          failed > 0 ? `${removed} removed, ${failed} failed (in use)` : `${removed} image(s) removed`,
        variant: failed > 0 ? 'warning' : 'success'
      })
    } finally {
      setBulkBusy(false)
    }
  }

  return (
    <div className="p-6 space-y-5 dockyard-page-container">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-primary">Images</h1>
          <p className="text-xs text-secondary">
            Pull images from registries, launch configured containers, and reclaim disk space.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter images..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-surface border border-border text-primary placeholder:text-secondary focus:outline-none w-48"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={handlePrune}>
            <Sparkles className="w-3.5 h-3.5" />
            Prune Unused
          </Button>
          <Button variant="primary" size="sm" onClick={() => setPullOpen(true)}>
            <Download className="w-3.5 h-3.5" />
            Pull Image
          </Button>
        </div>
      </div>

      <BulkActionBar count={selectedCount} itemLabel="image" onClear={clear}>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => handleBulkRemove(false)}>
          <Trash2 className="w-3.5 h-3.5 text-danger" />
          Remove
        </Button>
        <Button size="sm" variant="danger" disabled={bulkBusy} onClick={() => handleBulkRemove(true)}>
          <Trash2 className="w-3.5 h-3.5" />
          Force Remove
        </Button>
      </BulkActionBar>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Layers className="w-6 h-6" />}
          title="No images found"
          description="Pull an image such as nginx:alpine or postgres:16 to get started."
          action={
            <Button variant="primary" onClick={() => setPullOpen(true)}>
              <Download className="w-3.5 h-3.5" />
              Pull Image
            </Button>
          }
        />
      ) : (
        <div className="rounded-xl bg-surface border border-border overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-sidebar/60 border-b border-border text-secondary">
                <th className="py-2.5 px-4 w-8">
                  <SelectCheckbox
                    checked={isAllSelected(filteredIds)}
                    indeterminate={isIndeterminate(filteredIds)}
                    onChange={() => toggleMany(filteredIds)}
                    ariaLabel="Select all images"
                  />
                </th>
                <SortableHeader
                  label="Repository / Tag"
                  sortKey="repoTag"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <SortableHeader
                  label="ID"
                  sortKey="shortId"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <SortableHeader
                  label="Status"
                  sortKey="status"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <SortableHeader
                  label="Size"
                  sortKey="size"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <SortableHeader
                  label="Created"
                  sortKey="created"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((img) => {
                const primaryTag = img.repoTags[0] ?? '<none>:<none>'
                return (
                  <tr
                    key={img.id}
                    className={`hover:bg-elevated/35 transition-colors ${
                      isSelected(img.id) ? 'bg-accent-soft/30' : ''
                    }`}
                  >
                    <td className="py-3 px-4">
                      <SelectCheckbox
                        checked={isSelected(img.id)}
                        onChange={() => toggle(img.id)}
                        ariaLabel={`Select ${primaryTag}`}
                      />
                    </td>
                    <td className="py-3 px-4 font-mono text-primary">
                      {primaryTag}
                      {img.repoTags.length > 1 && (
                        <span className="ml-2 text-[11px] text-secondary">
                          +{img.repoTags.length - 1} more
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-secondary">{img.shortId}</td>
                    <td className="py-3 px-4">
                      {img.inUse ? (
                        <Badge variant="success">In Use</Badge>
                      ) : (
                        <Badge variant="muted">Unused</Badge>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-primary">{formatBytes(img.size)}</td>
                    <td className="py-3 px-4 text-secondary">{formatRelativeTime(img.created)}</td>
                    <td className="py-3 px-4 text-right space-x-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setRunImage(primaryTag === '<none>:<none>' ? img.id : primaryTag)
                          setContainerName('')
                        }}
                        title="Run container from this image"
                      >
                        <Play className="w-3.5 h-3.5 text-success" />
                        Run
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await window.harbor.removeImage(img.id, false)
                            await refetch()
                            addToast({ title: 'Image removed', variant: 'success' })
                          } catch (err) {
                            addToast({
                              title: 'Cannot remove image',
                              description: err instanceof Error ? err.message : String(err),
                              variant: 'danger'
                            })
                          }
                        }}
                        title="Delete image"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-danger" />
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pull Image Modal */}
      <Modal open={pullOpen} title="Pull Image" onClose={() => !pulling && setPullOpen(false)}>
        <form onSubmit={handlePull} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-secondary mb-1.5">
              Image Reference
            </label>
            <input
              autoFocus
              value={pullRef}
              onChange={(e) => setPullRef(e.target.value)}
              placeholder="e.g. nginx:alpine, redis:7, postgres:16"
              className="w-full px-3 py-2 text-sm rounded-lg bg-base border border-border text-primary font-mono focus:outline-none focus:ring-2 focus:ring-accent/40"
              disabled={pulling}
            />
          </div>

          {Object.keys(pullLayers).length > 0 && (
            <div className="max-h-48 overflow-y-auto space-y-1.5 p-2.5 rounded-lg bg-base border border-border text-xs font-mono">
              {Object.entries(pullLayers).map(([layerId, evt]) => {
                const pct =
                  evt.total && evt.current ? Math.round((evt.current / evt.total) * 100) : null
                return (
                  <div key={layerId} className="space-y-0.5">
                    <div className="flex justify-between text-secondary">
                      <span>{layerId}</span>
                      <span>{evt.status}</span>
                    </div>
                    {pct !== null && (
                      <div className="h-1 rounded-full bg-elevated overflow-hidden">
                        <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={pulling} onClick={() => setPullOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={pulling || !pullRef.trim()}>
              {pulling && <PulsingDot size="sm" />}
              {pulling ? 'Pulling...' : 'Pull'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Run Container Modal */}
      <Modal
        open={Boolean(runImage)}
        title={`Run Container — ${runImage ?? ''}`}
        onClose={() => !runningBusy && setRunImage(null)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleRunContainer} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-secondary mb-1">Container Name (optional)</label>
              <input
                value={containerName}
                onChange={(e) => setContainerName(e.target.value)}
                placeholder="my-app"
                className="w-full px-3 py-1.5 rounded-lg bg-base border border-border text-primary font-mono"
              />
            </div>
            <div>
              <label className="block text-secondary mb-1">Restart Policy</label>
              <select
                value={restartPolicy}
                onChange={(e) =>
                  setRestartPolicy(e.target.value as RunContainerRequest['restartPolicy'])
                }
                className="w-full px-3 py-1.5 rounded-lg bg-base border border-border text-primary"
              >
                <option value="no">no</option>
                <option value="unless-stopped">unless-stopped</option>
                <option value="always">always</option>
                <option value="on-failure">on-failure</option>
              </select>
            </div>
          </div>

          {/* Ports */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-secondary">Port Mappings (Host : Container)</span>
              <button
                type="button"
                onClick={() => setPorts((p) => [...p, { hostPort: '', containerPort: '' }])}
                className="text-accent hover:underline flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            <div className="space-y-1.5">
              {ports.map((p, i) => (
                <div key={i} className="grid grid-cols-2 gap-2">
                  <input
                    value={p.hostPort}
                    onChange={(e) =>
                      setPorts((prev) =>
                        prev.map((x, idx) => (idx === i ? { ...x, hostPort: e.target.value } : x))
                      )
                    }
                    placeholder="Host port (e.g. 8080)"
                    className="px-2.5 py-1.5 rounded-lg bg-base border border-border text-primary font-mono"
                  />
                  <input
                    value={p.containerPort}
                    onChange={(e) =>
                      setPorts((prev) =>
                        prev.map((x, idx) =>
                          idx === i ? { ...x, containerPort: e.target.value } : x
                        )
                      )
                    }
                    placeholder="Container port (e.g. 80)"
                    className="px-2.5 py-1.5 rounded-lg bg-base border border-border text-primary font-mono"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Env */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-secondary">Environment Variables</span>
              <button
                type="button"
                onClick={() => setEnvVars((v) => [...v, { key: '', value: '' }])}
                className="text-accent hover:underline flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            <div className="space-y-1.5">
              {envVars.map((env, i) => (
                <div key={i} className="grid grid-cols-2 gap-2">
                  <input
                    value={env.key}
                    onChange={(e) =>
                      setEnvVars((prev) =>
                        prev.map((x, idx) => (idx === i ? { ...x, key: e.target.value } : x))
                      )
                    }
                    placeholder="KEY"
                    className="px-2.5 py-1.5 rounded-lg bg-base border border-border text-primary font-mono"
                  />
                  <input
                    value={env.value}
                    onChange={(e) =>
                      setEnvVars((prev) =>
                        prev.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x))
                      )
                    }
                    placeholder="VALUE"
                    className="px-2.5 py-1.5 rounded-lg bg-base border border-border text-primary font-mono"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Volumes */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-secondary">Volume Binds</span>
              <button
                type="button"
                onClick={() => setVolumes((v) => [...v, { hostPath: '', containerPath: '' }])}
                className="text-accent hover:underline flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            <div className="space-y-1.5">
              {volumes.map((v, i) => (
                <div key={i} className="grid grid-cols-2 gap-2">
                  <input
                    value={v.hostPath}
                    onChange={(e) =>
                      setVolumes((prev) =>
                        prev.map((x, idx) => (idx === i ? { ...x, hostPath: e.target.value } : x))
                      )
                    }
                    placeholder="Host path or volume name"
                    className="px-2.5 py-1.5 rounded-lg bg-base border border-border text-primary font-mono"
                  />
                  <input
                    value={v.containerPath}
                    onChange={(e) =>
                      setVolumes((prev) =>
                        prev.map((x, idx) =>
                          idx === i ? { ...x, containerPath: e.target.value } : x
                        )
                      )
                    }
                    placeholder="Container path (/data)"
                    className="px-2.5 py-1.5 rounded-lg bg-base border border-border text-primary font-mono"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setRunImage(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={runningBusy}>
              {runningBusy && <PulsingDot size="sm" />}
              {runningBusy ? 'Starting...' : 'Run Container'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
