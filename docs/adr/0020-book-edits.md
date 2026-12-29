# ADR-0020 — Protect book edits against concurrent changes

- **Status** Accepted
- **Date** 2026-12-27
- **Deciders** Project maintainers

## Context

The edit form saves a whole book, including the shelf and each copy's status.
If two staff members open it at once, a later shelf edit could clear an earlier
report that a copy is missing. Restoring a backup can also invalidate open forms.

## Decision

The form carries a version calculated from a fixed sequence of book fields,
including the assigned copy codes, copy statuses and current restore revision.
Both stores compare the submitted version with the current record while holding
the write lock. FileStore uses its serialized mutation and MariaDB uses the
locked configuration and record rows in one transaction. A missing or stale
version returns HTTP 409 with the latest form for review.

The store checks current loans separately. Staff may increase the copy count,
but cannot remove copies with an assigned code or a borrowing history. Scanning
an unavailable copy gives immediate feedback. Confirmation checks it again
in case someone has changed its status in the meantime.

## Alternatives considered

A persisted revision counter would require a new database migration and a
backfill. A library-wide counter would interrupt unrelated edits.

## Consequences

Each check reads just the book fields already loaded for editing. The token
requires no schema change and survives a restart. Concurrent changes to
different fields on the same book require staff to review and reapply the
second edit. Include future editable fields in the version calculation.

## Verification and follow-up

- [Browser form tests](../../test/app.test.js) cover two open tabs, missing
  versions, restore and an intervening checkout.
- [Storage tests](../../test/storage-contract.test.js) race two edits on
  FileStore and on separate MariaDB pools.
- [Circulation tests](../../test/circulation.test.js) check both scan and
  confirmation for blocked copies.

## References

- [ADR-0006, copy-specific circulation](0006-copy-specific-scan-circulation.md)
- [ADR-0018, copy statuses and shelf](0018-simple-copy-status.md)
