import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui'

export function useMultiSelect<T extends string = string>() {
  const [selected, setSelected] = useState<Set<T>>(() => new Set())

  const toggle = useCallback((id: T) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }, [])

  const toggleMany = useCallback((ids: T[]) => {
    setSelected((prev) => {
      const next = new Set(prev)
      const allSelected = ids.length > 0 && ids.every((id) => next.has(id))
      if (allSelected) {
        for (const id of ids) next.delete(id)
      } else {
        for (const id of ids) next.add(id)
      }
      return next
    })
  }, [])

  const clear = useCallback(() => {
    setSelected(new Set())
  }, [])

  const isSelected = useCallback((id: T) => selected.has(id), [selected])

  const isAllSelected = useCallback(
    (ids: T[]) => ids.length > 0 && ids.every((id) => selected.has(id)),
    [selected]
  )

  const isIndeterminate = useCallback(
    (ids: T[]) => {
      const count = ids.filter((id) => selected.has(id)).length
      return count > 0 && count < ids.length
    },
    [selected]
  )

  const selectedIds = useMemo(() => Array.from(selected), [selected])

  return {
    selected,
    selectedIds,
    count: selected.size,
    toggle,
    toggleMany,
    clear,
    isSelected,
    isAllSelected,
    isIndeterminate
  }
}

interface SelectCheckboxProps {
  checked: boolean
  indeterminate?: boolean
  disabled?: boolean
  onChange: () => void
  ariaLabel?: string
}

export const SelectCheckbox: React.FC<SelectCheckboxProps> = ({
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  ariaLabel
}) => {
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate && !checked
    }
  }, [indeterminate, checked])

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      aria-label={ariaLabel}
      className="w-3.5 h-3.5 rounded border-border accent-[var(--accent)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
    />
  )
}

interface BulkActionBarProps {
  count: number
  itemLabel: string
  onClear: () => void
  children: React.ReactNode
}

export const BulkActionBar: React.FC<BulkActionBarProps> = ({
  count,
  itemLabel,
  onClear,
  children
}) => {
  if (count === 0) return null

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-accent-soft border border-accent/40 text-xs">
      <div className="flex items-center gap-2.5">
        <span className="font-semibold text-primary">
          {count} {itemLabel}
          {count === 1 ? '' : 's'} selected
        </span>
        <Button size="sm" variant="ghost" onClick={onClear} title="Clear selection">
          <X className="w-3.5 h-3.5" />
          Clear
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  )
}
