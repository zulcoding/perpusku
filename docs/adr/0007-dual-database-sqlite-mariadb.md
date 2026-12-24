# ADR-0007: One storage contract for SQLite and MariaDB

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Project maintainers

## Context

Small libraries need a database that runs without a separate server; Hostinger deployments may need a managed database because their app directory is not durable. Both should run the same application and circulation rules. Today, `FileStore` persists JSON, and `MySqlStore` uses real `mysql2` connections. There is no SQLite adapter or backend picker yet. PR1 recorded this target without changing production storage; PR2 hardens the MariaDB adapter to it: hand-written migration v1 recorded in `schema_migrations` with a checksum that refuses startup on mismatch, `active_copy` consistency CHECK + unique key, loan foreign keys `ON DELETE RESTRICT`, a five-connection pool, row locks in a consistent order, and bounded whole-transaction retry on deadlock or lock-wait timeout. Every migration statement is idempotent (MariaDB DDL implicit-commits), so a crash mid-migration or a pre-PR2 database upgrades by rerunning from the top under a named lock; the version row is written last.

## Decision

### Storage boundary

Keep one codebase with repositories behind domain ports for setup/config (including admin and profile), catalog, members/circulation, and backup. The app can consume their combined store interface. Implement two raw-SQL adapters: SQLite via `bun:sqlite` and MariaDB via `mysql2/promise`. Keep Bun-only imports inside the SQLite adapter and load it only when selected; retain the Node exit path with MariaDB. This narrows [ADR-0001](0001-hono-bun-hostinger-first.md)'s no-Bun-specific-storage rule to the shared code and Node lane. Do not add an ORM yet.

Checkout and checkin are each a single atomic port operation: validate the confirmed targets and revision, then commit the loan or return and retain history. Keep [ADR-0006](0006-copy-specific-scan-circulation.md)'s replay and stale-confirmation rules. Do not expose generic `transaction(callback)` or leak driver handles to the domain; SQLite transaction callbacks must stay synchronous, while MariaDB uses asynchronous work on one pooled connection per transaction.

### Schema and concurrency

- Use canonical UUID strings (`TEXT` in SQLite, `CHAR(36)` in MariaDB), integer booleans constrained to `0` or `1`, fixed-format UTC ISO 8601 text with milliseconds and `Z`, integer rupiah, and JSON encoded in `TEXT`/`LONGTEXT`. Compute normalized search keys in shared JavaScript rather than relying on dialect-specific collation or case folding.
- Enforce one active loan per `(record_id, copy_number)` in the database as well as the domain. In SQLite, use a unique partial index on those columns `WHERE returned_at IS NULL`. In MariaDB, a generated `active_copy` was the original design, but MariaDB 10.11 rejects both `CASE` and `IF()` in generated-column expressions (verified in CI, PR2). Instead `active_copy` is app-maintained with a database CHECK tying it to `returned_at`/`copy_number` — active loans must carry `active_copy = copy_number`, returned loans must carry `NULL` — plus `UNIQUE (record_id, active_copy)`. The CHECK makes the invariant hold for any writer, and returned loans (`NULL`) coexist in history. Require foreign keys from loans to members and records with `ON DELETE RESTRICT`.
- SQLite: one connection in one app process on a persistent local filesystem, with WAL, `synchronous=FULL`, `foreign_keys=ON`, and a bounded `busy_timeout` (5 seconds initially). Use native synchronous `.immediate()` writes and bound any retries for `SQLITE_BUSY`.
- MariaDB: InnoDB and a small pool (3–5 connections). Lock relevant rows with `SELECT ... FOR UPDATE` in a consistent order; retry only eligible deadlocks with a bounded attempt count, retrying the whole transaction and rechecking its preconditions.
- Maintain hand-written migration pairs with the same logical version for each dialect. Record applied versions and checksums in `schema_migrations` and refuse to proceed on checksum mismatch. Account for MariaDB DDL implicit commits rather than assuming SQLite's transactional DDL semantics.

### Setup and portability

- The first-run installer chooses SQLite or MariaDB before creating library data. Persist the backend choice in a private `installation.json` outside the database, web root, and ephemeral release directory. Read connection credentials from environment/secret configuration, not that file or an export. If the configured database is missing or inaccessible, fail closed for recovery; do not reopen the installer or silently switch stores. Do not offer SQLite on Hostinger unless a persistent private directory that survives redeploy is available.
- Provide a versioned, backend-neutral logical export that preserves IDs, relationships, config, and history. Switch databases via an explicit migration wizard or CLI in maintenance mode: back up, validate the target import before cutover, retain a rollback path. Do not expose backend switching as a settings dropdown.

## Alternatives considered

- **One database for everyone:** simpler to maintain, but either requires every library to run a database service or assumes suitable persistent local storage on every host.
- **Shared ORM/query builder:** may help with query reuse later, but adds a dependency without removing the need for dialect-specific constraints, transactions, and migrations.
- **Separate applications per backend:** duplicates domain logic and leaves both behavior and export compatibility prone to drift.

## Consequences

### Positive

- The same application and domain rules serve both hosting models.
- Adapter-native transactions and database constraints protect circulation invariants.
- Logical exports make storage changes explicit and preserve a recovery path.

### Negative and risks

- Each migration and storage change needs review and testing in two dialects.
- SQLite requires Bun, a single writer process in this deployment model, and durable storage. Hostinger suitability must be verified on the actual host.
- Moving existing data requires migration and recovery checks; an empty database is not proof of a new installation.

## Verification and follow-up

Use one storage contract suite against both real databases in CI, with MariaDB pinned to `10.11`. CI must fail on connection or setup errors, not skip. Add engine-specific tests for constraints, migration failure/retry, and concurrent writes without mocking the database. PR1 starts with shared characterization against FileStore and MariaDB; SQLite joins the suite when implemented.

1. Record this decision, extract the current contract, and add MariaDB CI and characterization (this PR).
2. Harden the MariaDB adapter, schema/migrations, and transaction and concurrency tests (PR2: migration v1 + checksum, `active_copy` CHECK + unique, FKs, pool cap, deadlock retry, MariaDB-specific constraint tests, circulation SQL suite wired into CI).
3. Implement the SQLite adapter and migrations and run the same contract suite against it in CI.
4. Add first-run backend selection and durable installation metadata with fail-closed startup.
5. Add versioned export/import and a maintenance-mode migration path with verification and rollback.
6. Verify upgrades, recovery, and hosting compatibility; document rollout and operational procedures.

## References

- [`src/storage/contracts.js`](../../src/storage/contracts.js)
- [`test/storage-contract.test.js`](../../test/storage-contract.test.js)
- [ADR-0001: Hostinger-first runtime](0001-hono-bun-hostinger-first.md)
- [ADR-0005: CI](0005-github-actions-ci.md)
- [ADR-0006: Copy-specific circulation](0006-copy-specific-scan-circulation.md)
