import { makeObjectMap } from '../../utils'
import { orderLeafColumns } from '../featureStubs'
import { constructColumn, resolveColumnParts } from './constructColumn'
import type { Table_Internal } from '../../types/Table'
import type { CellData, RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type {
  ColumnDef,
  ColumnDefResolved,
  GroupColumnDef,
} from '../../types/ColumnDef'
import type { Column } from '../../types/Column'

/**
 * Decides whether two resolved accessors describe the same value source.
 *
 * Accessor keys compare by value; accessor functions compare by reference.
 * Switching between the two accessor kinds, or replacing an accessor function,
 * means cached row values were computed by a different accessor and must be
 * discarded, so the column is treated as a new instance.
 */
function isSameAccessor<TFeatures extends TableFeatures, TData extends RowData>(
  previous: Column<TFeatures, TData, unknown>,
  nextAccessorKey: unknown,
  nextAccessorFn: unknown,
): boolean {
  const previousDef = previous.columnDef as ColumnDefResolved<{}, TData>

  if (nextAccessorKey !== undefined) {
    return (
      previousDef.accessorKey !== undefined &&
      previousDef.accessorKey === nextAccessorKey
    )
  }

  if (nextAccessorFn !== undefined) {
    return (
      previousDef.accessorKey === undefined &&
      previous.accessorFn === nextAccessorFn
    )
  }

  return (
    previousDef.accessorKey === undefined && previous.accessorFn === undefined
  )
}

/**
 * Determines whether an incoming def resolves to the same column instance.
 *
 * Identity requires the same id, the same depth, and the same accessor.
 * Inline `cell`/`header`/`footer` templates change on every render and are
 * deliberately ignored: matching columns are updated in place instead of
 * being rebuilt, keeping rows, cells, and per-column memos stable.
 */
function isSameColumn<TFeatures extends TableFeatures, TData extends RowData>(
  previous: Column<TFeatures, TData, unknown>,
  nextId: string,
  depth: number,
  nextAccessorKey: unknown,
  nextAccessorFn: unknown,
): boolean {
  return (
    previous.id === nextId &&
    previous.depth === depth &&
    isSameAccessor(previous, nextAccessorKey, nextAccessorFn)
  )
}

type ReconcileResult<TFeatures extends TableFeatures, TData extends RowData> = {
  columns: Array<Column<TFeatures, TData, unknown>>
  /**
   * Whether any column instance was replaced, which invalidates header
   * instances paired with the old tree. Def-only updates on reused columns
   * do not set this flag.
   */
  changed: boolean
}

/**
 * Def keys that only describe rendering. Swapping these templates must not
 * invalidate row value/aggregate caches because they never affect computed
 * values.
 */
const RENDER_ONLY_COLUMN_DEF_KEYS = ['cell', 'header', 'footer'] as const

/**
 * Whether a reused column's computation-relevant def changed.
 *
 * Render-only templates are ignored; every other def field (for example
 * `aggregationFn`, `getUniqueValues`, or feature options) forces cached
 * derived values to recompute. The accessor itself is already covered by
 * column identity, so a match here guarantees an identical accessor.
 */
function hasComputationalDefChange<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  previous: ColumnDef<TFeatures, TData, unknown>,
  next: ColumnDefResolved<{}, TData>,
): boolean {
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)])

  for (const key of keys) {
    if ((RENDER_ONLY_COLUMN_DEF_KEYS as ReadonlyArray<string>).includes(key)) {
      continue
    }
    if (
      (previous as unknown as Record<string, unknown>)[key] !==
      (next as unknown as Record<string, unknown>)[key]
    ) {
      return true
    }
  }

  return false
}

/**
 * Drops per-instance memoized state from a reused column.
 *
 * The column object survives reconciliation, but lazy `_memo_*` getters and
 * feature caches (for example resolved aggregation fns) were computed from
 * the previous `columnDef`. The version only bumps when a computation-relevant
 * def field changed, so render-only template swaps keep row value caches warm.
 * Clearing the lazy memos forces recomputation against the adopted def while
 * keeping the instance, and therefore row/cell identity, stable.
 */
