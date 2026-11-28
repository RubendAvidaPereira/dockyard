import React, { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Crosshair, Search, X } from 'lucide-react'
import type { ContainerSummary } from '@/domain/types'
import { SelectCheckbox } from '@/components/ui/MultiSelect'
import { getContainerColor } from './logColors'

interface ContainerPickerPanelProps {
  containers: ContainerSummary[]
  selectedIds: Set<string>
  onToggleContainer: (id: string) => void
  onToggleGroup: (ids: string[]) => void
  onSelectRunning: () => void
  onSelectAll: () => void
  onClearAll: () => void
  onSoloContainer: (id: string) => void
  soloId: string | null
  autoAttachRunning: boolean
  onToggleAutoAttach: () => void
  mode: 'live' | 'search'
  lineCountsByContainer: Record<string, number>
  errorCountsByContainer: Record<string, number>
}

interface ContainerGroup {
  projectName: string | null
  containers: ContainerSummary[]
}

export const ContainerPickerPanel: React.FC<ContainerPickerPanelProps> = ({
  containers,
  selectedIds,
  onToggleContainer,
  onToggleGroup,
  onSelectRunning,
  onSelectAll,
  onClearAll,
  onSoloContainer,
  soloId,
  autoAttachRunning,
  onToggleAutoAttach,
  mode,
  lineCountsByContainer,
  errorCountsByContainer
}) => {
  const [filter, setFilter] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const groups = useMemo<ContainerGroup[]>(() => {
    const q = filter.trim().toLowerCase()
    const filtered = q
      ? containers.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.image.toLowerCase().includes(q) ||
            (c.composeProject ?? '').toLowerCase().includes(q)
        )
      : containers

    const map = new Map<string, ContainerSummary[]>()
    const standalone: ContainerSummary[] = []

    for (const c of filtered) {
      if (c.composeProject) {
        const list = map.get(c.composeProject) ?? []
        list.push(c)
        map.set(c.composeProject, list)
      } else {
        standalone.push(c)
      }
    }

    const result: ContainerGroup[] = Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([projectName, items]) => ({
        projectName,
        containers: items.sort((a, b) => a.name.localeCompare(b.name))
      }))

    if (standalone.length > 0) {
      result.push({
        projectName: null,
        containers: standalone.sort((a, b) => a.name.localeCompare(b.name))
      })
    }

    return result
  }, [containers, filter])

  return (
    <aside className="w-64 shrink-0 border-r border-border bg-sidebar/50 flex flex-col min-h-0">
      {/* Header */}
      <div className="p-3 border-b border-border space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-secondary">
            Containers ({selectedIds.size}/{containers.length})
          </span>
          <div className="flex items-center gap-1 text-[11px]">
            <button
              onClick={onSelectRunning}
              className="px-1.5 py-0.5 rounded bg-elevated hover:bg-accent-soft text-secondary hover:text-accent transition-colors"
              title="Select all running containers"
            >
              Running
            </button>
            <button
              onClick={onSelectAll}
              className="px-1.5 py-0.5 rounded bg-elevated hover:bg-accent-soft text-secondary hover:text-accent transition-colors"
              title="Select all containers"
            >
              All
            </button>
            <button
              onClick={onClearAll}
              className="px-1.5 py-0.5 rounded bg-elevated hover:bg-danger-soft text-secondary hover:text-danger transition-colors"
              title="Clear selection"
            >
              None
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter containers..."
            className="w-full pl-8 pr-7 py-1 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none focus:ring-1 focus:ring-accent/50"
          />
          {filter && (
            <button
              onClick={() => setFilter('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-secondary hover:text-primary"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {mode === 'live' && (
          <label className="flex items-center gap-2 text-[11px] text-secondary cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoAttachRunning}
              onChange={onToggleAutoAttach}
              className="accent-[var(--accent)]"
            />
            Auto-attach new running
          </label>
        )}
      </div>

      {/* Container List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {groups.length === 0 ? (
          <div className="text-xs text-secondary text-center py-6">No containers match filter</div>
        ) : (
          groups.map((group) => {
            const groupKey = group.projectName ?? '__standalone__'
            const isCollapsed = collapsed[groupKey] ?? false
            const groupIds = group.containers.map((c) => c.id)
            const selectedCount = groupIds.filter((id) => selectedIds.has(id)).length
            const allSelected = groupIds.length > 0 && selectedCount === groupIds.length
            const indeterminate = selectedCount > 0 && selectedCount < groupIds.length

            return (
              <div key={groupKey} className="space-y-0.5">
                <div className="flex items-center gap-1.5 px-1.5 py-1 rounded-md hover:bg-elevated/60">
                  <SelectCheckbox
                    checked={allSelected}
                    indeterminate={indeterminate}
                    onChange={() => onToggleGroup(groupIds)}
                    ariaLabel={`Toggle ${group.projectName ?? 'Standalone'}`}
                  />
                  <button
                    onClick={() =>
                      setCollapsed((prev) => ({ ...prev, [groupKey]: !isCollapsed }))
                    }
                    className="flex items-center gap-1 flex-1 min-w-0 text-left text-[11px] font-semibold text-secondary hover:text-primary"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {group.projectName ? group.projectName : 'Standalone'}
                    </span>
                    <span className="ml-auto text-[10px] font-mono text-secondary/80">
                      {group.containers.length}
                    </span>
                  </button>
                </div>

                {!isCollapsed && (
                  <div className="pl-2 space-y-0.5">
                    {group.containers.map((c) => {
                      const checked = selectedIds.has(c.id)
                      const color = getContainerColor(c.id)
                      const lineCount = lineCountsByContainer[c.id] ?? 0
                      const errCount = errorCountsByContainer[c.id] ?? 0
                      const isSolo = soloId === c.id

                      return (
                        <div
                          key={c.id}
                          className={`group flex items-center gap-1.5 px-1.5 py-1 rounded-md text-xs transition-colors ${
                            checked
                              ? 'bg-elevated/80 text-primary'
                              : 'text-secondary hover:bg-elevated/40 hover:text-primary'
                          }`}
                        >
                          <SelectCheckbox
                            checked={checked}
                            onChange={() => onToggleContainer(c.id)}
                            ariaLabel={`Select ${c.name}`}
                          />
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${color.dotClass}`}
                            title={c.image}
                          />
                          <button
                            onClick={() => onToggleContainer(c.id)}
                            className="flex-1 min-w-0 text-left truncate font-mono text-[11px]"
                            title={`${c.name} (${c.state}) — ${c.image}`}
                          >
                            {c.name}
                          </button>
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              c.state === 'running' ? 'bg-success' : 'bg-secondary/40'
                            }`}
                            title={c.state}
                          />
                          {errCount > 0 && (
                            <span
                              className="px-1 py-0.2 rounded bg-danger-soft text-danger font-mono text-[10px] shrink-0"
                              title={`${errCount} errors`}
                            >
                              {errCount}
                            </span>
                          )}
                          {errCount === 0 && lineCount > 0 && (
                            <span className="text-[10px] font-mono text-secondary/70 shrink-0">
                              {lineCount > 999 ? '999+' : lineCount}
                            </span>
                          )}
                          <button
                            onClick={() => onSoloContainer(c.id)}
                            title={isSolo ? 'Restore previous selection' : 'Solo this container'}
                            className={`p-0.5 rounded transition-opacity shrink-0 ${
                              isSolo
                                ? 'opacity-100 bg-accent-soft text-accent'
                                : 'opacity-0 group-hover:opacity-100 text-secondary hover:text-accent hover:bg-elevated'
                            }`}
                          >
                            <Crosshair className="w-3 h-3" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
}
