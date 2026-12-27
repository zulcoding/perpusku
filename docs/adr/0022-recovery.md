# ADR-0022: Staff backup and recovery on shared hosting

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

An operator with only a browser needs to save a portable copy and recognize which library, accounts and loans a restore would replace. Another staff member can still lend a book while the operator reviews the file. A deployment directory may disappear during an update.

## Decision

- Keep `GET /api/backup` as a staff-only JSON export. Send a dated attachment with caching disabled. The file contains private circulation data, password hashes and the application secret. Staff must store it securely outside the hosting account.
- Serve the Indonesian workflow at `/cadangan`. Validate the uploaded JSON and library type before showing the source, time, and counts for titles, copies, members, all loans, active loans and administrators. Reject partial circulation data. A legacy file missing both members and loans requires separate consent to erase those lists.
- Require a recent download of the current state, explicit confirmation that the file was saved, consent to replace all data, and the signed-in administrator's current password. A signed HttpOnly cookie records the download request. Only the operator can verify that the download completed.
- Bind download and preview receipts to the current operator, session, installation revision and exported data for 15 minutes. The preview also covers the exact incoming bytes. Revalidate on submission and check the current data again under the FileStore write lock or MariaDB transaction. A concurrent change returns HTTP 409. Successful staff recovery rotates every staff session and invalidates MCP tokens.
- Insert up to 100 rows per SQL statement in one restore transaction. This keeps member and loan relationships together and reduces round trips on shared hosting.
- Keep files in the browser between requests. If JavaScript is disabled, staff select the same file again. The server never needs a staging directory or an in-memory session cache.
- Limit uploaded JSON to 10 MiB, with 64 KiB additional room for the multipart envelope. A larger current library can still be exported. The browser refuses to overwrite it when an immediate rollback would exceed this limit.
- Retain the authenticated `POST /api/restore` API for existing clients. Clients handle their own snapshot, approval and rollback process. In production, a legacy restore requires the JSON envelope `{"data": …, "confirmLegacy": true}`. The staff form always requires its separate approval. A production API restore also signs out all staff.

## Alternatives considered

- Storing a pending upload on the host would save one upload, but would leave sensitive data behind and complicate cleanup on shared hosting.
- A session check alone cannot detect a changed title or a newly returned loan. Comparing the export at commit time avoids adding a new revision write to every operation.

## Consequences

The operator can inspect impact and keep a rollback copy before replacing a library. A busy library should pause circulation during recovery. Larger databases need a separate operator-assisted recovery procedure. Restore the correct administrator credentials before reopening the library to staff.

## Verification and follow-up

Exercise both script-enabled and plain HTML forms. Check counts after signing in again, scan a known copy, and verify active loans before resuming circulation. Test on each target hosting plan because upload and request time limits vary.

## References

- [Storage contract](0007-dual-database-sqlite-mariadb.md)
- [POST validation](0010-post-csrf-guard.md)
- [HTTP routes](../../src/backup-routes.js), [recovery tests](../../test/backup.test.js) and [adapter characterization](../../test/storage-contract.test.js)
