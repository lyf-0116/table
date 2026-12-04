import { describe, expect, it } from 'vitest'
import {
  aggregationFns,
  columnGroupingFeature,
  constructTable,
  createGroupedRowModel,
  rowAggregationFeature,
} from '../../../../src'
import { testFeatures } from '../../../../tests/fixtures/features'
import type { ColumnDef } from '../../../../src'

type Sale = {
  status: string
  amount: number
}

const features = testFeatures({
  rowAggregationFeature,
  columnGroupingFeature,
  groupedRowModel: createGroupedRowModel(),
  aggregationFns,
})

const data: Array<Sale> = [
  { status: 'a', amount: 10 },
  { status: 'a', amount: 20 },
]

describe('grouped row value cache ownership', () => {
  it('recomputes the inherited grouping value when the column is replaced', () => {
    const columnsV1: Array<ColumnDef<typeof features, Sale, any>> = [
      { accessorKey: 'status', id: 'status' },
      { accessorKey: 'amount', id: 'amount' },
    ]
    const table = constructTable<typeof features, Sale>({
      features,
      data,
      columns: columnsV1,
      initialState: { grouping: ['status'] },
    })

    const groupRow = table.getGroupedRowModel().rows[0]!
    expect(groupRow.getValue('status')).toBe('a')

    // Same id, new accessor function: the column instance is replaced, so the
    // grouped row must not return the value cached under the old column.
    table.setOptions((old) => ({
      ...old,
      columns: [
        { id: 'status', accessorFn: () => 'recomputed-status' },
        { accessorKey: 'amount', id: 'amount' },
      ],
    }))

    const rebuiltGroupRow = table.getGroupedRowModel().rows[0]!
    expect(rebuiltGroupRow.getValue('status')).toBe('recomputed-status')
    expect(rebuiltGroupRow._valuesCacheColumns?.['status']?.column).toBe(
      table.getColumn('status'),
    )
  })
})
