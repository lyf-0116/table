---
'@tanstack/table-core': patch
---

Speed up multi-column sorting on large tables by precomputing per-row sort
values once per sort instead of re-reading and re-normalizing them on every
comparison (a 3-column sort of 50k rows drops from ~150ms to under 60ms), and
add `autoPruneRowSelection` so selected rows that fall out of the filtered
row model are automatically deselected (enabled by default for client-side
tables; stays off with `manualFiltering`/`manualPagination`). Row and cell
instances remain stable across sort toggles, and pagination over sorted and
filtered rows is covered by a combination test matrix to guarantee pages
never duplicate or skip rows.
