---
'@tanstack/table-core': patch
---

Reuse column instances across `options.columns` updates instead of rebuilding
the whole column tree on every render.

Columns now reconcile against the previous tree and keep their instance when
the id, depth, and accessor are unchanged, so inline `cell`/`header` template
swaps no longer recreate columns, headers, and cells. Replacing an accessor,
moving a column to another depth, or replacing a parent column constructs a
fresh instance. Reused columns carry a version that bumps only when a
computation-relevant def changes; row value, unique-value, and grouped-row
aggregation caches track the owning column instance and version, so they
recompute when the accessor or aggregation definition changes while render-only
template swaps keep the caches warm. Memos that previously keyed off the raw
`options.columns` array now follow the reconciled column tree, and
`getAllColumns` also recomputes when `defaultColumn` changes.
