import { describe, expect, it } from 'vitest'
import {
  compareBooleans,
  compareIsoDates,
  compareNumbers,
  compareStrings,
  sortRows,
  toggleSort
} from '../src/utils/tableSort'

describe('toggleSort', () => {
  it('cycles asc -> desc -> null for default asc columns', () => {
    const s1 = toggleSort(null, 'name', 'asc')
    expect(s1).toEqual({ key: 'name', direction: 'asc' })

    const s2 = toggleSort(s1, 'name', 'asc')
    expect(s2).toEqual({ key: 'name', direction: 'desc' })

    const s3 = toggleSort(s2, 'name', 'asc')
    expect(s3).toBeNull()
  })

  it('cycles desc -> asc -> null for default desc columns', () => {
    const s1 = toggleSort(null, 'size', 'desc')
    expect(s1).toEqual({ key: 'size', direction: 'desc' })

    const s2 = toggleSort(s1, 'size', 'desc')
    expect(s2).toEqual({ key: 'size', direction: 'asc' })

    const s3 = toggleSort(s2, 'size', 'desc')
    expect(s3).toBeNull()
  })

  it('switches immediately to new column default direction', () => {
    const s1 = toggleSort({ key: 'name', direction: 'asc' }, 'created', 'desc')
    expect(s1).toEqual({ key: 'created', direction: 'desc' })
  })
})

describe('comparators', () => {
  it('compareStrings handles numeric-aware case-insensitive ordering and missing values', () => {
    expect(compareStrings('app-2', 'app-10')).toBeLessThan(0)
    expect(compareStrings('Alpha', 'alpha')).toBe(0)
    expect(compareStrings(undefined, 'a')).toBeLessThan(0)
    expect(compareStrings('a', null)).toBeGreaterThan(0)
    expect(compareStrings(undefined, '')).toBe(0)
  })

  it('compareNumbers handles nullish and NaN safely', () => {
    expect(compareNumbers(10, 20)).toBeLessThan(0)
    expect(compareNumbers(20, 10)).toBeGreaterThan(0)
    expect(compareNumbers(undefined, 0)).toBeLessThan(0)
    expect(compareNumbers(NaN, null)).toBe(0)
  })

  it('compareBooleans orders false before true', () => {
    expect(compareBooleans(false, true)).toBeLessThan(0)
    expect(compareBooleans(true, false)).toBeGreaterThan(0)
    expect(compareBooleans(true, true)).toBe(0)
  })

  it('compareIsoDates compares valid timestamps and orders missing dates first', () => {
    expect(compareIsoDates('2025-01-01T00:00:00Z', '2026-01-01T00:00:00Z')).toBeLessThan(0)
    expect(compareIsoDates(undefined, '2025-01-01T00:00:00Z')).toBeLessThan(0)
    expect(compareIsoDates('invalid', null)).toBe(0)
  })
})

describe('sortRows', () => {
  const rows = [
    { name: 'db', size: 300 },
    { name: 'api', size: 100 },
    { name: 'web', size: 200 }
  ]

  const comparators = {
    name: (a: (typeof rows)[number], b: (typeof rows)[number]) => compareStrings(a.name, b.name),
    size: (a: (typeof rows)[number], b: (typeof rows)[number]) => compareNumbers(a.size, b.size)
  }

  it('returns a shallow copy preserving order when sort is null', () => {
    const result = sortRows(rows, null, comparators)
    expect(result).toEqual(rows)
    expect(result).not.toBe(rows)
  })

  it('sorts ascending and descending without mutating the source array', () => {
    const asc = sortRows(rows, { key: 'name', direction: 'asc' }, comparators)
    expect(asc.map((r) => r.name)).toEqual(['api', 'db', 'web'])
    expect(rows.map((r) => r.name)).toEqual(['db', 'api', 'web'])

    const desc = sortRows(rows, { key: 'size', direction: 'desc' }, comparators)
    expect(desc.map((r) => r.size)).toEqual([300, 200, 100])
  })
})
