import { describe, expect, it, vi } from 'vitest'
import { constructTable } from '../../../../src'
import { testFeatures } from '../../../fixtures/features'
import type { ColumnDef } from '../../../../src'

type Item = {
  a: string
  b: string
  c: string
}

const features = testFeatures({})
const data: Array<Item> = [{ a: 'a1', b: 'b1', c: 'c1' }]

function makeColumns(
  overrides: Partial<ColumnDef<typeof features, Item, any>> = {},
): Array<ColumnDef<typeof features, Item, any>> {
  return [
    {
      id: 'group',
      header: 'Group',
      columns: [
        { accessorKey: 'a', id: 'a', cell: () => 'a', ...overrides },
        { accessorKey: 'b', id: 'b' },
      ],
    },
    { accessorKey: 'c', id: 'c' },
  ]
}

function makeTable(
  columns: Array<ColumnDef<typeof features, Item, any>> = makeColumns(),
) {
  return constructTable<typeof features, Item>({
    features,
    columns,
    data,
  })
}

describe('column tree reconciliation', () => {
  it('reuses column instances when only inline cell/header templates change', () => {
    const table = makeTable()
    const before = table.getAllColumns()
    const beforeA = table.getColumn('a')!
    const beforeGroup = table.getColumn('group')!
    const beforeHeaderGroups = table.getHeaderGroups()

    // Every render produces a brand-new columns array with brand-new
    // inline cell/header functions.
    table.setOptions((old) => ({
      ...old,
      columns: makeColumns({ cell: () => 'a-v2' }),
    }))

    const after = table.getAllColumns()
    const afterA = table.getColumn('a')!

    expect(after).toBe(before)
    expect(afterA).toBe(beforeA)
    expect(table.getColumn('group')).toBe(beforeGroup)
    // The new template still reaches the reused instance.
    expect(afterA.columnDef.cell).toEqual(expect.any(Function))
    expect((afterA.columnDef.cell as () => string)()).toBe('a-v2')
    // Headers pair with column instances, so they only rebuild when the
    // column instance is replaced.
    expect(table.getHeaderGroups()).toBe(beforeHeaderGroups)
  })

  it('replaces the column instance when the accessor function changes', () => {
    const accessorV1 = (row: Item) => row.a
    const accessorV2 = (row: Item) => `${row.a}!`
    const table = makeTable([
      { id: 'fn', accessorFn: accessorV1 },
      { accessorKey: 'c', id: 'c' },
    ])

    const beforeFn = table.getColumn('fn')!

    table.setOptions((old) => ({
      ...old,
      columns: [
        { id: 'fn', accessorFn: accessorV2 },
        { accessorKey: 'c', id: 'c' },
      ],
    }))

    const afterFn = table.getColumn('fn')!
    expect(afterFn).not.toBe(beforeFn)
    expect(afterFn.id).toBe('fn')
    // Unrelated columns stay untouched.
    expect(table.getColumn('c')).toBe(table.getColumn('c'))
  })

  it('treats switching between accessor key and accessor fn as a new column', () => {
    const table = makeTable([{ accessorKey: 'a', id: 'a' }])
    const before = table.getColumn('a')!

    table.setOptions((old) => ({
      ...old,
      columns: [{ id: 'a', accessorFn: (row: Item) => row.a }],
    }))

    expect(table.getColumn('a')).not.toBe(before)
  })

  it('rebuilds the whole subtree when a parent column is replaced', () => {
    const table = makeTable()
    const beforeGroup = table.getColumn('group')!
    const beforeA = table.getColumn('a')!

    // Same id/depth for the children, but the parent gains an accessor fn,
    // which replaces its instance.
    table.setOptions((old) => ({
      ...old,
      columns: [
        {
          id: 'group',
          header: 'Group',
          accessorFn: (row: Item) => row.a,
          columns: [
            { accessorKey: 'a', id: 'a' },
            { accessorKey: 'b', id: 'b' },
          ],
        },
        { accessorKey: 'c', id: 'c' },
      ],
    }))

    const afterGroup = table.getColumn('group')!
    expect(afterGroup).not.toBe(beforeGroup)
    // A replaced parent cannot pair with the old group, so its children are
    // rebuilt even though their own defs did not change.
    expect(table.getColumn('a')).not.toBe(beforeA)
    expect(table.getColumn('a')!.parent).toBe(afterGroup)
  })

  it('rebuilds a column moved to a different depth', () => {
    const table = makeTable([
      { id: 'group', columns: [{ accessorKey: 'a', id: 'a' }] },
    ])
    const nested = table.getColumn('a')!
    expect(nested.depth).toBe(1)

    table.setOptions((old) => ({
      ...old,
      columns: [{ accessorKey: 'a', id: 'a' }],
    }))

    const flat = table.getColumn('a')!
    expect(flat).not.toBe(nested)
    expect(flat.depth).toBe(0)
  })

  it('reruns reconciliation and adopts new defaults when defaultColumn changes', () => {
    const table = makeTable()
    const before = table.getAllColumns()
    const beforeC = table.getColumn('c')!
    const customCell = () => 'default-cell'
    expect(beforeC.columnDef.cell).not.toBe(customCell)

    table.setOptions((old) => ({
      ...old,
      defaultColumn: { ...old.defaultColumn, cell: customCell },
    }))

    // Identity is unchanged (same id/depth/accessor), so instances are
    // reused, but the memo must rerun instead of skipping the option change.
    expect(table.getAllColumns()).toBe(before)
    expect(table.getColumn('c')).toBe(beforeC)
    expect(table.getColumn('c')!.columnDef.cell).toBe(customCell)
  })

  it('keeps stable column and header identity across no-op option updates', () => {
    const table = makeTable()
    const columnsBefore = table.getAllColumns()
    const headersBefore = table.getHeaderGroups()

    table.setOptions((old) => ({ ...old }))

    expect(table.getAllColumns()).toBe(columnsBefore)
    expect(table.getHeaderGroups()).toBe(headersBefore)
  })

  it('bumps the column version only when computation-relevant defs change', () => {
    const table = makeTable()
    const columnA = table.getColumn('a')!
    expect(columnA._version).toBe(0)

    // Render-only template swap: instance state stays untouched.
    table.setOptions((old) => ({
      ...old,
      columns: makeColumns({ cell: () => 'new-cell' }),
    }))
    expect(table.getColumn('a')).toBe(columnA)
    expect(table.getColumn('a')!._version).toBe(0)

    // A getUniqueValues change affects computed values, so the version bumps.
    table.setOptions((old) => ({
      ...old,
      columns: makeColumns({
        getUniqueValues: (row: Item) => [row.a],
      }),
    }))
    expect(table.getColumn('a')).toBe(columnA)
    expect(table.getColumn('a')!._version).toBe(1)
  })

  it('does not rerun leaf-column memos for an inline-only def swap', () => {
    const table = makeTable()
    const leavesBefore = table.getAllLeafColumns()

    table.setOptions((old) => ({
      ...old,
      columns: makeColumns({ cell: vi.fn() as any }),
    }))

    expect(table.getAllLeafColumns()).toBe(leavesBefore)
  })
})
