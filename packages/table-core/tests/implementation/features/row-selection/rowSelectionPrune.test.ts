import { describe, expect, it } from 'vitest'
import {
  columnFilteringFeature,
  constructTable,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFns,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
} from '../../../../src'
import { testFeatures } from '../../../fixtures/features'
import type { ColumnDef } from '../../../../src'

type OrderRow = {
  id: number
  dept: string
  status: string
}

const features = testFeatures({
  rowSelectionFeature,
  rowSortingFeature,
  columnFilteringFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns,
  filterFns,
})

const columns: Array<ColumnDef<typeof features, OrderRow, any>> = [
  { accessorKey: 'dept', id: 'dept' },
  { accessorKey: 'status', id: 'status' },
]

const depts = ['eng', 'sales', 'ops']
const statuses = ['active', 'paused']

function makeData(count: number): Array<OrderRow> {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    dept: depts[i % depts.length]!,
    status: statuses[i % statuses.length]!,
  }))
}

function makeTable(
  data: Array<OrderRow>,
  options?: {
    manualFiltering?: boolean
    manualPagination?: boolean
    autoPruneRowSelection?: boolean
  },
) {
  return constructTable<typeof features, OrderRow>({
    features,
    data,
    columns,
    getRowId: (row) => String(row.id),
    ...(options?.manualFiltering !== undefined
      ? { manualFiltering: options.manualFiltering }
      : {}),
    ...(options?.manualPagination !== undefined
      ? { manualPagination: options.manualPagination }
      : {}),
    ...(options?.autoPruneRowSelection !== undefined
      ? { autoPruneRowSelection: options.autoPruneRowSelection }
      : {}),
    initialState: {
      pagination: { pageIndex: 0, pageSize: 50 },
    },
  })
}

// The prune pass is scheduled like the other row-model auto resets: it runs
// on a microtask after the filtered row model recomputes.
async function flushAutoResets() {
  await Promise.resolve()
}

function selectedIds(table: ReturnType<typeof makeTable>) {
  return Object.keys(table.atoms.rowSelection.get()).sort(
    (a, b) => Number(a) - Number(b),
  )
}

describe('autoPruneRowSelection', () => {
  it('drops rows that fall out of the filtered model when filters change', async () => {
    const table = makeTable(makeData(300))
    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.toggleAllRowsSelected(true)
    expect(selectedIds(table)).toHaveLength(100)

    table.setColumnFilters([{ id: 'dept', value: 'sales' }])
    table.getFilteredRowModel()
    await flushAutoResets()

    // Every selected row was an 'eng' row; none may survive as an invisible
    // selection.
    expect(selectedIds(table)).toHaveLength(0)
  })

  it('keeps still-visible selections and never re-selects manually deselected rows', async () => {
    const table = makeTable(makeData(300))
    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.toggleAllRowsSelected(true)

    // Manually deselect two rows that stay visible under the next filter.
    table.getRow('0', true).toggleSelected(false)
    table.getRow('3', true).toggleSelected(false)
    expect(selectedIds(table)).toHaveLength(98)

    // Widen the filter: all previously visible rows remain visible.
    table.setColumnFilters([])
    table.getFilteredRowModel()
    await flushAutoResets()

    const ids = selectedIds(table)
    // The 98 surviving selections are kept; no invisible or deselected row
    // is added back.
    expect(ids).toHaveLength(98)
    expect(ids).not.toContain('0')
    expect(ids).not.toContain('3')
  })

  it('does not resurrect pruned rows when they become visible again', async () => {
    const table = makeTable(makeData(300))
    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.toggleAllRowsSelected(true)

    table.setColumnFilters([{ id: 'dept', value: 'sales' }])
    table.getFilteredRowModel()
    await flushAutoResets()
    expect(selectedIds(table)).toHaveLength(0)

    // The 'eng' rows are visible again, but their selection was pruned and
    // stays pruned.
    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.getFilteredRowModel()
    await flushAutoResets()
    expect(selectedIds(table)).toHaveLength(0)
  })

  it('keeps selections on other pages; only filtered-out rows are pruned', async () => {
    const table = makeTable(makeData(300))
    table.toggleAllRowsSelected(true)
    expect(selectedIds(table)).toHaveLength(300)

    table.setColumnFilters([{ id: 'status', value: 'active' }])
    table.getFilteredRowModel()
    await flushAutoResets()

    expect(selectedIds(table)).toHaveLength(150)
    expect(selectedIds(table).every((id) => Number(id) % 2 === 0)).toBe(true)
  })

  it('is a no-op when nothing is selected', async () => {
    const table = makeTable(makeData(100))
    const before = table.atoms.rowSelection.get()

    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.getFilteredRowModel()
    await flushAutoResets()

    // No state write happens, so the selection reference is untouched.
    expect(table.atoms.rowSelection.get()).toBe(before)
  })

  it('does not prune under manualFiltering', async () => {
    const table = makeTable(makeData(300), { manualFiltering: true })
    table.toggleAllRowsSelected(true)

    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.getFilteredRowModel()
    await flushAutoResets()

    expect(selectedIds(table)).toHaveLength(300)
  })

  it('does not prune under manualPagination', async () => {
    const table = makeTable(makeData(300), { manualPagination: true })
    table.toggleAllRowsSelected(true)

    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.getFilteredRowModel()
    await flushAutoResets()

    expect(selectedIds(table)).toHaveLength(300)
  })

  it('respects autoPruneRowSelection: false', async () => {
    const table = makeTable(makeData(300), { autoPruneRowSelection: false })
    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.toggleAllRowsSelected(true)

    table.setColumnFilters([{ id: 'dept', value: 'sales' }])
    table.getFilteredRowModel()
    await flushAutoResets()

    expect(selectedIds(table)).toHaveLength(100)
  })
})
