export type SortDirection = 'asc' | 'desc'

export interface SortState<K extends string> {
  key: K
  direction: SortDirection
}

export function toggleSort<K extends string>(
  current: SortState<K> | null,
  key: K,
  defaultDirection: SortDirection = 'asc'
): SortState<K> | null {
  if (current?.key !== key) {
    return { key, direction: defaultDirection }
  }
  if (current.direction === defaultDirection) {
    return { key, direction: defaultDirection === 'asc' ? 'desc' : 'asc' }
  }
  return null
}

const stringCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
})

export function compareStrings(a?: string | null, b?: string | null): number {
  const sa = a ?? ''
  const sb = b ?? ''
  if (sa === sb) return 0
  if (!sa) return -1
  if (!sb) return 1
  return stringCollator.compare(sa, sb)
}

export function compareNumbers(a?: number | null, b?: number | null): number {
  const aMissing = a === null || a === undefined || Number.isNaN(a)
  const bMissing = b === null || b === undefined || Number.isNaN(b)
  if (aMissing && bMissing) return 0
  if (aMissing) return -1
  if (bMissing) return 1
  return a - b
}

export function compareBooleans(a: boolean, b: boolean): number {
  return Number(a) - Number(b)
}

export function compareIsoDates(a?: string | null, b?: string | null): number {
  const ta = a ? Date.parse(a) : NaN
  const tb = b ? Date.parse(b) : NaN
  const aMissing = Number.isNaN(ta)
  const bMissing = Number.isNaN(tb)
  if (aMissing && bMissing) return 0
  if (aMissing) return -1
  if (bMissing) return 1
  return ta - tb
}

export function sortRows<T, K extends string>(
  rows: readonly T[],
  sort: SortState<K> | null,
  comparators: Record<K, (a: T, b: T) => number>
): T[] {
  if (!sort) return [...rows]
  const comparator = comparators[sort.key]
  const factor = sort.direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => comparator(a, b) * factor)
}
