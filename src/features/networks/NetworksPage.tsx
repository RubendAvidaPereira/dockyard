import React, { useMemo, useState } from 'react'
import { Eye, Network, Plus, Search, Sparkles, Trash2 } from 'lucide-react'
import type { NetworkSummary } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { useEngineStatus, useNetworks } from '@/hooks/useDockerQueries'
import {
  compareNumbers,
  compareStrings,
  sortRows,
  toggleSort,
  type SortDirection,
  type SortState
} from '@/utils/tableSort'
import { Badge, Button, EmptyState, Modal } from '@/components/ui'
import { BulkActionBar, SelectCheckbox, useMultiSelect } from '@/components/ui/MultiSelect'
import { SortableHeader } from '@/components/ui/SortableHeader'

const BUILTIN_NETWORKS = new Set(['bridge', 'host', 'none'])

type NetworkSortKey = 'name' | 'driver' | 'subnet' | 'attached'

const NETWORK_DEFAULT_SORT_DIR: Record<NetworkSortKey, SortDirection> = {
  name: 'asc',
  driver: 'asc',
  subnet: 'asc',
  attached: 'desc'
}

const NETWORK_COMPARATORS: Record<NetworkSortKey, (a: NetworkSummary, b: NetworkSummary) => number> =
  {
    name: (a, b) => compareStrings(a.name, b.name),
    driver: (a, b) => compareStrings(`${a.driver} ${a.scope}`, `${b.driver} ${b.scope}`),
    subnet: (a, b) => compareStrings(a.subnet, b.subnet),
    attached: (a, b) => compareNumbers(a.containers.length, b.containers.length)
  }

