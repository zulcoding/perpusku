# ADR 0023 · Import existing physical labels

**Accepted** · Extends [the title importer](0004-book-import-and-sample-data.md), [copy-specific circulation](0006-copy-specific-scan-circulation.md) and [print selection](0021-catalog-print.md).

## Context

Many libraries have already labeled each physical copy. A title importer that deduplicates by ISBN will skip a second row for that title. Keeping printed barcodes avoids relabeling an entire collection.

## Decision

When the input includes a barcode column, validate all rows as individual copies. Group by normalized ISBN, falling back to normalized title and author. Require consistent bibliographic metadata and a shared shelf within the group. Preserve original case and order in the nullable JSON column `records.copy_codes` added by migration 3. The first array entry identifies copy 1. Only the front of the sequence can carry imported labels. Additional copies use generated codes. Generated codes continue working for every copy.

Codes use 1–64 ASCII characters, start with a letter or number and may contain periods, slashes, hyphens or underscores. Reserve ISBN-shaped scans and the colon separator. Compare codes case-insensitively. Reject malformed CSV quoting, conflicting non-empty metadata aliases, ambiguous matches and duplicate codes before inserting new titles. Use exactly one barcode column. Under the same configuration lock used for circulation and restore, recheck existing titles and labels. Repeating the same labeled rows skips those copies when the labels match in order, even if their case differs. Retries do not change the stored labels. Changing labeled holdings requires an explicit future inventory workflow. Preserve codes through edits and backup recovery.

Reject repeated JSON property names within an object before importing any rows, including names written with equivalent JSON escapes. Check the original text after syntax validation because the parsed object retains only the last value. Distinct metadata aliases still follow the non-empty value rule.

Validate imported label scans against the ASCII alphabet before comparing case, so `Aß-1` never selects `ASS-1`. When a collection has imported labels, the camera accepts their format alongside generated codes and ISBNs. The server still resolves the actual copy before confirmation.

## Alternatives and consequences

A dedicated item table makes per-copy locations and indexing easier, but requires a migration for every existing physical copy. The ordered array suits a single shelf per title and requires the application to maintain uniqueness across records. All writers must use the store. Item import reads existing records and holds the write lock for the batch. Import during quiet periods. The title importer retains incremental commits. See [ADR 0003](0003-slims-inlislite-reference.md) for the separate work required to support specific external export formats.

## Verification

[Item tests](../../test/item-import.test.js) cover conflicts, concurrent imports, repeated uploads, display, checkout selection and preservation through restore. The [release test](../../scripts/check-release.js) borrows the second labeled copy and returns it after a fresh deployment and after staff recovery.
