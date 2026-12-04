// @vitest-environment jsdom

import * as React from 'react'
import { cleanup, render, waitFor } from '@testing-library/react'
import {
  columnFilteringFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  filterFns,
  rowPaginationFeature,
  tableFeatures,
} from '@tanstack/table-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTable } from '../src/useTable'
import type { ColumnDef, PaginationState } from '@tanstack/table-core'

type UrlRow = {
  id: string
  group: 'a' | 'b'
}

const features = tableFeatures({
  columnFilteringFeature,
  rowPaginationFeature,
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  filterFns,
})

// Indexes divisible by 3 (0, 3, 6, 9) match the 'a' filter: four rows, which
// is exactly one page at the default page size of 10.
const data: ReadonlyArray<UrlRow> = Array.from({ length: 12 }, (_, index) => ({
  id: `row-${index}`,
  group: index % 3 === 0 ? 'a' : 'b',
}))

const columns: Array<ColumnDef<typeof features, UrlRow, any>> = [
  { id: 'id', accessorKey: 'id' },
  { id: 'group', accessorKey: 'group', filterFn: 'equalsString' },
]

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('URL-driven out-of-range page with a controlled React table', () => {
  it('renders the filtered first page and writes pageIndex 0 once on first load', async () => {
    const onPaginationChange = vi.fn()

    function UrlPageTable({ initialPageIndex }: { initialPageIndex: number }) {
      // The page index is parsed from the URL and owns the controlled slice.
      const [pagination, setPagination] = React.useState<PaginationState>({
        pageIndex: initialPageIndex,
        pageSize: 10,
      })
      const [columnFilters] = React.useState([{ id: 'group', value: 'a' }])

      const table = useTable(
        {
          features,
          columns,
          data,
          state: { pagination, columnFilters },
          onPaginationChange: (updater) => {
            // A URL-synced parent treats every pagination updater as a write
            // to the URL (and often a refetch); the mock counts dispatches.
            onPaginationChange(updater)
            setPagination(updater)
          },
        },
        (state) => state.pagination,
      )

      const rows = table.getRowModel().rows

      return (
        <div>
          <output data-testid="page-index">{table.state.pageIndex}</output>
          <output data-testid="row-count">{rows.length}</output>
          <ul aria-label="table rows">
            {rows.map((row) => (
              <li key={row.id}>{row.original.id}</li>
            ))}
          </ul>
        </div>
      )
    }

    const view = render(<UrlPageTable initialPageIndex={5} />)

    // The automatic correction is deferred to a microtask after the first
    // pipeline pass; the settled UI must show the corrected first page.
    await waitFor(() => {
      expect(view.getByTestId('page-index').textContent).toBe('0')
    })

    expect(view.getByTestId('row-count').textContent).toBe('4')
    expect(
      view.getAllByRole('listitem').map((item) => item.textContent),
    ).toEqual(['row-0', 'row-3', 'row-6', 'row-9'])

    // On the initial pass only the pagination stage's range guard fires; the
    // filtered stage's first-run hook is skipped, so the controlled parent
    // receives a single synonymous updater (one URL write / request).
    expect(onPaginationChange).toHaveBeenCalledTimes(1)
  })
})