function invalidateColumnInstanceState<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  column: Column<TFeatures, TData, unknown>,
  nextColumnDef: ColumnDefResolved<{}, TData>,
): void {
  // Render-only template swaps leave every computed value and per-column
  // memo valid, so the instance keeps all of its state. A computation-relevant
  // def change bumps the version (invalidating row/aggregate cache owners) and
  // clears lazy memos/feature caches derived from the previous def.
  if (hasComputationalDefChange(column.columnDef, nextColumnDef)) {
    column._version++
    const keys = Object.keys(column)
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      if (key.startsWith('_memo_') || key.endsWith('Cache')) {
        delete (column as unknown as Record<string, unknown>)[key]
      }
    }
  }
}

function reconcileColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnDefs: ReadonlyArray<ColumnDef<TFeatures, TData, unknown>>,
  previousColumns: ReadonlyArray<Column<TFeatures, TData, unknown>> | undefined,
  parent: Column<TFeatures, TData, unknown> | undefined,
  depth: number,
): ReconcileResult<TFeatures, TData> {
  let changed = previousColumns?.length !== columnDefs.length
  const columns = new Array<Column<TFeatures, TData, unknown>>(
    columnDefs.length,
  )

  for (let i = 0; i < columnDefs.length; i++) {
    if (!(i in columnDefs)) {
      continue
    }

    const columnDef = columnDefs[i]!
    const resolvedParts = resolveColumnParts(table, columnDef)
    const previous = previousColumns?.[i]
    const groupingColumnDef = columnDef as GroupColumnDef<
      TFeatures,
      TData,
      unknown
    >
    const hasChildDefs = !!groupingColumnDef.columns

    if (
      previous &&
      isSameColumn(
        previous,
        resolvedParts.id,
        depth,
        resolvedParts.resolvedColumnDef.accessorKey,
        resolvedParts.accessorFn,
      )
    ) {
      const children = hasChildDefs
        ? reconcileColumns(
            table,
            groupingColumnDef.columns!,
            previous.columns,
            previous,
            depth + 1,
          )
        : { columns: previous.columns, changed: false }

      if (children.changed) {
        changed = true
      }

      // Reuse the instance but adopt the latest def/accessor so header and
      // cell template swaps take effect without rebuilding the column tree.
      invalidateColumnInstanceState(previous, resolvedParts.resolvedColumnDef)
      previous.columnDef = resolvedParts.resolvedColumnDef as ColumnDef<
        TFeatures,
        TData,
        unknown
      >
      previous.accessorFn = resolvedParts.accessorFn
      previous.parent = parent
      previous.columns = children.columns
      columns[i] = previous
      continue
    }

    changed = true
    const column = constructColumn(
      table,
      columnDef,
      depth,
      parent,
      resolvedParts,
    )

    column.columns = hasChildDefs
      ? reconcileColumns(
          table,
          groupingColumnDef.columns!,
          undefined,
          column,
          depth + 1,
        ).columns
      : []
    columns[i] = column
  }

  return { columns, changed }
}

/**
 * Flattens this column and every descendant column into a single array.
 *
 * Group columns appear before their child columns, which matches the normalized
 * column hierarchy produced during table construction.
 *
 * @example
 * ```ts
 * const flatColumns = column_getFlatColumns(column)
 * ```
 */
export function column_getFlatColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column<TFeatures, TData, TValue>,
): Array<Column<TFeatures, TData, TValue>> {
  return [column, ...column.columns.flatMap((col) => col.getFlatColumns())]
}

/**
 * Collects the terminal leaf columns below this column.
 *
 * Group columns return their ordered descendants. Non-group columns return an
 * array containing only the column itself.
 *
 * @example
 * ```ts
 * const leafColumns = column_getLeafColumns(column)
 * ```
 */
export function column_getLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column<TFeatures, TData, TValue>,
): Array<Column<TFeatures, TData, TValue>> {
  if (column.columns.length) {
    const leafColumns = column.columns.flatMap(
      (col) => col.getLeafColumns(), // recursive
    )

    return orderLeafColumns(column.table, leafColumns)
  }

  return [column]
}

/**
 * Merges built-in, feature, and user default column definitions.
 *
 * Built-in defaults provide a header and fallback cell renderer, feature
 * defaults can add feature-specific column options, and
 * `options.defaultColumn` wins last.
 *
 * @example
 * ```ts
 * const defaultColumn = table_getDefaultColumnDef(table)
 * ```
 */
