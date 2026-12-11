import {
  copyInstancePropertiesWithoutMemos,
  skipFirstRun,
  tableMemo,
} from '../../utils'
import { autoResetPageIndex } from '../../core/featureStubs'
import { column_getCanSort, column_getSortFn } from './rowSortingFeature.utils'
import type { Column_Internal } from '../../types/Column'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { CreatedSortFn, SortFn } from './rowSortingFeature.types'
import type { RowData, TransformDataValueFn } from '../../types/type-utils'

/**
 * Creates a memoized sorted row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 *
 * Register the sorting functions you use with the `sortFns` slot on the
 * `features` option:
 * `tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns: { alphanumeric: sortFn_alphanumeric } })`.
 * Importing individual `sortFn_*` functions keeps unused built-ins out of
 * your bundle; sorting functions passed directly to the `sortFn` column
 * option need no registration at all.
 */
export function createSortedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return tableMemo({
      feature: 'rowSortingFeature',
      table,
      fnName: 'table.getSortedRowModel',
      memoDeps: () => [
        table.atoms.sorting?.get(),
        table.getPreSortedRowModel(),
      ],
      fn: () => _createSortedRowModel(table),
      onAfterUpdate: skipFirstRun(() => autoResetPageIndex(table)),
    })
  }
}

