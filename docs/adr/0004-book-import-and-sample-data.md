# ADR-0004: Administrative catalog import and explicit sample data

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Project maintainers

## Context

Libraries need a practical way to bootstrap a catalog without adding every title through individual forms. The feature must work on constrained hosting, avoid heavy spreadsheet dependencies, tolerate common Indonesian headers, provide useful partial-failure feedback, and preserve imported metadata in backups. Demonstration data is useful for evaluation but must not be confused with operational records or weaken installer security.

## Decision

Offer authenticated-administrator import through CSV and JSON using the fields `judul,pengarang,penerbit,tahun,isbn,klasifikasi,eksemplar`, with documented English aliases. Parse and validate in application code without a heavy import dependency. Limit each request to 2 MB and 5,000 rows, normalize values, validate ISBN checksums and numeric ranges, and write valid records in chunks of 100.

Detect duplicates by normalized ISBN when present, otherwise by normalized title plus author. Return totals for input, valid, inserted, skipped, and invalid rows, with bounded detail. Every chunk uses the same session fence captured before reading the upload ([ADR-0009](0009-multi-theme-presentation.md#staff-sign-out)). If that fence expires before the next chunk, return HTTP 409 with counts for committed rows and unprocessed valid rows. The browser form shows the summary directly rather than redirecting to a staff page that may no longer be accessible. Preserve all imported metadata in backup/restore and expose it to catalog search.

Provide a separate, clearly labeled action that seeds 20 realistic Indonesian sample books through the same validation and duplicate path. The installer's sample-data control may only prefill fields; it never bypasses password checks, bootstrap validation, authentication, or the atomic install lock. Do not describe the generic importer as a SLiMS importer without tested format compatibility.

## Alternatives considered

### Spreadsheet library and XLSX upload

This is convenient for some users, but adds a large dependency and a more complex attack and compatibility surface. CSV is broadly exportable from spreadsheet tools.

### All-or-nothing import transaction

Atomic rejection is simple, but one malformed row can block thousands of otherwise usable records. Row-level reporting better fits administrative cleanup.

### Insert without duplicate checks

This is faster to implement but makes retrying imports unsafe and quickly degrades catalog quality.

### Seed data automatically during installation

Automatic seeding obscures which records are real and increases cleanup work. An explicit authenticated action is safer and repeatable.

## Consequences

### Positive

- Catalogs can be bootstrapped with common, portable formats.
- Bounded requests and chunks suit constrained hosting.
- Retry behavior is predictable because duplicates are skipped.
- Backup/restore provides a portable representation of imported books.

### Negative and risks

- CSV dialect support is intentionally limited compared with full spreadsheet software.
- In-memory parsing still means the 2 MB limit is operationally important.
- Duplicate heuristics can merge legitimate editions sharing an ISBN or title/author.
- Partial success requires administrators to inspect the report and correct source rows.

## Verification and follow-up

- Test BOM, quoted values, delimiters, malformed input, aliases, limits, validation boundaries, duplicate keys, chunking, authentication, search, seed idempotence, and backup round trips.
- Add an ADR if XLSX, MARC, SLiMS, INLISLite, or asynchronous imports are introduced.

## References

- `src/book-import.js`
- `src/app.js`
- `src/store.js`
- `test/app.test.js`
- ADR-0003
