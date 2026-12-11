import { describe, expect, it } from 'vitest'
import {
  columnFilteringFeature,
  constructTable,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFns,
  rowPaginationFeature,
  rowSortingFeature,
  sortFns,
} from '../../../../src'
import { testFeatures } from '../../../fixtures/features'
import type { ColumnDef, SortingState } from '../../../../src'
import type { ColumnFiltersState } from '../../../../src/features/column-filtering/columnFilteringFeature.types'

type OrderRow = {
  id: number
  dept: string
  status: string
  age: number
  name: string
}

const features = testFeatures({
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
  { accessorKey: 'age', id: 'age' },
  { accessorKey: 'name', id: 'name' },
]

const depts = ['eng', 'sales', 'ops', 'hr', 'fin']
const statuses = ['active', 'paused', 'gone']

// Deterministic data with heavy ties on every sortable column, so
// multi-column sorts exercise the tiebreak paths.
function makeData(count: number): Array<OrderRow> {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    dept: depts[i % depts.length]!,
    status: statuses[(i * 7) % statuses.length]!,
    age: (i * 13) % 60,
    name: `person-${i}`,
  }))
}

function makeTable(data: Array<OrderRow>, pageSize: number) {
  return constructTable<typeof features, OrderRow>({
    features,
    data,
    columns,
    getRowId: (row) => String(row.id),
    initialState: {
      pagination: { pageIndex: 0, pageSize },
    },
  })
}

const sortingCases: Array<SortingState> = [
  [],
  [{ id: 'dept', desc: false }],
  [{ id: 'dept', desc: true }],
  [{ id: 'age', desc: false }],
  [{ id: 'age', desc: true }],
  [{ id: 'name', desc: false }],
  [
    { id: 'dept', desc: false },
    { id: 'age', desc: true },
  ],
  [
    { id: 'dept', desc: true },
    { id: 'status', desc: false },
    { id: 'age', desc: false },
  ],
  [
    { id: 'status', desc: false },
    { id: 'dept', desc: true },
    { id: 'age', desc: true },
    { id: 'name', desc: false },
  ],
]

const filterCases: Array<ColumnFiltersState> = [
  [],
  [{ id: 'dept', value: 'eng' }],
  [{ id: 'status', value: 'active' }],
  [{ id: 'age', value: [20, 40] }],
  [
    { id: 'dept', value: 'sales' },
    { id: 'status', value: 'paused' },
  ],
  [
    { id: 'dept', value: 'ops' },
    { id: 'status', value: 'gone' },
    { id: 'name', value: 'person-10' },
  ],
  [{ id: 'name', value: 'matches-nothing' }],
]

const pageSizes = [1, 7, 50, 333]

describe('pagination consistency under sorting and filtering', () => {
  it('pages partition the pre-paginated rows exactly for every sort/filter/page-size combination', () => {
    const data = makeData(2000)
    let combinations = 0

    for (const pageSize of pageSizes) {
      const table = makeTable(data, pageSize)

      for (const sorting of sortingCases) {
        for (const columnFilters of filterCases) {
          table.setSorting(sorting)
          table.setColumnFilters(columnFilters)
          combinations++

          const expectedRows = table.getPrePaginatedRowModel().rows
          const expectedIds = expectedRows.map((row) => row.id)

          // Counts always describe the filtered rows, never the full data.
          expect(table.getRowCount()).toBe(expectedRows.length)
          expect(table.getPageCount()).toBe(
            Math.ceil(expectedRows.length / pageSize),
          )

          // Walk every page and collect what it shows.
          const pagedIds: Array<string> = []
          const pageCount = table.getPageCount()
          for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
            table.setPageIndex(pageIndex)
            const pageRows = table.getPaginatedRowModel().rows
            expect(pageRows.length).toBeGreaterThan(0)
            expect(pageRows.length).toBeLessThanOrEqual(pageSize)
            for (const row of pageRows) {
              pagedIds.push(row.id)
            }
          }

          // No duplicates, no gaps, exact order: the pages concatenated are
          // precisely the pre-pagination row order.
          expect(pagedIds).toEqual(expectedIds)
        }
      }
    }

    // Guard against the matrix silently shrinking.
    expect(combinations).toBe(
      pageSizes.length * sortingCases.length * filterCases.length,
    )
    expect(combinations).toBeGreaterThan(200)
  })

  it('holds for 50k rows with stacked multi-column sorts and filters', () => {
    const pageSize = 50
    const table = makeTable(makeData(50000), pageSize)

    table.setSorting([
      { id: 'dept', desc: false },
      { id: 'age', desc: true },
      { id: 'name', desc: false },
    ])
    table.setColumnFilters([
      { id: 'dept', value: 'eng' },
      { id: 'status', value: 'active' },
    ])

    const expectedIds = table
      .getPrePaginatedRowModel()
      .rows.map((row) => row.id)
    expect(table.getRowCount()).toBe(expectedIds.length)

    const pagedIds: Array<string> = []
    const pageCount = table.getPageCount()
    expect(pageCount).toBe(Math.ceil(expectedIds.length / pageSize))
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
      table.setPageIndex(pageIndex)
      for (const row of table.getPaginatedRowModel().rows) {
        pagedIds.push(row.id)
      }
    }
    expect(pagedIds).toEqual(expectedIds)
  })

  it('returns to a non-empty page after a filter shrinks the row count', async () => {
    const table = makeTable(makeData(50000), 50)

    // Sit on the last page of the unfiltered data.
    table.setPageIndex(table.getPageCount() - 1)
    expect(table.getPaginatedRowModel().rows.length).toBeGreaterThan(0)

    // Filter down to a fraction of the rows; the auto reset must move the
    // table back to a valid, non-empty page instead of stranding the user
    // on an empty out-of-range page.
    table.setColumnFilters([{ id: 'dept', value: 'eng' }])
    table.getFilteredRowModel()
    await Promise.resolve()

    const pageCount = table.getPageCount()
    const pageIndex = table.atoms.pagination.get().pageIndex
    expect(pageIndex).toBeLessThan(pageCount)
    expect(table.getPaginatedRowModel().rows.length).toBeGreaterThan(0)
  })
})
