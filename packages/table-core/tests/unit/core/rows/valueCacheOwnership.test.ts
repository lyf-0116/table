import { describe, expect, it, vi } from 'vitest'
import { constructTable } from '../../../../src'
import { testFeatures } from '../../../fixtures/features'
import type { ColumnDef } from '../../../../src'

type Item = {
  a: string
}

const features = testFeatures({})
const data: Array<Item> = [{ a: 'original' }]

describe('row value cache ownership', () => {
  it('reuses the cached value while the same column instance owns it', () => {
    const accessor = vi.fn((row: Item) => row.a)
    const table = constructTable<typeof features, Item>({
      features,
      data,
      columns: [{ id: 'a', accessorFn: accessor }],
    })
    const row = table.getRowModel().rows[0]!

    expect(row.getValue('a')).toBe('original')

    // Inline cell swap: same id and same accessor fn reference.
    table.setOptions((old) => ({
      ...old,
      columns: [{ id: 'a', accessorFn: accessor, cell: () => 'x' }],
    }))

    expect(row.getValue('a')).toBe('original')
    expect(accessor).toHaveBeenCalledTimes(1)
  })

  it('recomputes when the accessor function is replaced', () => {
    const accessorV1 = vi.fn((row: Item) => row.a)
    const accessorV2 = vi.fn(() => 'recomputed')
    const table = constructTable<typeof features, Item>({
      features,
      data,
      columns: [{ id: 'a', accessorFn: accessorV1 }],
    })
    const row = table.getRowModel().rows[0]!

    expect(row.getValue('a')).toBe('original')

    table.setOptions((old) => ({
      ...old,
      columns: [{ id: 'a', accessorFn: accessorV2 }],
    }))

    expect(row.getValue('a')).toBe('recomputed')
    expect(accessorV1).toHaveBeenCalledTimes(1)
    expect(accessorV2).toHaveBeenCalledTimes(1)
    // Subsequent reads hit the new owner's cache.
    expect(row.getValue('a')).toBe('recomputed')
    expect(accessorV2).toHaveBeenCalledTimes(1)
  })

  it('recomputes unique values when the owning column is replaced', () => {
    const getUniqueValuesV1 = vi.fn(() => ['v1'])
    const getUniqueValuesV2 = vi.fn(() => ['v2'])
    const columnsV1: Array<ColumnDef<typeof features, Item, any>> = [
      {
        id: 'a',
        accessorFn: (row) => row.a,
        getUniqueValues: getUniqueValuesV1,
      },
    ]
    const table = constructTable<typeof features, Item>({
      features,
      data,
      columns: columnsV1,
    })
    const row = table.getRowModel().rows[0]!

    expect(row.getUniqueValues<string>('a')).toEqual(['v1'])

    table.setOptions((old) => ({
      ...old,
      columns: [
        {
          id: 'a',
          accessorFn: (row) => `${row.a}-2`,
          getUniqueValues: getUniqueValuesV2,
        },
      ],
    }))

    expect(row.getUniqueValues<string>('a')).toEqual(['v2'])
    expect(getUniqueValuesV1).toHaveBeenCalledTimes(1)
    expect(getUniqueValuesV2).toHaveBeenCalledTimes(1)
  })

  it('does not revive a stale cache entry when the column disappears and returns', () => {
    const accessor = vi.fn((row: Item) => row.a)
    const table = constructTable<typeof features, Item>({
      features,
      data,
      columns: [{ id: 'a', accessorFn: accessor }],
    })
    const row = table.getRowModel().rows[0]!
    expect(row.getValue('a')).toBe('original')

    table.setOptions((old) => ({ ...old, columns: [] }))
    expect(row.getValue('a')).toBeUndefined()

    table.setOptions((old) => ({
      ...old,
      columns: [{ id: 'a', accessorFn: accessor }],
    }))

    // The recreated instance must recompute rather than trust the stale entry.
    expect(row.getValue('a')).toBe('original')
    expect(accessor).toHaveBeenCalledTimes(2)
  })
})
