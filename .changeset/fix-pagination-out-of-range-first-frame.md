---
'@tanstack/table-core': patch
---

Fix a blank table on the first frame when the initial `pagination.pageIndex`
comes from a URL or external state and is past the last page after filtering.
The paginated row model now performs a range-aware auto-return-to-first-page
check in its `onAfterUpdate` hook: an out-of-range seeded page is corrected on
the first pipeline pass, while valid deep-linked pages and in-range navigation
are left untouched and the slice itself stays a pure slice.