function _createSortedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
  const preSortedRowModel = table.getPreSortedRowModel()
  const sorting = table.atoms.sorting?.get()

  if (!preSortedRowModel.rows.length || !sorting?.length) {
    return preSortedRowModel
  }

  const sortedFlatRows: Array<Row<TFeatures, TData>> = []

  // Filter out sortings that correspond to non existing columns
  const availableSorting = sorting.filter((sort) => {
    const column = table.getColumn(sort.id)
    return column ? column_getCanSort(column) : false
  })

  if (!availableSorting.length) {
    return preSortedRowModel
  }

  // Resolve each active sort into parallel arrays once per model build. The
  // comparator then runs over precomputed per-row values instead of calling
  // `row.getValue` (and `resolveDataValue` normalizers) once per comparison,
  // which is what makes large multi-column sorts affordable.
  const sortIds: Array<string> = []
  const sortDirections: Array<number> = []
  const sortUndefineds: Array<false | -1 | 1 | 'first' | 'last' | undefined> =
    []
  // Column accessors hoisted out of the per-row loop; reading values through
  // `row.getValue` would pay a memoized `table.getColumn` dispatch per row.
  const sortAccessorFns: Array<
    Column_Internal<TFeatures, TData>['accessorFn'] | undefined
  > = []
  // Created sort fns (all built-ins) expose a value-level comparator through
  // `sort`; plain custom fns only accept rows and are called as-is.
  const valueSortFns: Array<CreatedSortFn<TFeatures, TData>['sort'] | null> = []
  const rowSortFns: Array<SortFn<TFeatures, TData> | null> = []
  const valueResolvers: Array<TransformDataValueFn | undefined> = []

  for (let i = 0; i < availableSorting.length; i++) {
    const sortEntry = availableSorting[i]!
    const column: Column_Internal<TFeatures, TData> | undefined =
      table.getColumn(sortEntry.id)
    if (!column) {
      continue
    }

    const sortFn = column_getSortFn(column) as CreatedSortFn<TFeatures, TData> &
      SortFn<TFeatures, TData>
    const valueSortFn = typeof sortFn.sort === 'function' ? sortFn.sort : null

    sortIds.push(sortEntry.id)
    // Fold desc and invertSorting into a single sign multiplier.
    sortDirections.push(
      (sortEntry.desc ? -1 : 1) * (column.columnDef.invertSorting ? -1 : 1),
    )
    sortUndefineds.push(column.columnDef.sortUndefined)
    sortAccessorFns.push(column.accessorFn)
    valueSortFns.push(valueSortFn)
    rowSortFns.push(valueSortFn ? null : sortFn)
    valueResolvers.push(valueSortFn ? sortFn.resolveDataValue : undefined)
  }

  if (!sortIds.length) {
    return preSortedRowModel
  }

  const sortCount = sortIds.length

  const sortData = (
    rows: Array<Row<TFeatures, TData>>,
  ): {
    rows: Array<Row<TFeatures, TData>>
    changed: boolean
  } => {
    const rowCount = rows.length

    // Precompute each sort column's raw values once per row. Columns with a
    // value-level comparator also get their resolved (normalized) values
    // computed once, instead of on every comparison.
    const rawValues: Array<Array<unknown> | null> = new Array(sortCount)
    const resolvedValues: Array<Array<unknown> | null> = new Array(sortCount)
    for (let s = 0; s < sortCount; s++) {
      const valueSortFn = valueSortFns[s]
      if (!valueSortFn && !sortUndefineds[s]) {
        rawValues[s] = null
        resolvedValues[s] = null
        continue
      }
      const columnId = sortIds[s]!
      const accessorFn = sortAccessorFns[s]
      const values: Array<unknown> = new Array(rowCount)
      if (!accessorFn) {
        // Display columns have no accessor; row_getValue returns undefined
        // without caching.
        values.fill(undefined)
      } else {
        for (let i = 0; i < rowCount; i++) {
          const row = rows[i]!
          // Mirror row_getValue's cache semantics with the column lookup
          // hoisted out of the loop. `_valuesCache` is null-prototype, so
          // `in` is a safe own-key check.
          const valuesCache = row._valuesCache
          if (columnId in valuesCache) {
            values[i] = valuesCache[columnId]
          } else {
            const value = accessorFn(row.original, row.index)
            valuesCache[columnId] = value
            values[i] = value
          }
        }
      }
      rawValues[s] = values
      if (valueSortFn) {
        const resolveDataValue = valueResolvers[s]
        if (resolveDataValue) {
          const resolved: Array<unknown> = new Array(rowCount)
          for (let i = 0; i < rowCount; i++) {
            resolved[i] = resolveDataValue(values[i])
          }
          resolvedValues[s] = resolved
        } else {
          resolvedValues[s] = values
        }
      } else {
        resolvedValues[s] = null
      }
    }

    const compareRowIndexes = (indexA: number, indexB: number) => {
      for (let s = 0; s < sortCount; s++) {
        const sortUndefined = sortUndefineds[s]

        let sortInt = 0

        // All sorting ints should always return in ascending order
        if (sortUndefined) {
          const raw = rawValues[s]!
          const aUndefined = raw[indexA] === undefined
          const bUndefined = raw[indexB] === undefined

          if (aUndefined && bUndefined) {
            continue
          }

          if (aUndefined || bUndefined) {
            if (sortUndefined === 'first') return aUndefined ? -1 : 1
            if (sortUndefined === 'last') return aUndefined ? 1 : -1
            sortInt = aUndefined ? sortUndefined : -sortUndefined
          }
        }

        if (sortInt === 0) {
          const valueSortFn = valueSortFns[s]
          if (valueSortFn) {
            const resolved = resolvedValues[s]!
            sortInt = valueSortFn(
              resolved[indexA],
              resolved[indexB],
              rows[indexA]!,
              rows[indexB]!,
              sortIds[s]!,
            )
          } else {
            sortInt = rowSortFns[s]!(rows[indexA]!, rows[indexB]!, sortIds[s]!)
          }
        }

        // If sorting is non-zero, take care of desc and inversion
        if (sortInt !== 0) {
          return sortInt * sortDirections[s]!
        }
      }

      return rows[indexA]!.index - rows[indexB]!.index
    }

    // Sort an index permutation and gather rows from it, so the comparator
    // only ever reads precomputed arrays.
    const order: Array<number> = new Array(rowCount)
    for (let i = 0; i < rowCount; i++) {
      order[i] = i
    }
    order.sort(compareRowIndexes)

    const sortedData: Array<Row<TFeatures, TData>> = new Array(rowCount)
    let changed = false
    for (let i = 0; i < rowCount; i++) {
      const sourceIndex = order[i]!
      sortedData[i] = rows[sourceIndex]!
      if (sourceIndex !== i) {
        changed = true
      }
    }

    // If there are sub-rows, sort them. Clone only rows that need mutation
    // (i.e. have subRows) so we don't corrupt the source row model.
    for (let i = 0; i < rowCount; i++) {
      const row = sortedData[i]!

      // Take this row's slot before descending, so a parent stays ahead of
      // its own sub-rows in flatRows.
      const flatIndex = sortedFlatRows.length
      sortedFlatRows.push(row)

      if (row.subRows.length) {
        const sortedSubRows = sortData(row.subRows)

        if (sortedSubRows.changed) {
          // Preserve prototype chain so methods like getValue() remain accessible
          const cloned = Object.create(Object.getPrototypeOf(row))
          copyInstancePropertiesWithoutMemos(cloned, row)
          cloned.subRows = sortedSubRows.rows
          sortedData[i] = cloned
          sortedFlatRows[flatIndex] = cloned
          changed = true
        }
      }
    }

    return { rows: sortedData, changed }
  }

  return {
    rows: sortData(preSortedRowModel.rows).rows,
    flatRows: sortedFlatRows,
    rowsById: preSortedRowModel.rowsById,
  }
}
