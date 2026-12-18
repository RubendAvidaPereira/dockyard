import React from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import type { SortState } from '@/utils/tableSort'

interface SortableHeaderProps<K extends string> {
  label: string
  sortKey: K
  sort: SortState<K> | null
  onSort: (key: K) => void
  align?: 'left' | 'right'
  className?: string
}

export function SortableHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
  className = ''
}: SortableHeaderProps<K>): React.ReactElement {
  const active = sort?.key === sortKey
  const ariaSort = active
    ? sort.direction === 'asc'
      ? 'ascending'
      : 'descending'
    : 'none'

  return (
    <th
      aria-sort={ariaSort}
      className={`font-medium ${align === 'right' ? 'text-right' : 'text-left'} ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`group inline-flex items-center gap-1 select-none transition-colors hover:text-primary focus:outline-none focus-visible:text-primary ${
          align === 'right' ? 'flex-row-reverse' : ''
        } ${active ? 'text-primary' : ''}`}
      >
        <span>{label}</span>
        {active ? (
          sort.direction === 'asc' ? (
            <ArrowUp className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
          ) : (
            <ArrowDown className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
          )
        ) : (
          <ArrowUpDown
            className="w-3 h-3 text-muted opacity-50 group-hover:opacity-100 shrink-0 transition-opacity"
            aria-hidden="true"
          />
        )}
      </button>
    </th>
  )
}