export const Networks: React.FC = () => {
  const { addToast } = useAppStore()
  const { data: engineStatus } = useEngineStatus()
  const { data: networks = [], refetch } = useNetworks(engineStatus?.connected ?? false)

  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortState<NetworkSortKey> | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [driver, setDriver] = useState('bridge')
  const [subnet, setSubnet] = useState('')
  const [gateway, setGateway] = useState('')
  const [internal, setInternal] = useState(false)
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
    const base = !q
      ? networks
      : networks.filter(
          (n) =>
            n.name.toLowerCase().includes(q) ||
            n.driver.toLowerCase().includes(q) ||
            (n.subnet?.includes(q) ?? false)
        )
    return sortRows(base, sort, NETWORK_COMPARATORS)
  }, [networks, search, sort])

  const handleSort = (key: NetworkSortKey): void => {
    setSort((prev) => toggleSort(prev, key, NETWORK_DEFAULT_SORT_DIR[key]))
  }

  const handleCreate = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!name.trim()) return
    try {
      await window.harbor.createNetwork({
        name: name.trim(),
        driver,
        subnet: subnet.trim() || undefined,
        gateway: gateway.trim() || undefined,
        internal
      })
      await refetch()
      addToast({ title: 'Network created', description: name.trim(), variant: 'success' })
      setCreateOpen(false)
      setName('')
      setSubnet('')
      setGateway('')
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
      const res = await window.harbor.pruneNetworks()
      await refetch()
      addToast({
        title: 'Unused networks pruned',
        description: `Removed ${res.deletedCount} network(s)`,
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

  const removableIds = useMemo(
    () => filtered.filter((n) => !BUILTIN_NETWORKS.has(n.name)).map((n) => n.id),
    [filtered]
  )

  const handleBulkRemove = async (): Promise<void> => {
    const targets = networks.filter((n) => selected.has(n.id) && !BUILTIN_NETWORKS.has(n.name))
    if (targets.length === 0) return
    setBulkBusy(true)
    let removed = 0
    let failed = 0
    try {
      await Promise.all(
        targets.map(async (n) => {
          try {
            await window.harbor.removeNetwork(n.id)
            removed++
          } catch {
            failed++
          }
        })
      )
      await refetch()
      clear()
      addToast({
        title: 'Bulk network removal complete',
        description:
          failed > 0 ? `${removed} removed, ${failed} failed (in use)` : `${removed} network(s) removed`,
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
          <h1 className="text-lg font-semibold text-primary">Networks</h1>
          <p className="text-xs text-secondary">
            Bridge, overlay, and custom isolated networks for container communication.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter networks..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-surface border border-border text-primary placeholder:text-secondary focus:outline-none w-48"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={handlePrune}>
            <Sparkles className="w-3.5 h-3.5" />
            Prune Unused
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Create Network
          </Button>
        </div>
      </div>

      <BulkActionBar count={selectedCount} itemLabel="network" onClear={clear}>
        <Button size="sm" variant="danger" disabled={bulkBusy} onClick={handleBulkRemove}>
          <Trash2 className="w-3.5 h-3.5" />
          Remove Selected
        </Button>
      </BulkActionBar>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Network className="w-6 h-6" />}
          title="No networks found"
          description="Create a custom bridge network to isolate container traffic."
        />
      ) : (
        <div className="rounded-xl bg-surface border border-border overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-sidebar/60 border-b border-border text-secondary">
                <th className="py-2.5 px-4 w-8">
                  <SelectCheckbox
                    checked={isAllSelected(removableIds)}
                    indeterminate={isIndeterminate(removableIds)}
                    disabled={removableIds.length === 0}
                    onChange={() => toggleMany(removableIds)}
                    ariaLabel="Select all removable networks"
                  />
                </th>
                <SortableHeader
                  label="Name"
                  sortKey="name"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <SortableHeader
                  label="Driver / Scope"
                  sortKey="driver"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <SortableHeader
                  label="Subnet"
                  sortKey="subnet"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <SortableHeader
                  label="Attached"
                  sortKey="attached"
                  sort={sort}
                  onSort={handleSort}
                  className="py-2.5 px-4"
                />
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((n) => (
                <tr
                  key={n.id}
                  className={`hover:bg-elevated/35 transition-colors ${
                    isSelected(n.id) ? 'bg-accent-soft/30' : ''
                  }`}
                >
                  <td className="py-3 px-4">
                    <SelectCheckbox
                      checked={isSelected(n.id)}
                      disabled={BUILTIN_NETWORKS.has(n.name)}
                      onChange={() => toggle(n.id)}
                      ariaLabel={`Select ${n.name}`}
                    />
                  </td>
                  <td className="py-3 px-4 font-mono text-primary">
                    {n.name}
                    {n.internal && (
                      <Badge variant="warning" className="ml-2">
                        internal
                      </Badge>
                    )}
                  </td>
                  <td className="py-3 px-4 text-secondary">
                    {n.driver} · {n.scope}
                  </td>
                  <td className="py-3 px-4 font-mono text-secondary">{n.subnet ?? '—'}</td>
                  <td className="py-3 px-4">
                    <Badge variant={n.containers.length > 0 ? 'accent' : 'muted'}>
                      {n.containers.length} container(s)
                    </Badge>
                  </td>
                  <td className="py-3 px-4 text-right space-x-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        const info = await window.harbor.inspectNetwork(n.id)
                        setInspectJson(JSON.stringify(info, null, 2))
                      }}
                      title="Inspect network"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </Button>
                    {!BUILTIN_NETWORKS.has(n.name) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await window.harbor.removeNetwork(n.id)
                            await refetch()
                            addToast({ title: 'Network removed', variant: 'success' })
                          } catch (err) {
                            addToast({
                              title: 'Cannot remove network',
                              description: err instanceof Error ? err.message : String(err),
                              variant: 'danger'
                            })
                          }
                        }}
                        title="Delete network"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-danger" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} title="Create Network" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-secondary mb-1">Network Name</label>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="app-net"
                className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary font-mono"
              />
            </div>
            <div>
              <label className="block text-secondary mb-1">Driver</label>
              <select
                value={driver}
                onChange={(e) => setDriver(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary"
              >
                <option value="bridge">bridge</option>
                <option value="overlay">overlay</option>
                <option value="macvlan">macvlan</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-secondary mb-1">Subnet (optional)</label>
              <input
                value={subnet}
                onChange={(e) => setSubnet(e.target.value)}
                placeholder="172.28.0.0/16"
                className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary font-mono"
              />
            </div>
            <div>
              <label className="block text-secondary mb-1">Gateway (optional)</label>
              <input
                value={gateway}
                onChange={(e) => setGateway(e.target.value)}
                placeholder="172.28.0.1"
                className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={internal}
              onChange={(e) => setInternal(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Internal network (restrict external access)
          </label>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!name.trim()}>
              Create
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(inspectJson)}
        title="Network Inspect"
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
