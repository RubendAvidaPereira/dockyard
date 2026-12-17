import React, { useMemo, useState } from 'react'
import {
  ExternalLink,
  Eye,
  FolderTree,
  HardDrive,
  Plus,
  Search,
  Sparkles,
  Terminal,
  Trash2
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import { useEngineStatus, useVolumes } from '@/hooks/useDockerQueries'
import { formatBytes, formatIsoDate } from '@/utils/format'
import { Badge, Button, EmptyState, Modal } from '@/components/ui'
import { BulkActionBar, SelectCheckbox, useMultiSelect } from '@/components/ui/MultiSelect'

export const Volumes: React.FC = () => {
  const { addToast, openVolumeDetail } = useAppStore()
  const { data: engineStatus } = useEngineStatus()
  const { data: volumes = [], refetch } = useVolumes(engineStatus?.connected ?? false)

  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDriver, setNewDriver] = useState('local')
  const [inspectJson, setInspectJson] = useState<string | null>(null)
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return volumes
    return volumes.filter(
      (v) => v.name.toLowerCase().includes(q) || v.driver.toLowerCase().includes(q)
    )
  }, [volumes, search])

  const handleCreate = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!newName.trim()) return
    try {
      await window.harbor.createVolume({ name: newName.trim(), driver: newDriver.trim() || 'local' })
      await refetch()
      addToast({ title: 'Volume created', description: newName.trim(), variant: 'success' })
      setCreateOpen(false)
      setNewName('')
    } catch (err) {
      addToast({
        title: 'Create failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handlePrune = async (): Promise<void> => {
    try {
      const res = await window.harbor.pruneVolumes()
      await refetch()
      addToast({
        title: 'Unused volumes pruned',
        description: `Reclaimed ${formatBytes(res.spaceReclaimed)}`,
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

  const filteredNames = useMemo(() => filtered.map((v) => v.name), [filtered])

  const handleBulkRemove = async (): Promise<void> => {
    const targets = volumes.filter((v) => selected.has(v.name))
    if (targets.length === 0) return
    setBulkBusy(true)
    let removed = 0
    let failed = 0
    try {
      await Promise.all(
        targets.map(async (v) => {
          try {
            await window.harbor.removeVolume(v.name)
            removed++
          } catch {
            failed++
          }
        })
      )
      await refetch()
      clear()
      addToast({
        title: 'Bulk volume removal complete',
        description:
          failed > 0 ? `${removed} removed, ${failed} failed (in use)` : `${removed} volume(s) removed`,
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
          <h1 className="text-lg font-semibold text-primary">Volumes</h1>
          <p className="text-xs text-secondary">
            Persistent data volumes attached to your containers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter volumes..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-surface border border-border text-primary placeholder:text-secondary focus:outline-none w-48"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={handlePrune}>
            <Sparkles className="w-3.5 h-3.5" />
            Prune Unused
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Create Volume
          </Button>
        </div>
      </div>

      <BulkActionBar count={selectedCount} itemLabel="volume" onClear={clear}>
        <Button size="sm" variant="danger" disabled={bulkBusy} onClick={handleBulkRemove}>
          <Trash2 className="w-3.5 h-3.5" />
          Remove Selected
        </Button>
      </BulkActionBar>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<HardDrive className="w-6 h-6" />}
          title="No volumes found"
          description="Create a named volume to persist container data across restarts."
          action={
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              Create Volume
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
                    checked={isAllSelected(filteredNames)}
                    indeterminate={isIndeterminate(filteredNames)}
                    onChange={() => toggleMany(filteredNames)}
                    ariaLabel="Select all volumes"
                  />
                </th>
                <th className="py-2.5 px-4 font-medium">Name</th>
                <th className="py-2.5 px-4 font-medium">Driver</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Created</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((v) => (
                <tr
                  key={v.name}
                  className={`hover:bg-elevated/35 transition-colors ${
                    isSelected(v.name) ? 'bg-accent-soft/30' : ''
                  }`}
                >
                  <td className="py-3 px-4">
                    <SelectCheckbox
                      checked={isSelected(v.name)}
                      onChange={() => toggle(v.name)}
                      ariaLabel={`Select ${v.name}`}
                    />
                  </td>
                  <td
                    className="py-3 px-4 font-mono text-primary max-w-xs truncate cursor-pointer hover:text-accent transition-colors"
                    onClick={() => openVolumeDetail(v.name, 'data')}
                    title="Browse volume data"
                  >
                    {v.name}
                  </td>
                  <td className="py-3 px-4 text-secondary">{v.driver}</td>
                  <td className="py-3 px-4">
                    {v.inUse ? (
                      <Badge variant="success">
                        In Use{v.containersCount ? ` (${v.containersCount})` : ''}
                      </Badge>
                    ) : (
                      <Badge variant="muted">Unused</Badge>
                    )}
                  </td>
                  <td className="py-3 px-4 text-secondary">{formatIsoDate(v.createdAt)}</td>
                  <td className="py-3 px-4 text-right space-x-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openVolumeDetail(v.name, 'data')}
                      title="Browse volume data"
                    >
                      <FolderTree className="w-3.5 h-3.5 text-accent" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openVolumeDetail(v.name, 'terminal')}
                      title="Open volume terminal"
                    >
                      <Terminal className="w-3.5 h-3.5 text-accent" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void window.harbor
                          .openExternalTerminal({ target: 'volume', idOrName: v.name })
                          .then((info) =>
                            addToast({
                              title: 'Opened external terminal',
                              description: info.targetLabel,
                              variant: 'success'
                            })
                          )
                          .catch((err) =>
                            addToast({
                              title: 'Failed to open terminal',
                              description: err instanceof Error ? err.message : String(err),
                              variant: 'danger'
                            })
                          )
                      }
                      title="Open in External Terminal"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openVolumeDetail(v.name, 'inspect')}
                      title="Inspect volume"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        try {
                          await window.harbor.removeVolume(v.name)
                          await refetch()
                          addToast({ title: 'Volume removed', variant: 'success' })
                        } catch (err) {
                          addToast({
                            title: 'Cannot remove volume',
                            description: err instanceof Error ? err.message : String(err),
                            variant: 'danger'
                          })
                        }
                      }}
                      title="Delete volume"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-danger" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} title="Create Volume" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4 text-xs">
          <div>
            <label className="block text-secondary mb-1">Volume Name</label>
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. pg_data"
              className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary font-mono"
            />
          </div>
          <div>
            <label className="block text-secondary mb-1">Driver</label>
            <input
              value={newDriver}
              onChange={(e) => setNewDriver(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary font-mono"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!newName.trim()}>
              Create
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(inspectJson)}
        title="Volume Inspect"
        onClose={() => setInspectJson(null)}
        maxWidth="max-w-xl"
      >
        <pre className="text-xs font-mono text-primary bg-base p-4 rounded-lg border border-border overflow-x-auto max-h-96">
          {inspectJson}
        </pre>
      </Modal>
    </div>
  )
}
