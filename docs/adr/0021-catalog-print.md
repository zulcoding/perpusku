# ADR-0021: Page the live catalog and print labels in searchable batches

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** Project maintainers
- **Amends:** [ADR-0011](0011-code128-print-labels.md) on print limits and barcode selection

## Context

A library can import 5,000 titles in one upload. The old catalog returned every matching card in the same response. A public request also fetched the full member directory and every returned loan from MariaDB. The print view stopped at 600 labels or cards, leaving no way to reach later entries.

## Decision

- Show 36 matches per catalog page. Apply visibility, filters and sort order before slicing. Use the record ID as the final sort key. Page links retain the search term, collection type, exact category, DDC class, availability and year sort. Submitting a fresh search starts on page one.
- Show the shelf location on catalog cards, book detail and copy labels. Only staff can see copy identifiers or print pages.
- Keep the 48-title theme preview limit and its existing size checks.
- Read the MariaDB catalog and active copy numbers under repeatable read. The landing page also requests a member count. The label and member-card pages each request only their own list. Check the restore revision before serving each view. Adapters without this projection can use the existing circulation snapshot.
- Render at most 60 barcodes per print batch, with links to previous and next batches. When a title straddles a page boundary, start the next page at the next copy. Sort titles by title then ID, and members by name then code.
- Staff can search by title, author, ISBN or copy code on the label page and by name or card code on the member page. For one replacement, use the link under a label or card. Imported codes print as stored. A generated `recordId:copyNumber` still finds the same physical copy.

## Alternatives considered

Increasing the 600-item cap would still leave some copies unreachable and would require large inline SVG pages. Moving all filtering to SQL would require matching the existing Indonesian sort order, DDC handling and copy availability rules across stores.

## Consequences

A browser renders a bounded set of cards and barcodes. Search and sorting still process the entire catalog in memory, and the category list can grow with the number of distinct classifications. Revisit database-side filtering after measuring a real library. Separate page requests can observe edits between batches, so staff should finish a large print run before reorganizing the collection.

## Verification and follow-up

- `test/catalog-print.test.js` checks 5,000 titles, stable pagination, escaped public shelves, filter retention, imported and generated codes, and the 601st label and member card.
- `test/mariadb-adapter.test.js` checks projected results with simultaneous active and returned history. Use a dedicated empty test database.
- Check printed Code 128 labels with the library's own printer and scanner before a large run.

## References

- [SLiMS barcode selection and printing](https://slims.web.id/docs/user-guide/Modules/Bibliography/Barcode%20Printing/)
- [ADR-0006](0006-copy-specific-scan-circulation.md)
- [ADR-0018](0018-simple-copy-status.md)
