# ADR-0006: Copy-specific scan circulation with explicit confirmation

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Project maintainers
- **Amended by:** [ADR-0008](0008-arena-b-ui.md) for public catalog visibility, installer demo checkout eligibility, and reporting

## Context

The catalog stores bibliographic records and an aggregate copy count. An ISBN identifies a title, so treating it as a physical barcode for a multi-copy title can check in the wrong member’s loan. The desk needs real transactions without a full item inventory or a storage migration.

## Decision

- A member has a name and unique normalized card code (`A–Z`, digits, `-`, `_`). Start checkout by scanning the card or choosing the member from the staff directory. Return starts with the book and looks up its active loan.
- Address each copy by a stable `<record-id>:<copy-number>` code, with numbers starting at 1, bounded by the imported copy count. The catalog shows these codes (the first five plus the full valid number range) and availability. Accept a normalized ISBN only when it uniquely identifies a one-copy book. Unknown, ambiguous, and out-of-range codes never mutate state. Permanent physical barcode registration and printing are separate work.
- Show the exact book, copy, and member before saving. The short-lived confirmation binds these targets and, on return, the exact open loan ID. Checkout also binds the copy’s loan-history count; an old preview cannot create a loan after an intervening checkout/return. Successful POSTs redirect to a GET, and repeated confirmations do not create or close another loan. All desk and member actions require staff login and signed form/confirmation values.
- Use one active loan per copy, retain returns in history, and assign a fixed 14-day duration. Store timestamps in UTC; display dates in WIB. Profiles do not change loan rules in this slice.
- Retain the existing FileStore and MySQL store. FileStore writes circulation and restore in the same serialized, atomic replacement path and remains single-process. SQL uses InnoDB, a config-row lock for circulation versus restore, and unique keys for card codes and active copies. Related lists and SQL backups read a consistent snapshot. A persisted internal revision changes on restore and invalidates outstanding forms and previews, including across restart or another SQL pool.
- Backups add `members` and `loans`. Reject orphaned references, invalid copies or dates, and duplicate active loans before replacing data. Old backups omit both arrays and restore them as empty. The internal revision is not exported. Do not run an older writer against a circulation-enabled database; preserve a current backup before rollback.
- After installation, signed-out `/` is an Arena-themed public landing page (library profile, contact and visiting details, staff sign-in). Dashboard, member details, circulation, backups, and catalog management are staff-only. The uninstalled root still goes to the installer. Public OPAC search and live reports were outside this decision and are covered by ADR-0008.

## Alternatives considered

- **Use ISBN as the only barcode:** fast to adopt but unsafe when multiple copies exist.
- **Introduce a full item and barcode table now:** supports inventory workflows but would require labeling and migration before trying the desk. Derived copy IDs leave room for a later explicit item model.
- **Commit directly on scan:** one fewer keypress, but offers no check against the wrong scanned card/code or an ambiguous selection.

## Verification and follow-up

`bun test` exercises the staff boundary, real HTTP form flow, scan errors, replay/stale confirmations, file persistence, and validation/restore. Set `CIRCULATION_TEST_MYSQL_URL` to a dedicated empty disposable database to exercise the MySQL adapter, including a two-pool checkout race. Production hosting, physical scanner hardware, inventory labels, renewals, holds, and fines remain unverified or out of scope.
