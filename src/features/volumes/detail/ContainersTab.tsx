import React, { useMemo, useState } from 'react'
import { Box, FolderTree, Terminal } from 'lucide-react'
import type { VolumeContainerRef } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import {
  compareBooleans,
  compareStrings,
  sortRows,
  toggleSort,
  type SortDirection,
  type SortState
} from '@/utils/tableSort'
import { Badge, Button, EmptyState } from '@/components/ui'
import { SortableHeader } from '@/components/ui/SortableHeader'

type ContainerSortKey = 'name' | 'state' | 'destination' | 'mode'

const CONTAINER_DEFAULT_SORT_DIR: Record<ContainerSortKey, SortDirection> = {
  name: 'asc',
  state: 'asc',
  destination: 'asc',
  mode: 'desc'
}

const CONTAINER_COMPARATORS: Record<
  ContainerSortKey,
  (a: VolumeContainerRef, b: VolumeContainerRef) => number
> = {
  name: (a, b) => compareStrings(a.name, b.name),
  state: (a, b) => compareStrings(a.state, b.state),
  destination: (a, b) => compareStrings(a.destination, b.destination),
  mode: (a, b) => compareBooleans(a.rw, b.rw)
}

interface ContainersTabProps {
  containers: VolumeContainerRef[]
}

export const ContainersTab: React.FC<ContainersTabProps> = ({ containers }) => {
  const { openContainerDetail, openContainerFiles, openContainerTerminal } = useAppStore()
  const [sort, setSort] = useState<SortState<ContainerSortKey> | null>(null)

  const sortedContainers = useMemo(
    () => sortRows(containers, sort, CONTAINER_COMPARATORS),
    [containers, sort]
  )

  const handleSort = (key: ContainerSortKey): void => {
    setSort((prev) => toggleSort(prev, key, CONTAINER_DEFAULT_SORT_DIR[key]))
  }

  if (containers.length === 0) {
    return (
      <div className="p-6">
        <EmptyState
          icon={<Box className="w-6 h-6" />}
          title="No attached containers"
          description="This volume is not currently mounted by any container. You can still browse, edit, or open a terminal in the Data and Terminal tabs."
        />
      </div>
    )
  }

  return (
    <div className="p-6 overflow-y-auto h-full">
      <div className="rounded-xl bg-surface border border-border overflow-hidden">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-sidebar/60 border-b border-border text-secondary">
              <SortableHeader
                label="Container"
                sortKey="name"
                sort={sort}
                onSort={handleSort}
                className="py-2.5 px-4"
              />
              <SortableHeader
                label="State"
                sortKey="state"
                sort={sort}
                onSort={handleSort}
                className="py-2.5 px-4"
              />
              <SortableHeader
                label="Mount Destination"
                sortKey="destination"
                sort={sort}
                onSort={handleSort}
                className="py-2.5 px-4"
              />
              <SortableHeader
                label="Mode"
                sortKey="mode"
                sort={sort}
                onSort={handleSort}
                className="py-2.5 px-4"
              />
              <th className="py-2.5 px-4 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sortedContainers.map((c) => (
              <tr key={c.id} className="hover:bg-elevated/35 transition-colors">
                <td
                  className="py-3 px-4 cursor-pointer"
                  onClick={() => openContainerDetail(c.id, 'logs')}
                >
                  <div className="font-medium text-primary">{c.name}</div>
                  <div className="text-[11px] font-mono text-secondary">
                    {c.image} · {c.shortId}
                  </div>
                </td>
                <td className="py-3 px-4">
                  <Badge
                    variant={
                      c.state === 'running'
                        ? 'success'
                        : c.state === 'paused'
                          ? 'warning'
                          : 'muted'
                    }
                  >
                    {c.state}
                  </Badge>
                </td>
                <td className="py-3 px-4 font-mono text-primary">{c.destination}</td>
                <td className="py-3 px-4">
                  <Badge variant={c.rw ? 'success' : 'warning'}>{c.rw ? 'RW' : 'RO'}</Badge>
                </td>
                <td className="py-3 px-4 text-right space-x-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openContainerFiles(c.id, c.destination)}
                  >
                    <FolderTree className="w-3.5 h-3.5" />
                    Files at Mount
                  </Button>
                  {c.state === 'running' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openContainerTerminal(c.id, c.destination)}
                    >
                      <Terminal className="w-3.5 h-3.5 text-accent" />
                      Terminal
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