export function table_getDefaultColumnDef<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
): Partial<ColumnDef<TFeatures, TData, unknown>> {
  return {
    header: (props) => {
      const resolvedColumnDef = props.header.column
        .columnDef as ColumnDefResolved<{}, TData>

      if (resolvedColumnDef.accessorKey) {
        return resolvedColumnDef.accessorKey
      }

      if (resolvedColumnDef.accessorFn) {
        return resolvedColumnDef.id
      }

      return null
    },
    cell: (props) => props.renderValue<any>()?.toString?.() ?? null,
    ...Object.values(table._features).reduce((obj, feature) => {
      return Object.assign(obj, feature.getDefaultColumnDef?.())
    }, {}),
    ...table.options.defaultColumn,
  } as Partial<ColumnDef<TFeatures, TData, unknown>>
}

/**
 * Normalizes `options.columns` into the table's nested column tree.
 *
 * Columns are reconciled against the previous tree. A column is reused when
 * its id, depth, and accessor still match, even if inline `cell`/`header`
 * templates are new references. Replacing an accessor or moving a column to
 * another depth constructs a fresh instance. When the whole tree keeps the
 * same instances, the previous array reference is returned so downstream
 * memos stay idle.
 *
 * @example
 * ```ts
 * const columns = table_getAllColumns(table)
 * ```
 */
export function table_getAllColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
): Array<Column<TFeatures, TData, unknown>> {
  const previousTree = table._columnTree
  const result = reconcileColumns(
    table,
    table.options.columns,
    previousTree,
    undefined,
    0,
  )

  if (previousTree && !result.changed) {
    return previousTree
  }

  table._columnTree = result.columns
  return result.columns
}

/**
 * Flattens every table column, including group columns and leaf columns.
 *
 * Use this when parent/group columns must be included in addition to data leaf
 * columns.
 *
 * @example
 * ```ts
 * const flatColumns = table_getAllFlatColumns(table)
 * ```
 */
export function table_getAllFlatColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
): Array<Column<TFeatures, TData, unknown>> {
  return table.getAllColumns().flatMap((column) => column.getFlatColumns())
}

/**
 * Builds an id lookup for every flat column in the table.
 *
 * Group columns and leaf columns are included. Later columns with the same id
 * replace earlier entries.
 *
 * @example
 * ```ts
 * const columnsById = table_getAllFlatColumnsById(table)
 * ```
 */
export function table_getAllFlatColumnsById<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
): Record<string, Column<TFeatures, TData, unknown>> {
  const result = makeObjectMap<Column<TFeatures, TData, unknown>>()
  const flatColumns = table.getAllFlatColumns()
  for (let i = 0; i < flatColumns.length; i++) {
    const column = flatColumns[i]!
    result[column.id] = column
  }
  return result
}

/**
 * Collects all terminal leaf columns in their current table order.
 *
 * Column ordering features can reorder the collected leaves before the result
 * is returned.
 *
 * @example
 * ```ts
 * const leafColumns = table_getAllLeafColumns(table)
 * ```
 */
export function table_getAllLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
): Array<Column<TFeatures, TData, unknown>> {
  const leafColumns = table.getAllColumns().flatMap(
    (c) => c.getLeafColumns(), // recursive
  )
  return orderLeafColumns(table, leafColumns)
}

/**
 * Builds an id lookup for terminal leaf columns only.
 *
 * Parent/group columns are excluded, making this lookup appropriate for row
 * cells and feature state keyed by data columns.
 *
 * @example
 * ```ts
 * const leavesById = table_getAllLeafColumnsById(table)
 * ```
 */
export function table_getAllLeafColumnsById<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
): Record<string, Column<TFeatures, TData, unknown>> {
  const result = makeObjectMap<Column<TFeatures, TData, unknown>>()
  const leafColumns = table.getAllLeafColumns()
  for (let i = 0; i < leafColumns.length; i++) {
    const column = leafColumns[i]!
    result[column.id] = column
  }
  return result
}

/**
 * Looks up a column by id from the flat column map.
 *
 * The lookup can return group columns or leaf columns. In development, a
 * missing id logs a warning to help catch stale column references.
 *
 * @example
 * ```ts
 * const column = table_getColumn(table, 'firstName')
 * ```
 */
export function table_getColumn<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
): Column<TFeatures, TData, unknown> | undefined {
  const column = table.getAllFlatColumnsById()[columnId]

  if (process.env.NODE_ENV === 'development' && !column) {
    console.warn(`[Table] Column with id '${columnId}' does not exist.`)
  }

  return column
}
